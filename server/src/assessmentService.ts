// Shared assessment scoring, AI prediction and at-risk flagging.
//
// Extracted so the two places that create an assessment — the Welfare
// Assessment form (assessments.routes.ts) and the initial risk screening that
// runs when a PWD is first registered (profiles.routes.ts) — go through one
// implementation. Duplicating it would let the two drift, and FR-07 requires a
// single authoritative scoring path.

import { prisma } from "./prisma";
import { computeRuleBasedScore, INDICATOR_KEYS, type Indicators } from "./riskEngine";
import { predictRisk } from "./aiClient";

export const INDICATOR_LABELS: Record<(typeof INDICATOR_KEYS)[number], string> = {
  unresolvedHealthNeed: "Unresolved health need",
  pendingReferral: "Pending referral",
  missedCheckup: "Missed or irregular checkup",
  medicationConcern: "Medication concern",
  treatmentTherapyNeed: "Treatment or therapy need",
  urgentMedicalCondition: "Urgent medical condition",
};

/** Intake answers. All optional — the initial screening supplies none of them. */
export interface IntakeAnswers {
  healthConcern?: string;
  checkupAttendance?: string;
  therapyAttendance?: string;
  medicationAccess?: string;
  deviceType?: string;
  deviceCondition?: string;
  needsRepair?: boolean;
  needsReplacement?: boolean;
  urgentNeed?: string;
  remarks?: string;
  recommendedAction?: string;
}

/**
 * Scores the indicators, asks the Random Forest for its advisory opinion and
 * writes the assessment row.
 *
 * The AI result is stored in its own columns and never merged into the
 * rule-based score (FR-09). A prediction failure is swallowed: the rule-based
 * score stands on its own and the prediction can be retried, so an unreachable
 * AI service must not block an assessment from being recorded.
 */
export async function createAssessmentRecord(opts: {
  pwdId: string;
  indicators: Indicators;
  assessedById: string;
  date?: Date;
  intake?: IntakeAnswers;
}) {
  const { pwdId, indicators, assessedById, intake = {} } = opts;
  const date = opts.date ?? new Date();

  const rule = computeRuleBasedScore(indicators);
  const ai = await predictRisk(indicators).catch((err: Error) => {
    console.warn("[assessment] AI service unavailable:", err.message);
    return null;
  });

  const created = await prisma.assessment.create({
    data: {
      pwdId,
      date,
      assessedById,
      healthConcern: intake.healthConcern ?? "",
      checkupAttendance: intake.checkupAttendance ?? "Regular",
      therapyAttendance: intake.therapyAttendance ?? "Regular",
      medicationAccess: intake.medicationAccess ?? "Accessible",
      deviceType: intake.deviceType ?? "",
      deviceCondition: intake.deviceCondition ?? "Good",
      needsRepair: intake.needsRepair ?? false,
      needsReplacement: intake.needsReplacement ?? false,
      urgentNeed: intake.urgentNeed ?? "",
      remarks: intake.remarks ?? "",
      recommendedAction: intake.recommendedAction ?? "",
      ...indicators,
      ruleScore: rule.score,
      ruleLevel: rule.level,
      ruleVersion: rule.ruleVersion,
      triggersImmediateReview: rule.triggersImmediateReview,
      aiPredicted: ai?.level ?? null,
      aiProbLow: ai?.probabilities.LowRisk ?? null,
      aiProbModerate: ai?.probabilities.ModerateRisk ?? null,
      aiProbHigh: ai?.probabilities.HighRisk ?? null,
      aiModelVersion: ai?.modelVersion ?? null,
      aiPredictedAt: ai ? new Date() : null,
    },
  });

  // A flagged case is opened for anything above Low, and unconditionally when
  // an urgent medical condition is present (FR-08).
  if (rule.level !== "LowRisk" || rule.triggersImmediateReview) {
    const flagReason = rule.present.map((k) => INDICATOR_LABELS[k]).join("; ");
    await prisma.atRiskCase.upsert({
      where: { pwdId },
      create: {
        pwdId,
        assessmentId: created.id,
        flagReason,
        dateFlagged: created.date,
        followUpStatus: "Scheduled",
        status: "Open",
      },
      update: {
        assessmentId: created.id,
        flagReason,
        dateFlagged: created.date,
        status: "Open",
      },
    });
  }

  // Provisional risk status until the Administrator confirms. Using the
  // rule-based level (rather than leaving the previous value) keeps an
  // unconfirmed high-risk PWD visible in list ordering and dashboard counts.
  await prisma.pwdProfile.update({ where: { id: pwdId }, data: { riskStatus: rule.level } });

  return { assessment: created, rule, ai };
}
