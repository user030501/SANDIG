// FR-06, FR-12 to FR-16 — referral creation, status tracking and follow-up,
// plus the BHW → Administrator approval workflow.

import { Router } from "express";
import { z } from "zod";
import { prisma } from "../prisma";
import { asyncHandler, HttpError } from "../middleware/errors";
import { fromApiFollowUp, fromApiReferralStatus, fromApiRisk } from "../codecs";
import { serializeReferral } from "../serializers";
import { requireRole } from "../middleware/auth";

export const referralsRouter = Router();

/**
 * SANDIG issues Health Referrals only (manuscript Section 1.5, FR-06, FR-12).
 * There is no other referral category in scope, so the type is applied here
 * rather than accepted from the client.
 */
const HEALTH_REFERRAL_TYPE = "Medical / Health";

/** Health receivers only — the BHC is the principal receiver, a hospital the escalation. */
const ALLOWED_OFFICES = ["Barangay Health Center", "Hospital"] as const;

// ── Approval workflow ────────────────────────────────────────────────────────
//
// Draft → Submitted → Approved | Returned → (BHW edits) → Submitted →
// Approved → Referred.
//
// This table is the single authoritative statement of the workflow: which role
// may move a referral from which state to which. Anything not listed here is
// rejected, so a client cannot invent a transition by posting a status string.

type WorkflowStatus = "Draft" | "Submitted" | "Approved" | "Returned" | "Referred";

interface Transition {
  from: WorkflowStatus[];
  to: WorkflowStatus;
  /** The only role permitted to make this move. */
  role: "bhw" | "administrator";
}

const TRANSITIONS: Record<string, Transition> = {
  // The BHW owns everything up to submission, including resubmitting after a return.
  submit: { from: ["Draft", "Returned"], to: "Submitted", role: "bhw" },
  // The Administrator is the only approver.
  approve: { from: ["Submitted"], to: "Approved", role: "administrator" },
  return: { from: ["Submitted"], to: "Returned", role: "administrator" },
  // Approved work actually leaving the office — this is where the downstream
  // ReferralStatus tracking vocabulary takes over.
  refer: { from: ["Approved"], to: "Referred", role: "administrator" },
};

/** States a BHW may still edit. Once submitted, it is out of their hands. */
const BHW_EDITABLE: WorkflowStatus[] = ["Draft", "Returned"];

const createSchema = z.object({
  pwdId: z.string().min(1),
  identifiedNeed: z.string().min(1),
  referralReason: z.string().min(1),
  referredOffice: z.enum(ALLOWED_OFFICES, {
    errorMap: () => ({
      message: `Referred office must be one of: ${ALLOWED_OFFICES.join(", ")}. SANDIG records Health Referrals only.`,
    }),
  }),
  receiverName: z.string().default(""),
  referralDate: z.string().min(1),
  followUpDate: z.string().optional(),
  priorityLevel: z.string().optional(),
  /**
   * What the referral is expected to achieve. The form has always collected
   * this; before it was declared here, zod stripped it and the text the
   * coordinator typed was silently thrown away.
   */
  outcome: z.string().default(""),
  remarks: z.string().default(""),
});

/**
 * A BHW sees only their own referrals ("My Referrals"); the Administrator and
 * Super Admin see everything. Scoping here rather than in the page means the
 * rule cannot be bypassed by calling the API directly.
 */
function visibilityFilter(user: { id: string; role: string }) {
  return user.role === "bhw" ? { createdById: user.id } : {};
}

const WITH_NAMES = {
  pwd: { select: { fullName: true } },
  createdBy: { select: { fullName: true } },
  reviewedBy: { select: { fullName: true } },
} as const;

referralsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const { status, followUpStatus, pwdId, workflowStatus } = req.query as Record<string, string>;
    const referrals = await prisma.referral.findMany({
      where: {
        ...visibilityFilter(req.user!),
        ...(status ? { status: fromApiReferralStatus(status) } : {}),
        ...(followUpStatus ? { followUpStatus: fromApiFollowUp(followUpStatus) } : {}),
        ...(pwdId ? { pwdId } : {}),
        ...(workflowStatus ? { workflowStatus: workflowStatus as WorkflowStatus } : {}),
      },
      include: WITH_NAMES,
      orderBy: [{ referralDate: "desc" }],
    });
    res.json(referrals.map(serializeReferral));
  })
);

referralsRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const referral = await prisma.referral.findFirst({
      // The visibility filter is part of the lookup rather than a check after
      // it, so a BHW asking for someone else's referral by id gets a plain 404
      // and cannot confirm that the record exists.
      where: { id: req.params.id, ...visibilityFilter(req.user!) },
      include: WITH_NAMES,
    });
    if (!referral) throw new HttpError(404, "Referral not found.");
    res.json(serializeReferral(referral));
  })
);

// Only the BHW authors referrals. The Administrator reviews what the BHW wrote
// and cannot create one from scratch; the Super Admin does no case work at all.
referralsRouter.post(
  "/",
  requireRole("bhw"),
  asyncHandler(async (req, res) => {
    const input = createSchema.parse(req.body);

    const pwd = await prisma.pwdProfile.findUnique({
      where: { id: input.pwdId },
      include: {
        assessments: { orderBy: { date: "desc" }, take: 1 },
      },
    });
    if (!pwd) throw new HttpError(404, "PWD profile not found.");

    // FR-10/FR-11: a referral cannot be recorded off the back of an unconfirmed
    // risk result. The Administrator must have confirmed the level first.
    const latest = pwd.assessments[0];
    if (latest && !latest.confirmedLevel) {
      throw new HttpError(
        409,
        "The latest assessment for this PWD has not been confirmed yet. Confirm the risk level before creating a referral."
      );
    }

    const created = await prisma.referral.create({
      data: {
        pwdId: input.pwdId,
        referralType: HEALTH_REFERRAL_TYPE,
        identifiedNeed: input.identifiedNeed,
        referralReason: input.referralReason,
        referredOffice: input.referredOffice,
        receiverName: input.receiverName,
        referralDate: new Date(input.referralDate),
        followUpDate: input.followUpDate ? new Date(input.followUpDate) : null,
        followUpStatus: "Scheduled",
        priorityLevel: input.priorityLevel ? fromApiRisk(input.priorityLevel) : pwd.riskStatus,
        status: "Pending",
        outcome: input.outcome,
        remarks: input.remarks,
        workflowStatus: "Draft",
        createdById: req.user!.id,
      },
      include: WITH_NAMES,
    });

    await prisma.recentUpdate.create({
      data: {
        type: "Referral",
        actor: req.user!.fullName,
        action: `Drafted referral to ${created.referredOffice}`,
        subject: pwd.fullName,
      },
    });

    res.status(201).json(serializeReferral(created));
  })
);

const editSchema = createSchema.partial().omit({ pwdId: true });

/**
 * Revising a referral. Restricted to its own author while it is still a Draft
 * or has been Returned — the point of a return is that the BHW fixes it and
 * resubmits. A Submitted or Approved referral is frozen.
 */
referralsRouter.patch(
  "/:id",
  requireRole("bhw"),
  asyncHandler(async (req, res) => {
    const input = editSchema.parse(req.body);
    const existing = await prisma.referral.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new HttpError(404, "Referral not found.");

    if (existing.createdById !== req.user!.id) {
      throw new HttpError(403, "You can only edit referrals you created.");
    }
    if (!BHW_EDITABLE.includes(existing.workflowStatus as WorkflowStatus)) {
      throw new HttpError(
        409,
        `A ${existing.workflowStatus} referral cannot be edited. Only drafts and returned referrals can be revised.`
      );
    }

    const updated = await prisma.referral.update({
      where: { id: existing.id },
      data: {
        ...(input.identifiedNeed !== undefined ? { identifiedNeed: input.identifiedNeed } : {}),
        ...(input.referralReason !== undefined ? { referralReason: input.referralReason } : {}),
        ...(input.referredOffice !== undefined ? { referredOffice: input.referredOffice } : {}),
        ...(input.receiverName !== undefined ? { receiverName: input.receiverName } : {}),
        ...(input.referralDate ? { referralDate: new Date(input.referralDate) } : {}),
        ...(input.followUpDate ? { followUpDate: new Date(input.followUpDate) } : {}),
        ...(input.priorityLevel ? { priorityLevel: fromApiRisk(input.priorityLevel) } : {}),
        ...(input.outcome !== undefined ? { outcome: input.outcome } : {}),
        ...(input.remarks !== undefined ? { remarks: input.remarks } : {}),
      },
      include: WITH_NAMES,
    });

    res.json(serializeReferral(updated));
  })
);

const workflowSchema = z.object({
  action: z.enum(["submit", "approve", "return", "refer"]),
  /** Mandatory for `return` — the BHW cannot act on a bare rejection. */
  remarks: z.string().optional(),
});

/**
 * The single entry point for every workflow move. One route rather than four
 * means the role check, the legal-transition check and the audit write cannot
 * drift apart between actions.
 */
referralsRouter.post(
  "/:id/workflow",
  asyncHandler(async (req, res) => {
    const { action, remarks } = workflowSchema.parse(req.body);
    const rule = TRANSITIONS[action];

    const existing = await prisma.referral.findUnique({
      where: { id: req.params.id },
      include: { pwd: { select: { fullName: true } } },
    });
    if (!existing) throw new HttpError(404, "Referral not found.");

    // 403 — the caller's role may never make this move.
    if (req.user!.role !== rule.role) {
      throw new HttpError(403, `Only the ${rule.role === "bhw" ? "BHW" : "Administrator"} can ${action} a referral.`);
    }
    // A BHW may only submit their own work.
    if (rule.role === "bhw" && existing.createdById !== req.user!.id) {
      throw new HttpError(403, "You can only submit referrals you created.");
    }
    // 409 — the move is legal for this role, but not from the current state.
    if (!rule.from.includes(existing.workflowStatus as WorkflowStatus)) {
      throw new HttpError(
        409,
        `Cannot ${action} a referral that is ${existing.workflowStatus}. Expected it to be ${rule.from.join(" or ")}.`
      );
    }
    if (action === "return" && !remarks?.trim()) {
      throw new HttpError(400, "Remarks are required when returning a referral.");
    }

    const now = new Date();
    const updated = await prisma.referral.update({
      where: { id: existing.id },
      data: {
        workflowStatus: rule.to,
        ...(action === "submit" ? { submittedAt: now, reviewRemarks: "" } : {}),
        ...(action === "approve" || action === "return"
          ? { reviewedById: req.user!.id, reviewedAt: now, reviewRemarks: remarks?.trim() ?? "" }
          : {}),
      },
      include: WITH_NAMES,
    });

    await prisma.recentUpdate.create({
      data: {
        type: "Referral",
        actor: req.user!.fullName,
        action: `Referral ${rule.to.toLowerCase()}`,
        subject: existing.pwd?.fullName ?? "",
      },
    });

    res.json(serializeReferral(updated));
  })
);

const statusSchema = z.object({
  status: z.string(),
  outcome: z.string().optional(),
  remarks: z.string().optional(),
});

// FR-13/FR-14 — referral status uses its own vocabulary: Pending, Received,
// In Progress, Completed, Escalated, Cancelled. This is downstream tracking of
// a referral that has already left the office, so it belongs to the
// Administrator and only applies once the referral has been Referred.
referralsRouter.patch(
  "/:id/status",
  requireRole("administrator"),
  asyncHandler(async (req, res) => {
    const input = statusSchema.parse(req.body);
    const existing = await prisma.referral.findUnique({
      where: { id: req.params.id },
      include: { pwd: { select: { fullName: true } } },
    });
    if (!existing) throw new HttpError(404, "Referral not found.");

    if (existing.workflowStatus !== "Referred") {
      throw new HttpError(
        409,
        `This referral is still ${existing.workflowStatus}. Only a referral that has been referred can be tracked.`
      );
    }

    const updated = await prisma.referral.update({
      where: { id: existing.id },
      data: {
        status: fromApiReferralStatus(input.status),
        ...(input.outcome !== undefined ? { outcome: input.outcome } : {}),
        ...(input.remarks !== undefined ? { remarks: input.remarks } : {}),
      },
      include: WITH_NAMES,
    });

    await prisma.recentUpdate.create({
      data: {
        type: "Status",
        actor: req.user!.fullName,
        action: `Referral status changed to ${input.status}`,
        subject: existing.pwd?.fullName ?? "",
      },
    });

    res.json(serializeReferral(updated));
  })
);

const followUpSchema = z.object({
  followUpStatus: z.string(),
  followUpDate: z.string().optional(),
  outcome: z.string().optional(),
});

// FR-15/FR-16 — follow-up progress. Deliberately a separate vocabulary from the
// referral status above: Scheduled, Completed, Overdue, Missed.
referralsRouter.patch(
  "/:id/follow-up",
  requireRole("administrator"),
  asyncHandler(async (req, res) => {
    const input = followUpSchema.parse(req.body);
    const existing = await prisma.referral.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new HttpError(404, "Referral not found.");

    const updated = await prisma.referral.update({
      where: { id: existing.id },
      data: {
        followUpStatus: fromApiFollowUp(input.followUpStatus),
        ...(input.followUpDate ? { followUpDate: new Date(input.followUpDate) } : {}),
        ...(input.outcome !== undefined ? { outcome: input.outcome } : {}),
      },
      include: WITH_NAMES,
    });
    res.json(serializeReferral(updated));
  })
);
