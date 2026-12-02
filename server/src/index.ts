import express from "express";
import path from "node:path";
import cookieParser from "cookie-parser";
import cors from "cors";
import { env } from "./env";
import { prisma } from "./prisma";
import { loadUser } from "./middleware/auth";
import { auditLogger } from "./middleware/audit";
import { errorHandler, notFound } from "./middleware/errors";
import { apiRateLimit } from "./middleware/rateLimit";
import { requireAuth, requireRole } from "./middleware/auth";
import { aiServiceHealthy } from "./aiClient";
import { authRouter } from "./routes/auth.routes";
import { usersRouter } from "./routes/users.routes";
import { profilesRouter } from "./routes/profiles.routes";
import { assessmentsRouter } from "./routes/assessments.routes";
import { referralsRouter } from "./routes/referrals.routes";
import { atRiskRouter } from "./routes/atrisk.routes";
import { dashboardRouter } from "./routes/dashboard.routes";
import { reportsRouter } from "./routes/reports.routes";
import { caseNotesRouter } from "./routes/caseNotes.routes";
import { notificationsRouter } from "./routes/notifications.routes";

export const app = express();

// No reverse proxy sits in front of this server — it is reached directly, on
// loopback or the barangay LAN. Trusting X-Forwarded-For here would let any
// client on the LAN spoof req.ip and walk straight through the per-IP login
// throttle in loginThrottle.ts.
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

// In development the Vite dev server proxies /api, so same-origin applies and
// CORS is only a fallback for direct calls to :3000.
app.use(
  cors({
    origin: env.isProduction ? false : ["http://localhost:5173"],
    credentials: true,
  })
);

app.use("/api", apiRateLimit);

// Order matters: identify the caller, then audit, then route.
app.use(loadUser);
app.use(auditLogger);

app.get("/api/health", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({
      status: "ok",
      database: "connected",
      aiService: (await aiServiceHealthy()) ? "reachable" : "unreachable",
    });
  } catch {
    res.status(503).json({ status: "degraded", database: "unreachable" });
  }
});

app.use("/api/auth", authRouter);

// Everything below requires an authenticated, active account. Role is checked
// at the mount point where a whole module belongs to a role, and inside the
// router where individual verbs differ (e.g. a BHW may read a PWD profile but
// not edit one). The coarse rule lives here so the module boundaries are
// readable in one place.

// Account management — the Super Admin's only write surface.
app.use("/api/users", requireAuth, requireRole("super_admin"), usersRouter);

// Case work. The Super Admin is deliberately excluded: that role administers
// accounts and reads the audit trail, and does no case work at all.
app.use("/api/pwd-profiles", requireAuth, requireRole("administrator", "bhw"), profilesRouter);
app.use("/api/assessments", requireAuth, requireRole("administrator", "bhw"), assessmentsRouter);
app.use("/api/referrals", requireAuth, requireRole("administrator", "bhw"), referralsRouter);
// At-risk cases are readable by both case-work roles — the BHW needs to see
// which PWDs are flagged in order to assess and refer them, and the PWD
// profile and welfare pages show that state. Changing a case's status or
// follow-up is Administrator-only, enforced on those routes individually.
app.use("/api/at-risk", requireAuth, requireRole("administrator", "bhw"), atRiskRouter);
app.use("/api/reports", requireAuth, requireRole("administrator"), reportsRouter);
// Pop-up notifications are case-work only, same roles as the modules above.
app.use("/api/notifications", requireAuth, requireRole("administrator", "bhw"), notificationsRouter);

// Dashboard is mixed: the audit-log route inside it is Super Admin only and
// guards itself, so the mount cannot be narrowed here.
app.use("/api/dashboard", requireAuth, dashboardRouter);

// Case notes are the Administrator's record of contact, and the sidebar only
// offers them to that role -- gate the mount to match, rather than leaving it
// open to any authenticated user.
app.use("/api/case-notes", requireAuth, requireRole("administrator"), caseNotesRouter);

if (env.isProduction && process.env.FRONTEND_DIST_DIR) {
  const frontendDist = path.resolve(process.env.FRONTEND_DIST_DIR);
  app.use(express.static(frontendDist));
  app.get("*", (req, res, next) => {
    if (req.path === "/api" || req.path.startsWith("/api/")) return next();
    res.sendFile(path.join(frontendDist, "index.html"));
  });
}

app.use(notFound);
app.use(errorHandler);

app.listen(env.port, () => {
  console.log(`[sandig-server] listening on http://localhost:${env.port}`);
});
