// Account management — Super Admin only.
//
// The Super Admin is the only role that reaches here, enforced at the mount
// point in index.ts. Administrator and BHW accounts are created here; the
// Super Admin account itself comes from the seed script and is not creatable
// through the API.

import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../prisma";
import { asyncHandler, HttpError } from "../middleware/errors";
import { serializeUser } from "../serializers";
import { fromApiRole } from "../codecs";

export const usersRouter = Router();

/**
 * A Super Admin may only mint the two working roles. Allowing a second
 * super_admin through the API would let the account-management power be handed
 * out from inside the app, which is exactly what this role boundary exists to
 * prevent.
 */
const CREATABLE_ROLES = ["administrator", "bhw"] as const;

const roleField = z.enum(CREATABLE_ROLES, {
  errorMap: () => ({
    message: `Role must be one of: ${CREATABLE_ROLES.join(", ")}.`,
  }),
});

const passwordField = z
  .string()
  .min(8, "Password must be at least 8 characters.");

const createSchema = z.object({
  fullName: z.string().min(1, "Full name is required."),
  username: z
    .string()
    .min(3, "Username must be at least 3 characters.")
    .regex(/^[a-z0-9._-]+$/, "Username may use lowercase letters, numbers, dot, dash and underscore only."),
  password: passwordField,
  role: roleField,
  contactNumber: z.string().default(""),
});

const updateSchema = z.object({
  fullName: z.string().min(1).optional(),
  role: roleField.optional(),
  contactNumber: z.string().optional(),
  status: z.enum(["Active", "Inactive"]).optional(),
});

const resetPasswordSchema = z.object({
  newPassword: passwordField,
});

/** Guards the Super Admin against locking themselves out of their own account. */
function assertNotSelf(req: { user?: { id: string } }, targetId: string, action: string): void {
  if (req.user?.id === targetId) {
    throw new HttpError(409, `You cannot ${action} your own account.`);
  }
}

usersRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    const users = await prisma.systemUser.findMany({
      orderBy: [{ role: "asc" }, { fullName: "asc" }],
    });
    res.json(users.map(serializeUser));
  })
);

usersRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const input = createSchema.parse(req.body);

    const taken = await prisma.systemUser.findUnique({
      where: { username: input.username },
    });
    if (taken) throw new HttpError(409, "That username is already taken.");

    const created = await prisma.systemUser.create({
      data: {
        fullName: input.fullName,
        username: input.username,
        passwordHash: await bcrypt.hash(input.password, 10),
        role: fromApiRole(input.role),
        contactNumber: input.contactNumber,
        status: "Active",
      },
    });

    res.status(201).json(serializeUser(created));
  })
);

usersRouter.patch(
  "/:id",
  asyncHandler(async (req, res) => {
    const input = updateSchema.parse(req.body);
    const existing = await prisma.systemUser.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new HttpError(404, "Account not found.");

    // The seeded Super Admin is the root of the access model: demoting or
    // deactivating it would leave the system with nobody able to manage users.
    if (existing.role === "SuperAdmin") {
      throw new HttpError(403, "The Super Admin account cannot be modified here.");
    }
    if (input.status === "Inactive") assertNotSelf(req, existing.id, "deactivate");

    const updated = await prisma.systemUser.update({
      where: { id: existing.id },
      data: {
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(input.role !== undefined ? { role: fromApiRole(input.role) } : {}),
        ...(input.contactNumber !== undefined ? { contactNumber: input.contactNumber } : {}),
        // UserStatus is identical in both worlds, so no codec is needed.
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
    });

    res.json(serializeUser(updated));
  })
);

/**
 * Deactivation rather than deletion: audit rows, assessments and referrals all
 * reference the account, and FR-22 requires that trail to stay intact.
 */
usersRouter.post(
  "/:id/deactivate",
  asyncHandler(async (req, res) => {
    const existing = await prisma.systemUser.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new HttpError(404, "Account not found.");
    if (existing.role === "SuperAdmin") {
      throw new HttpError(403, "The Super Admin account cannot be deactivated.");
    }
    assertNotSelf(req, existing.id, "deactivate");

    const updated = await prisma.systemUser.update({
      where: { id: existing.id },
      data: { status: "Inactive" },
    });
    res.json(serializeUser(updated));
  })
);

usersRouter.post(
  "/:id/activate",
  asyncHandler(async (req, res) => {
    const existing = await prisma.systemUser.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new HttpError(404, "Account not found.");

    const updated = await prisma.systemUser.update({
      where: { id: existing.id },
      data: { status: "Active" },
    });
    res.json(serializeUser(updated));
  })
);

usersRouter.post(
  "/:id/reset-password",
  asyncHandler(async (req, res) => {
    const { newPassword } = resetPasswordSchema.parse(req.body);
    const existing = await prisma.systemUser.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new HttpError(404, "Account not found.");
    if (existing.role === "SuperAdmin") {
      throw new HttpError(403, "Change the Super Admin password from Account Settings instead.");
    }

    await prisma.systemUser.update({
      where: { id: existing.id },
      data: { passwordHash: await bcrypt.hash(newPassword, 10) },
    });

    res.json({ ok: true });
  })
);
