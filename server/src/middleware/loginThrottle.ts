// Brute-force protection for the login endpoint.
//
// Without this, nothing limits password guessing: the audit log has already
// recorded bursts of nine attempts in two seconds, which is a script, not a
// person typing. On a public address that is an unlimited guessing oracle
// against an 8-character minimum password.
//
// Two separate limits, because they stop different attacks:
//
//   * per account  — someone hammering one known username (e.g. "coordinator").
//     Locks the account's LOGIN PATH, not the account itself: no Super Admin
//     action is needed to recover, it clears itself.
//   * per IP       — someone spraying one password across many usernames, which
//     a per-account limit alone would never see.
//
// Deliberately in-memory with no dependency. SANDIG runs as a single instance
// for one barangay, so a shared store would be machinery without a purpose.
// If the API is ever run as multiple replicas this must move to Redis or the
// limit becomes per-replica and trivially bypassed by reconnecting.

import type { NextFunction, Request, Response } from "express";

/** Failures tolerated before the subject is locked out. */
const MAX_ACCOUNT_FAILURES = 5;
const MAX_IP_FAILURES = 20;

/** Failures older than this are forgotten, so an honest typo never accumulates. */
const FAILURE_WINDOW_MS = 15 * 60 * 1000;

/**
 * Lockout grows with repeated lockouts: 1 min, 5 min, 15 min, then 60 min.
 * A real user who mistyped waits a minute; a script gets progressively starved.
 */
const LOCKOUT_LADDER_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];

interface Record_ {
  failures: number;
  firstFailureAt: number;
  lockedUntil: number;
  /** How many times this subject has been locked, for the backoff ladder. */
  lockouts: number;
}

const accounts = new Map<string, Record_>();
const ips = new Map<string, Record_>();

function fresh(): Record_ {
  return { failures: 0, firstFailureAt: Date.now(), lockedUntil: 0, lockouts: 0 };
}

function get(store: Map<string, Record_>, key: string): Record_ {
  const existing = store.get(key);
  if (!existing) {
    const created = fresh();
    store.set(key, created);
    return created;
  }
  // Expire a stale failure streak rather than holding it against the user.
  if (Date.now() - existing.firstFailureAt > FAILURE_WINDOW_MS && existing.lockedUntil < Date.now()) {
    existing.failures = 0;
    existing.firstFailureAt = Date.now();
  }
  return existing;
}

/** Seconds remaining on a lock, or 0 if not locked. */
function lockedFor(r: Record_): number {
  const ms = r.lockedUntil - Date.now();
  return ms > 0 ? Math.ceil(ms / 1000) : 0;
}

function describe(seconds: number): string {
  if (seconds >= 60) {
    const mins = Math.ceil(seconds / 60);
    return `${mins} minute${mins === 1 ? "" : "s"}`;
  }
  return `${seconds} second${seconds === 1 ? "" : "s"}`;
}

/**
 * Rejects a login attempt from a locked-out account or address.
 *
 * Returns 429 with a Retry-After header. The message deliberately does not say
 * whether the username exists — consistent with the uniform failure message on
 * the login route itself, so this cannot be used to enumerate accounts.
 */
export function loginThrottle(req: Request, res: Response, next: NextFunction): void {
  const username = typeof req.body?.username === "string" ? req.body.username.toLowerCase() : "";
  const ip = req.ip ?? "unknown";

  const locks = [get(accounts, username), get(ips, ip)].map(lockedFor);
  const wait = Math.max(...locks);

  if (wait > 0) {
    // Carry the attempted username into the audit row as well. A throttled
    // attempt is rejected before the login route runs, so without this the
    // blocked attempts — the most interesting ones in an incident — would be
    // the only rows that do not say which account was targeted.
    res.locals.attemptedUsername = username;
    res.setHeader("Retry-After", String(wait));
    res.status(429).json({
      error: `Too many failed sign-in attempts. Try again in ${describe(wait)}.`,
    });
    return;
  }
  next();
}

/** Call on a failed password check. */
export function recordLoginFailure(username: string, ip: string): void {
  for (const [store, key, max] of [
    [accounts, username.toLowerCase(), MAX_ACCOUNT_FAILURES],
    [ips, ip, MAX_IP_FAILURES],
  ] as const) {
    const r = get(store, key);
    r.failures += 1;
    if (r.failures >= max) {
      const step = Math.min(r.lockouts, LOCKOUT_LADDER_MS.length - 1);
      r.lockedUntil = Date.now() + LOCKOUT_LADDER_MS[step];
      r.lockouts += 1;
      r.failures = 0;
      r.firstFailureAt = Date.now();
    }
  }
}

/** Call on a successful login — clears that account's streak, but not the IP's. */
export function clearLoginFailures(username: string): void {
  accounts.delete(username.toLowerCase());
}

/**
 * Drops records that are neither locked nor carrying a live failure streak, so
 * the maps cannot grow without bound from random username spraying.
 */
function sweep(): void {
  const now = Date.now();
  for (const store of [accounts, ips]) {
    for (const [key, r] of store) {
      const idle = now - r.firstFailureAt > FAILURE_WINDOW_MS;
      if (idle && r.lockedUntil < now) store.delete(key);
    }
  }
}

const sweeper = setInterval(sweep, FAILURE_WINDOW_MS);
// Never hold the process open just to run the sweeper.
sweeper.unref?.();
