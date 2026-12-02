// FR-03 — PWD profile management.

import { Router } from "express";
import { z } from "zod";
import { prisma } from "../prisma";
import { asyncHandler, HttpError } from "../middleware/errors";
import { fromApiDisability, fromApiRisk } from "../codecs";
import { serializeProfile } from "../serializers";
import { RISK_SORT_ORDER } from "../ordering";
import { requireRole } from "../middleware/auth";
import { createAssessmentRecord } from "../assessmentService";
import { INDICATOR_KEYS, type Indicators } from "../riskEngine";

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
  disabilityType: z.string(),
  /** Co-occurring disabilities. The primary above is never repeated here. */
  additionalDisabilities: z.array(z.string()).default([]),
  pwdIdNumber: z.string().min(1, "PWD ID number is required."),
  pwdIdStatus: z.enum(["Active", "Expired", "Pending"]).default("Active"),
  dateRegistered: z.string().min(1, "Date registered is required."),
  assistiveDevice: z.string().default("None"),
  householdSize: z.coerce.number().int().min(1).default(1),
  livingCondition: z.string().default(""),
  supportSituation: z.string().default(""),
  // Optional. Accepts "" or "N/A" as well as a number — not every household
  // has a second phone to give.
  householdContactNumber: phMobile("Household contact number"),
  householdEmail: optionalEmail,
  caregiverName: z.string().default("None"),
  caregiverRelationship: z.string().default("N/A"),
  caregiverContact: phMobile("Caregiver contact"),
  caregiverAvailability: z.string().default("No caregiver"),
  purok: z.string().min(1, "Purok is required."),

  /**
   * The six health indicators, for the initial risk screening. Optional: when
   * present the profile and its first assessment are created together and the
   * Random Forest runs immediately; when absent the PWD is simply unassessed.
   */
  initialIndicators: z
    .object(
      Object.fromEntries(
        INDICATOR_KEYS.map((k) => [k, z.boolean().default(false)])
      ) as Record<(typeof INDICATOR_KEYS)[number], z.ZodDefault<z.ZodBoolean>>
    )
    .optional(),
});

/**
 * Columns only. `additionalDisabilities` is a relation and is written
 * separately, so it is destructured out here rather than spread into the row.
 */
const toRow = (input: z.infer<typeof profileSchema>) => {
  const {
    additionalDisabilities: _disabilities,
    initialIndicators: _indicators,
    ...columns
  } = input;
  return {
    ...columns,
    disabilityType: fromApiDisability(input.disabilityType),
    dateOfBirth: new Date(input.dateOfBirth),
    dateRegistered: new Date(input.dateRegistered),
  };
};

/**
 * The additional disabilities to store: de-duplicated, and never containing the
 * primary disability — holding it in both places would double-count the PWD in
 * any report that sums across the two.
 */
function additionalDisabilityRows(input: z.infer<typeof profileSchema>) {
  const primary = fromApiDisability(input.disabilityType);
  const unique = new Set(input.additionalDisabilities.map(fromApiDisability));
  unique.delete(primary);
  return [...unique].map((type) => ({ type }));
}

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
        ...(disabilityType ? { disabilityType: fromApiDisability(disabilityType) } : {}),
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
        additionalDisabilities: true,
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

    res.json(sorted.map((p) => serializeProfile(p, lastDates.get(p.id) ?? null)));
  })
);

profilesRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const profile = await prisma.pwdProfile.findUnique({
      where: { id: req.params.id },
      include: { additionalDisabilities: true },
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

    const created = await prisma.pwdProfile.create({
      data: {
        ...toRow(input),
        additionalDisabilities: { create: additionalDisabilityRows(input) },
      },
      include: { additionalDisabilities: true },
    });

    // Initial risk screening. When the form supplies the six indicators, the
    // profile and its first assessment are created together, so the Random
    // Forest and the rule-based engine both run immediately and the new PWD
    // arrives with a real risk level instead of silently defaulting to Low.
    //
    // Omitting the indicators is allowed and leaves the PWD unassessed — the
    // model takes those six answers as its ONLY inputs, so inventing them from
    // a blank form would simply label everyone Low Risk.
    let assessed = false;
    if (input.initialIndicators) {
      await createAssessmentRecord({
        pwdId: created.id,
        indicators: input.initialIndicators as Indicators,
        assessedById: req.user!.id,
      });
      assessed = true;
    }

    await prisma.recentUpdate.create({
      data: {
        type: "Profile",
        actor: req.user?.fullName ?? "Administrator",
        action: assessed ? "Created PWD profile and initial risk screening" : "Created PWD profile",
        subject: created.fullName,
      },
    });

    // Re-read so riskStatus reflects the screening that just ran.
    const fresh = await prisma.pwdProfile.findUnique({
      where: { id: created.id },
      include: { additionalDisabilities: true },
    });
    res.status(201).json(serializeProfile(fresh!, assessed ? new Date() : null));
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
      data: {
        ...toRow(input),
        // Replaced wholesale rather than merged: the form submits the complete
        // set, so a disability the coordinator unticked must actually go away.
        additionalDisabilities: {
          deleteMany: {},
          create: additionalDisabilityRows(input),
        },
      },
      include: { additionalDisabilities: true },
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
