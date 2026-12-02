// Role-based authentication for the three SANDIG roles, superseding the
// single-Administrator model of manuscript Section 1.5 / FR-23.
//
//   super_admin    — accounts and audit log only
//   administrator  — Assigned PWD Coordinator: reviews referrals, owns PWD records
//   bhw            — Referral Encoder: assessments, drafts and submits referrals
//
// The Barangay Health Center and other referred offices remain external
// entities that never log in. Deactivated accounts are refused at the door.

import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../env";
import { prisma } from "../prisma";
import { asyncHandler } from "./errors";
import { toApiRole } from "../codecs";

export const AUTH_COOKIE = "sandig_session";
const TOKEN_TTL_SECONDS = 60 * 60 * 8; // one working day

/** Matches the UserRole enum literals in schema.prisma and the frontend union. */
export type Role = "super_admin" | "administrator" | "bhw";

export const ROLE_TITLES: Record<Role, string> = {
  super_admin: "Super Admin",
  administrator: "Administrator / Assigned PWD Coordinator",
  bhw: "Barangay Health Worker / Referral Encoder",
};

export interface AuthUser {
  id: string;
  username: string;
  fullName: string;
  role: Role;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function signToken(user: AuthUser): string {
  return jwt.sign(user, env.jwtSecret, { expiresIn: TOKEN_TTL_SECONDS });
}

export function setAuthCookie(res: Response, token: string): void {
  res.cookie(AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.cookieSecure,
    maxAge: TOKEN_TTL_SECONDS * 1000,
  });
}

export function clearAuthCookie(res: Response): void {
  res.clearCookie(AUTH_COOKIE);
}

/** Reads the session if present, but does not reject. */
export function loadUser(req: Request, _res: Response, next: NextFunction): void {
  const bearer = req.headers.authorization?.startsWith("Bearer ")
    ? req.headers.authorization.slice(7)
    : undefined;
  const token = req.cookies?.[AUTH_COOKIE] ?? bearer;
  if (token) {
    try {
      req.user = jwt.verify(token, env.jwtSecret) as AuthUser;
    } catch {
      // Expired or tampered token — treated as anonymous.
    }
  }
  next();
}

/**
 * Rejects anonymous requests. Apply to every route except login and health.
 *
 * Re-reads the account on each request rather than trusting the token's claims.
 * The token lives for eight hours, so without this a Super Admin deactivating
 * an account or changing its role would not take effect until the victim's
 * session happened to expire. One primary-key read per request is a cheap price
 * for deactivation being immediate.
 */
export const requireAuth = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  if (!req.user) {
    res.status(401).json({ error: "Authentication required." });
    return;
  }

  const account = await prisma.systemUser.findUnique({
    where: { id: req.user.id },
    select: { role: true, status: true, fullName: true },
  });

  if (!account || account.status !== "Active") {
    clearAuthCookie(res);
    res.status(401).json({ error: "This account is no longer active." });
    return;
  }

  // The database is authoritative for role and name, not the token.
  req.user = { ...req.user, role: toApiRole(account.role), fullName: account.fullName };
  next();
});

/**
 * Restricts a route to the given roles. Always used after requireAuth, which
 * is what guarantees req.user and refreshes the role from the database.
 */
export function requireRole(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: "Authentication required." });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({
        error: `This action is not available to your role (${ROLE_TITLES[req.user.role]}).`,
      });
      return;
    }
    next();
  };
}
