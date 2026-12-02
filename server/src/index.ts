import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import { env } from "./env";
import { prisma } from "./prisma";
import { loadUser } from "./middleware/auth";
import { auditLogger } from "./middleware/audit";
import { errorHandler, notFound } from "./middleware/errors";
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

export const app = express();

app.set("trust proxy", true);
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

// Dashboard is mixed: the audit-log route inside it is Super Admin only and
// guards itself, so the mount cannot be narrowed here.
app.use("/api/dashboard", requireAuth, dashboardRouter);

app.use(notFound);
app.use(errorHandler);

app.listen(env.port, () => {
  console.log(`[sandig-server] listening on http://localhost:${env.port}`);
});
