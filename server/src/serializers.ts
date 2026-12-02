// Converts Prisma rows into the exact object shapes the frontend already
// consumes (see src/app/data/mockData.ts). Keeping this in one place means a
// page can be pointed at the API without touching its rendering code.

import type {
  Assessment, AtRiskCase, AuditLog, DisabilityType, PwdProfile, Referral,
  RecentUpdate, SystemUser,
} from "@prisma/client";
import {
  toApiRisk, toApiReferralStatus, toApiDisability, toApiFollowUp,
  toApiPwdIdStatus, toApiCaseStatus, toApiUserStatus, toApiUpdateType, toApiRole,
  toIsoDate, toIsoDateTime,
} from "./codecs";
import { INDICATOR_KEYS } from "./riskEngine";
import { ROLE_TITLES } from "./middleware/auth";

/** Age in whole years, derived rather than stored so it can never go stale. */
export function ageFrom(dateOfBirth: Date, now = new Date()): number {
  let age = now.getFullYear() - dateOfBirth.getFullYear();
  const m = now.getMonth() - dateOfBirth.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < dateOfBirth.getDate())) age--;
  return age;
}

type ProfileWithDisabilities = PwdProfile & {
  additionalDisabilities?: { type: DisabilityType }[];
};

export function serializeProfile(p: ProfileWithDisabilities, lastAssessment?: Date | null) {
  const additional = (p.additionalDisabilities ?? []).map((d) => toApiDisability(d.type));
  return {
    id: p.id,
    fullName: p.fullName,
    dateOfBirth: toIsoDate(p.dateOfBirth),
    age: ageFrom(p.dateOfBirth),
    sex: p.sex,
    address: p.address,
    contactNumber: p.contactNumber,
    civilStatus: p.civilStatus,
    // Primary disability — the one on the PWD ID card, and what reports group by.
    disabilityType: toApiDisability(p.disabilityType),
    additionalDisabilities: additional,
    /** Every disability, primary first. Convenient for display; derived, not stored. */
    disabilityTypes: [toApiDisability(p.disabilityType), ...additional],
    pwdIdNumber: p.pwdIdNumber,
    pwdIdStatus: toApiPwdIdStatus(p.pwdIdStatus),
    dateRegistered: toIsoDate(p.dateRegistered),
    assistiveDevice: p.assistiveDevice,
    householdSize: p.householdSize,
    livingCondition: p.livingCondition,
    supportSituation: p.supportSituation,
    householdContactNumber: p.householdContactNumber,
    householdEmail: p.householdEmail,
    caregiverName: p.caregiverName,
    caregiverRelationship: p.caregiverRelationship,
    caregiverContact: p.caregiverContact,
    caregiverAvailability: p.caregiverAvailability,
    lastAssessment: toIsoDate(lastAssessment ?? null),
    riskStatus: toApiRisk(p.riskStatus),
    purok: p.purok,
  };
}

/** The six indicators as the frontend's RiskIndicators record. */
export function serializeIndicators(a: Assessment): Record<string, boolean> {
  return Object.fromEntries(INDICATOR_KEYS.map((k) => [k, a[k]]));
}

type AssessmentWithNames = Assessment & {
  assessedBy?: { fullName: string } | null;
  confirmedBy?: { fullName: string } | null;
};

export function serializeAssessment(a: AssessmentWithNames) {
  return {
    id: a.id,
    pwdId: a.pwdId,
    date: toIsoDate(a.date),
    assessedBy: a.assessedBy?.fullName ?? "",
    healthConcern: a.healthConcern,
    checkupAttendance: a.checkupAttendance,
    therapyAttendance: a.therapyAttendance,
    medicationAccess: a.medicationAccess,
    deviceType: a.deviceType,
    deviceCondition: a.deviceCondition,
    needsRepair: a.needsRepair,
    needsReplacement: a.needsReplacement,
    urgentNeed: a.urgentNeed,
    remarks: a.remarks,
    recommendedAction: a.recommendedAction,
    indicators: serializeIndicators(a),

    // Rule-based and AI results are deliberately kept apart (FR-09).
    ruleBased: {
      score: a.ruleScore,
      level: toApiRisk(a.ruleLevel),
      ruleVersion: a.ruleVersion,
      triggersImmediateReview: a.triggersImmediateReview,
    },
    aiPrediction: a.aiPredicted
      ? {
          predicted: toApiRisk(a.aiPredicted),
          probabilities: {
            "Low Risk": a.aiProbLow ?? 0,
            "Moderate Risk": a.aiProbModerate ?? 0,
            "High Risk": a.aiProbHigh ?? 0,
          },
          modelVersion: a.aiModelVersion ?? "",
          predictedAt: toIsoDateTime(a.aiPredictedAt),
        }
      : null,
    confirmation: a.confirmedLevel
      ? {
          confirmedLevel: toApiRisk(a.confirmedLevel),
          confirmedBy: a.confirmedBy?.fullName ?? "",
          confirmedAt: toIsoDate(a.confirmedAt),
          overridden: a.overridden ?? false,
        }
      : null,
    // Legacy field kept so existing UI that reads `riskLevel` still works.
    riskLevel: toApiRisk(a.confirmedLevel ?? a.ruleLevel),
  };
}

type CaseWithRelations = AtRiskCase & {
  pwd: PwdProfile;
  assessment: AssessmentWithNames;
};

export function serializeAtRiskCase(c: CaseWithRelations) {
  const a = c.assessment;
  return {
    id: c.id,
    pwdId: c.pwdId,
    pwdName: c.pwd.fullName,
    flagReason: c.flagReason,
    indicators: serializeIndicators(a),
    riskScore: a.ruleScore,
    priorityLevel: toApiRisk(a.ruleLevel),
    aiPrediction: a.aiPredicted
      ? {
          predicted: toApiRisk(a.aiPredicted),
          probabilities: {
            "Low Risk": a.aiProbLow ?? 0,
            "Moderate Risk": a.aiProbModerate ?? 0,
            "High Risk": a.aiProbHigh ?? 0,
          },
        }
      : null,
    confirmation: a.confirmedLevel
      ? {
          confirmedLevel: toApiRisk(a.confirmedLevel),
          confirmedBy: a.confirmedBy?.fullName ?? "",
          confirmedAt: toIsoDate(a.confirmedAt),
          overridden: a.overridden ?? false,
        }
      : null,
    assessmentId: a.id,
    triggersImmediateReview: a.triggersImmediateReview,
    dateFlagged: toIsoDate(c.dateFlagged),
    lastAssessment: toIsoDate(a.date),
    followUpStatus: toApiFollowUp(c.followUpStatus),
    status: toApiCaseStatus(c.status),
  };
}

type ReferralWithNames = Referral & {
  pwd?: { fullName: string } | null;
  createdBy?: { fullName: string } | null;
  reviewedBy?: { fullName: string } | null;
};

export function serializeReferral(r: ReferralWithNames) {
  return {
    id: r.id,
    pwdId: r.pwdId,
    pwdName: r.pwd?.fullName ?? "",
    referralType: r.referralType,
    identifiedNeed: r.identifiedNeed,
    referralReason: r.referralReason,
    referredOffice: r.referredOffice,
    receiverName: r.receiverName,
    referralDate: toIsoDate(r.referralDate),
    followUpDate: toIsoDate(r.followUpDate),
    followUpStatus: toApiFollowUp(r.followUpStatus),
    priorityLevel: toApiRisk(r.priorityLevel),
    status: toApiReferralStatus(r.status),
    outcome: r.outcome,
    remarks: r.remarks,
    // Approval workflow — a separate axis from `status` above.
    workflowStatus: r.workflowStatus,
    createdById: r.createdById ?? "",
    createdByName: r.createdBy?.fullName ?? "",
    submittedAt: toIsoDateTime(r.submittedAt),
    reviewedById: r.reviewedById ?? "",
    reviewedByName: r.reviewedBy?.fullName ?? "",
    reviewedAt: toIsoDateTime(r.reviewedAt),
    reviewRemarks: r.reviewRemarks,
  };
}

export const serializeRecentUpdate = (u: RecentUpdate) => ({
  id: u.id,
  type: toApiUpdateType(u.type),
  actor: u.actor,
  action: u.action,
  subject: u.subject,
  dateTime: toIsoDateTime(u.dateTime),
});

export const serializeAuditLog = (l: AuditLog) => ({
  id: l.id,
  user: l.userName,
  action: l.action,
  module: l.module,
  entityId: l.entityId,
  dateTime: toIsoDateTime(l.dateTime),
});

/**
 * `role` is the machine value the frontend branches on; `roleTitle` is the
 * human label for display. Emitting both means no page has to hard-code the
 * wording of a role, and the label can be reworded in exactly one place.
 */
export const serializeUser = (u: SystemUser) => ({
  id: u.id,
  fullName: u.fullName,
  username: u.username,
  role: toApiRole(u.role),
  roleTitle: ROLE_TITLES[toApiRole(u.role)],
  status: toApiUserStatus(u.status),
  lastLogin: toIsoDateTime(u.lastLogin),
  contactNumber: u.contactNumber,
});
