// FR-03 — PWD profile management.

import { Router } from "express";
import { z } from "zod";
import { prisma } from "../prisma";
import { asyncHandler, HttpError } from "../middleware/errors";
import { fromApiDisability, fromApiDisabilityList, fromApiRisk } from "../codecs";
import { serializeProfile } from "../serializers";
import { RISK_SORT_ORDER } from "../ordering";
import { requireRole } from "../middleware/auth";
import { indicatorSchema, type Indicators } from "../riskEngine";
import { runAssessment } from "../services/riskAssessment";

export const profilesRouter = Router();

/**
 * Philippine mobile number: 11 digits beginning 09, e.g. 09171234567.
 *
 * "N/A" and "" are accepted because several of these fields are genuinely
 * optional — a PWD living alone has no caregiver contact to give. The form
 * greys those inputs out rather than demanding a number.
 */
const PH_MOBILE = /^09\d{9}$/;
const phMobile = (label: string) =>
  z
    .string()
    .default("")
    .refine((v) => v === "" || v === "N/A" || PH_MOBILE.test(v), {
      message: `${label} must be a Philippine mobile number — 11 digits starting with 09, e.g. 09171234567.`,
    });

/**
 * Strict: an email field holds an email address or nothing at all.
 *
 * Unlike the phone fields, "N/A" is NOT accepted here. A phone field has to
 * carry it because the caregiver section stores N/A when there is no caregiver
 * to ring, but nothing stores a placeholder in the email column — so anything
 * that is not a real address is a typo, and silently keeping it would leave an
 * unusable value in a contact field.
 *
 * The pattern requires a dotted domain and a two-or-more letter TLD, which
 * rejects the near-misses a looser check waves through: "a@b", "a@b.c",
 * "name@example." and "name@@example.com".
 */
const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

const optionalEmail = z
  .string()
  .default("")
  .transform((v) => v.trim())
  .refine((v) => v === "" || EMAIL.test(v), {
    message: "Enter a valid email address, e.g. name@example.com — or leave it blank.",
  });

const profileSchema = z.object({
  fullName: z.string().min(1, "Full name is required."),
  dateOfBirth: z.string().min(1, "Date of birth is required."),
  sex: z.string().min(1, "Sex is required."),
  address: z.string().min(1, "Address is required."),
  contactNumber: phMobile("Contact number"),
  civilStatus: z.string().default(""),
  /** The disability printed on the PWD ID card. Reports and filters group by this. */
  disabilityType: z.string().min(1, "Primary disability is required."),
  /** Every disability, primary included. At least one entry. */
  disabilityTypes: z.array(z.string()).min(1, "Select at least one disability."),
  pwdIdNumber: z.string().min(1, "PWD ID number is required."),
  pwdIdStatus: z.enum(["Active", "Expired", "Pending"]).default("Active"),
  dateRegistered: z.string().min(1, "Date registered is required."),
  assistiveDevice: z.string().default("None"),
  // Optional: an unknown household size stays null rather than defaulting to 1.
  householdSize: z.coerce.number().int().min(1).nullish(),
  livingCondition: z.string().default(""),
  supportSituation: z.string().default(""),
  // Optional. Accepts "" or "N/A" as well as a number — not every household
  // has a second phone to give.
  householdContactNumber: phMobile("Household contact number"),
  householdEmail: optionalEmail,
  email: optionalEmail,
  caregiverName: z.string().default("None"),
  caregiverRelationship: z.string().default("N/A"),
  caregiverContact: phMobile("Caregiver contact"),
  caregiverAvailability: z.string().default("No caregiver"),
  purok: z.string().min(1, "Purok is required."),
  // Collected at registration so a new PWD gets an automatic initial risk
  // assessment (rule engine + Random Forest) instead of sitting at the
  // schema default (LowRisk) until someone files a separate Welfare
  // Assessment. Not persisted on the profile row itself — see toRow().
  indicators: indicatorSchema.default({}),
});

/** Columns only: `indicators` drives a separate assessment, never a column. */
const toRow = (input: z.infer<typeof profileSchema>) => {
  const { disabilityTypes, indicators: _indicators, ...rest } = input;
  return {
    ...rest,
    // Primary stays a real enum column -- it is what the reports group by.
    disabilityType: fromApiDisability(input.disabilityType),
    disabilityTypes: fromApiDisabilityList(disabilityTypes),
    dateOfBirth: new Date(input.dateOfBirth),
    dateRegistered: new Date(input.dateRegistered),
  };
};

/** Latest assessment date per PWD, for the `lastAssessment` display field. */
async function lastAssessmentDates(ids: string[]): Promise<Map<string, Date>> {
  if (ids.length === 0) return new Map();
  const rows = await prisma.assessment.groupBy({
    by: ["pwdId"],
    where: { pwdId: { in: ids } },
    _max: { date: true },
  });
  return new Map(rows.filter((r) => r._max.date).map((r) => [r.pwdId, r._max.date!]));
}

// FR-18 default ordering: High -> Moderate -> Low, then nearest follow-up date
// within each group. Applied here so every list view inherits it.
profilesRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const { search, disabilityType, purok, riskStatus } = req.query as Record<string, string>;

    const profiles = await prisma.pwdProfile.findMany({
      where: {
        active: true,
        ...(riskStatus ? { riskStatus: fromApiRisk(riskStatus) } : {}),
        ...(purok ? { purok } : {}),
        ...(search
          ? {
              OR: [
                // MySQL's default collation is case-insensitive, so `contains`
                // already matches regardless of case. Prisma's `mode` argument
                // is PostgreSQL-only and is not generated for this provider.
                { fullName: { contains: search } },
                { pwdIdNumber: { contains: search } },
              ],
            }
          : {}),
      },
      include: {
        referrals: {
          where: { followUpDate: { not: null }, followUpStatus: { not: "Completed" } },
          orderBy: { followUpDate: "asc" },
          take: 1,
        },
      },
    });

    const lastDates = await lastAssessmentDates(profiles.map((p) => p.id));

    const sorted = profiles.sort((a, b) => {
      const byRisk = RISK_SORT_ORDER[a.riskStatus] - RISK_SORT_ORDER[b.riskStatus];
      if (byRisk !== 0) return byRisk;
      const aNext = a.referrals[0]?.followUpDate?.getTime() ?? Infinity;
      const bNext = b.referrals[0]?.followUpDate?.getTime() ?? Infinity;
      if (aNext !== bNext) return aNext - bNext;
      return a.fullName.localeCompare(b.fullName);
    });

    const serialized = sorted.map((p) => serializeProfile(p, lastDates.get(p.id) ?? null));
    // Filtered in application code rather than the DB query: a PWD can now
    // carry several disability types, and the list is small enough (a single
    // barangay's registry) that this costs nothing in practice.
    res.json(
      disabilityType
        ? serialized.filter((p) => (p.disabilityTypes as string[]).includes(disabilityType))
        : serialized
    );
  })
);

profilesRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const profile = await prisma.pwdProfile.findUnique({
      where: { id: req.params.id },
    });
    if (!profile) throw new HttpError(404, "PWD profile not found.");
    const last = await prisma.assessment.findFirst({
      where: { pwdId: profile.id },
      orderBy: { date: "desc" },
      select: { date: true },
    });
    res.json(serializeProfile(profile, last?.date ?? null));
  })
);

// The Administrator owns the PWD register. A BHW reads profiles in order to
// assess and refer, but never creates, edits or archives one.
profilesRouter.post(
  "/",
  requireRole("administrator"),
  asyncHandler(async (req, res) => {
    const input = profileSchema.parse(req.body);
    const existing = await prisma.pwdProfile.findUnique({
      where: { pwdIdNumber: input.pwdIdNumber },
    });
    if (existing) throw new HttpError(409, `PWD ID ${input.pwdIdNumber} is already registered.`);

    const created = await prisma.pwdProfile.create({ data: toRow(input) });

    // FR-07/FR-08 — assess risk immediately from the indicators collected at
    // registration, so a new PWD arrives with a real risk level instead of
    // silently sitting at the schema default (LowRisk) until someone files a
    // separate Welfare Assessment. assistiveDevice feeds the device fields
    // since that is the only device detail known at this point.
    const assessment = await runAssessment(
      created.id,
      input.indicators as Indicators,
      {
        healthConcern: "",
        checkupAttendance: "Regular",
        therapyAttendance: "Regular",
        medicationAccess: "Accessible",
        deviceType: input.assistiveDevice,
        deviceCondition: "Good",
        needsRepair: false,
        needsReplacement: false,
        urgentNeed: "",
        remarks: "Automatically generated at PWD registration.",
        recommendedAction: "",
      },
      req.user!.id
    );

    await prisma.recentUpdate.create({
      data: {
        type: "Profile",
        actor: req.user?.fullName ?? "Administrator",
        action: "Created PWD profile and initial risk screening",
        subject: created.fullName,
      },
    });

    // Re-read so riskStatus reflects the screening that just ran.
    const withRisk = await prisma.pwdProfile.findUnique({ where: { id: created.id } });
    res.status(201).json(serializeProfile(withRisk!, assessment.date));
  })
);

profilesRouter.put(
  "/:id",
  requireRole("administrator"),
  asyncHandler(async (req, res) => {
    const input = profileSchema.parse(req.body);
    const existing = await prisma.pwdProfile.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new HttpError(404, "PWD profile not found.");

    const clash = await prisma.pwdProfile.findUnique({
      where: { pwdIdNumber: input.pwdIdNumber },
    });
    if (clash && clash.id !== existing.id) {
      throw new HttpError(409, `PWD ID ${input.pwdIdNumber} belongs to another record.`);
    }

    const updated = await prisma.pwdProfile.update({
      where: { id: existing.id },
      // The form submits the complete set of disabilities each time, and
      // toRow() writes it wholesale, so unticking one actually removes it.
      data: toRow(input),
    });
    await prisma.recentUpdate.create({
      data: {
        type: "Profile",
        actor: req.user?.fullName ?? "Administrator",
        action: "Updated PWD profile",
        subject: updated.fullName,
      },
    });
    const last = await prisma.assessment.findFirst({
      where: { pwdId: updated.id },
      orderBy: { date: "desc" },
      select: { date: true },
    });
    res.json(serializeProfile(updated, last?.date ?? null));
  })
);

// Soft delete — assessment and referral history must survive for FR-25.
profilesRouter.delete(
  "/:id",
  requireRole("administrator"),
  asyncHandler(async (req, res) => {
    const existing = await prisma.pwdProfile.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new HttpError(404, "PWD profile not found.");
    await prisma.pwdProfile.update({ where: { id: existing.id }, data: { active: false } });
    res.status(204).end();
  })
);
