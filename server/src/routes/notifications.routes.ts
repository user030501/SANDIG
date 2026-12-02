// Real-time-ish (polled) pop-up notifications.
//
// The frontend polls this on an interval, passing back the server time it was
// last given in `since`, and gets only what changed after that instant. Each
// role sees only the events relevant to its own work:
//
//   administrator — a referral submitted for review, a new or reopened
//                    at-risk case, a referral follow-up gone Overdue/Missed.
//   bhw           — one of its own submitted referrals got Approved/Returned.
//
// Built against the authoritative tables directly (Referral, AtRiskCase)
// rather than the free-text `recent_updates` feed, so a notification always
// carries the real record id, timestamp and a link the frontend can route to.

import { Router } from "express";
import { prisma } from "../prisma";
import { asyncHandler } from "../middleware/errors";

export const notificationsRouter = Router();

export interface NotificationDto {
  id: string;
  kind: "referral_submitted" | "referral_approved" | "referral_returned" | "case_opened" | "followup_overdue";
  title: string;
  message: string;
  link: string;
  createdAt: string;
}

// First poll (no `since`) looks back a short window only — long enough to
// catch anything that happened while the page was loading, not the whole
// history of the system.
const INITIAL_WINDOW_MS = 2 * 60 * 1000;

notificationsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const serverTime = new Date();
    const sinceParam = typeof req.query.since === "string" ? new Date(req.query.since) : null;
    const since =
      sinceParam && !Number.isNaN(sinceParam.getTime())
        ? sinceParam
        : new Date(serverTime.getTime() - INITIAL_WINDOW_MS);

    const role = req.user!.role;
    const notifications: NotificationDto[] = [];

    if (role === "administrator") {
      const [submitted, openCases, overdue, overdueCases] = await Promise.all([
        prisma.referral.findMany({
          where: { workflowStatus: "Submitted", submittedAt: { gt: since } },
          include: { pwd: { select: { fullName: true } } },
        }),
        // dateFlagged only moves when runAssessment() (re)flags the case —
        // unlike updatedAt, it does not change for an unrelated edit like a
        // follow-up or status update on an already-open case.
        prisma.atRiskCase.findMany({
          where: { status: "Open", dateFlagged: { gt: since } },
          include: { pwd: { select: { fullName: true } } },
        }),
        prisma.referral.findMany({
          where: { followUpStatus: { in: ["Overdue", "Missed"] }, updatedAt: { gt: since } },
          include: { pwd: { select: { fullName: true } } },
        }),
        prisma.atRiskCase.findMany({
          where: { followUpStatus: { in: ["Overdue", "Missed"] }, updatedAt: { gt: since } },
          include: { pwd: { select: { fullName: true } } },
        }),
      ]);

      for (const r of submitted) {
        notifications.push({
          id: `referral-submitted-${r.id}-${r.submittedAt!.getTime()}`,
          kind: "referral_submitted",
          title: "Referral submitted for review",
          message: `${r.pwd.fullName} — ${r.referredOffice}`,
          link: "/referrals/pending",
          createdAt: r.submittedAt!.toISOString(),
        });
      }
      for (const c of openCases) {
        notifications.push({
          id: `case-opened-${c.id}-${c.dateFlagged.getTime()}`,
          kind: "case_opened",
          title: "At-risk case opened",
          message: c.pwd.fullName,
          link: `/at-risk/${c.id}`,
          createdAt: c.dateFlagged.toISOString(),
        });
      }
      for (const r of overdue) {
        notifications.push({
          id: `followup-referral-${r.id}-${r.updatedAt.getTime()}`,
          kind: "followup_overdue",
          title: `Referral follow-up ${r.followUpStatus === "Missed" ? "missed" : "overdue"}`,
          message: r.pwd.fullName,
          link: "/referrals",
          createdAt: r.updatedAt.toISOString(),
        });
      }
      for (const c of overdueCases) {
        notifications.push({
          id: `followup-case-${c.id}-${c.updatedAt.getTime()}`,
          kind: "followup_overdue",
          title: `At-risk case follow-up ${c.followUpStatus === "Missed" ? "missed" : "overdue"}`,
          message: c.pwd.fullName,
          link: `/at-risk/${c.id}`,
          createdAt: c.updatedAt.toISOString(),
        });
      }
    }

    if (role === "bhw") {
      const reviewed = await prisma.referral.findMany({
        where: {
          createdById: req.user!.id,
          workflowStatus: { in: ["Approved", "Returned"] },
          reviewedAt: { gt: since },
        },
        include: { pwd: { select: { fullName: true } } },
      });

      for (const r of reviewed) {
        const approved = r.workflowStatus === "Approved";
        notifications.push({
          id: `referral-${approved ? "approved" : "returned"}-${r.id}-${r.reviewedAt!.getTime()}`,
          kind: approved ? "referral_approved" : "referral_returned",
          title: approved ? "Referral approved" : "Referral returned for edits",
          message: `${r.pwd.fullName} — ${r.referredOffice}`,
          link: "/referrals",
          createdAt: r.reviewedAt!.toISOString(),
        });
      }
    }

    notifications.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

    res.json({ notifications, serverTime: serverTime.toISOString() });
  })
);
