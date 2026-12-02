// Add / edit a PWD profile — Administrator only.
//
// The validation rules here mirror profiles.routes.ts exactly. The client
// checks exist for fast, specific feedback; the server remains authoritative
// and rejects the same input independently.

import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { ArrowLeft, Save, AlertCircle, ShieldAlert } from "lucide-react";
import { DISABILITY_TYPES, PUROKS, type DisabilityType, type PwdProfile } from "../data/mockData";
import { useApi } from "../lib/useApi";
import { api } from "../lib/api";
import { notify, errorMessage } from "../lib/notify";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Button } from "../components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "../components/ui/alert-dialog";

const selectCls =
  "border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700 bg-white w-full disabled:bg-gray-100 disabled:text-gray-400 disabled:cursor-not-allowed";

/** Philippine mobile number: 11 digits beginning 09. Matches the server regex. */
const PH_MOBILE = /^09\d{9}$/;

/** The sentinel meaning "does not apply", which greys dependent inputs out. */
const NA = "N/A";

/**
 * Strict email. Mirrors the server regex in profiles.routes.ts: a dotted domain
 * and a 2+ letter TLD, so "a@b", "a@b.c" and "name@example." are all rejected.
 * Deliberately does NOT accept "N/A" — see the server for why.
 */
const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

const CAREGIVER_AVAILABILITY = ["Full-time", "Part-time", "Occasional", "No caregiver"];
/** Drives the Household Contact section the way Availability drives Caregiver. */
const HOUSEHOLD_CONTACT_OPTIONS = ["Has household contact", NA];
const DEVICE_CONDITIONS = [NA, "Good", "Worn out", "Needs repair", "Needs replacement"];
const LIVING_CONDITIONS = ["", "Own home", "Renting", "Living with relatives", "Informal settler"];

/** The six scoring indicators, for the initial risk screening on a new record. */
const INDICATORS = [
  { key: "unresolvedHealthNeed", label: "Unresolved health need", weight: 2 },
  { key: "pendingReferral", label: "Pending referral / assistive device needs repair", weight: 2 },
  { key: "missedCheckup", label: "Missed or irregular checkup", weight: 2 },
  { key: "medicationConcern", label: "Unresolved medication concern", weight: 2 },
  { key: "treatmentTherapyNeed", label: "Treatment or therapy need", weight: 2 },
  { key: "urgentMedicalCondition", label: "Urgent medical condition", weight: 4 },
] as const;

type IndicatorKey = (typeof INDICATORS)[number]["key"];

function FormSection({
  title,
  children,
  note,
}: {
  title: string;
  children: React.ReactNode;
  note?: string;
}) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-6">
      <h3 className="text-sm font-semibold text-gray-700 uppercase tracking-wide pb-2 border-b border-gray-100">
        {title}
      </h3>
      {note && <p className="text-xs text-gray-400 mt-2">{note}</p>}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">{children}</div>
    </div>
  );
}

/**
 * `required` draws the asterisk; `error` turns the field red. Errors show
 * inline AND in a toast, so a problem below the fold is never missed silently.
 */
function Field({
  label,
  children,
  required,
  error,
  hint,
  full,
}: {
  label: string;
  children: React.ReactNode;
  required?: boolean;
  error?: string;
  hint?: string;
  full?: boolean;
}) {
  return (
    <div className={`flex flex-col gap-1 ${full ? "sm:col-span-2" : ""}`}>
      <Label className="text-gray-700 text-sm">
        {label}
        {required && <span className="text-red-600 ml-0.5">*</span>}
      </Label>
      {children}
      {error ? (
        <span className="text-xs text-red-600 flex items-center gap-1">
          <AlertCircle size={12} /> {error}
        </span>
      ) : (
        hint && <span className="text-xs text-gray-400">{hint}</span>
      )}
    </div>
  );
}

const BLANK = {
  fullName: "",
  dateOfBirth: "",
  sex: "Female",
  address: "",
  contactNumber: "",
  civilStatus: "Single",
  disabilityType: "Physical" as DisabilityType,
  pwdIdNumber: "",
  pwdIdStatus: "Active",
  dateRegistered: "",
  deviceCondition: NA,
  assistiveDevice: "",
  householdSize: "1",
  livingCondition: "",
  supportSituation: "",
  householdContact: "Has household contact",
  householdContactNumber: "",
  householdEmail: "",
  caregiverName: "",
  caregiverRelationship: "",
  caregiverContact: "",
  caregiverAvailability: "No caregiver",
  purok: "Purok 1",
};

export function PwdProfileFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isEdit = !!id && id !== "new";
  const { data: existing } = useApi<PwdProfile>(isEdit ? `/pwd-profiles/${id}` : null, [id]);

  const [form, setForm] = useState(BLANK);
  const [additional, setAdditional] = useState<DisabilityType[]>([]);
  const [indicators, setIndicators] = useState<Record<IndicatorKey, boolean>>({
    unresolvedHealthNeed: false,
    pendingReferral: false,
    missedCheckup: false,
    medicationConcern: false,
    treatmentTherapyNeed: false,
    urgentMedicalCondition: false,
  });
  const [screenNow, setScreenNow] = useState(true);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!existing) return;
    setForm({
      fullName: existing.fullName,
      dateOfBirth: existing.dateOfBirth,
      sex: existing.sex,
      address: existing.address,
      contactNumber: existing.contactNumber,
      civilStatus: existing.civilStatus,
      disabilityType: existing.disabilityType,
      pwdIdNumber: existing.pwdIdNumber,
      pwdIdStatus: existing.pwdIdStatus,
      dateRegistered: existing.dateRegistered,
      // A recorded device implies the condition is not "not applicable". The
      // exact condition lives on the assessment, not the profile.
      deviceCondition:
        existing.assistiveDevice && existing.assistiveDevice !== "None" ? "Good" : NA,
      assistiveDevice: existing.assistiveDevice,
      householdSize: String(existing.householdSize),
      livingCondition: existing.livingCondition,
      supportSituation: existing.supportSituation,
      householdContact: existing.householdContactNumber === NA ? NA : "Has household contact",
      householdContactNumber: existing.householdContactNumber ?? "",
      householdEmail: existing.householdEmail ?? "",
      caregiverName: existing.caregiverName,
      caregiverRelationship: existing.caregiverRelationship,
      caregiverContact: existing.caregiverContact,
      caregiverAvailability: existing.caregiverAvailability,
      purok: existing.purok,
    });
    setAdditional(existing.additionalDisabilities ?? []);
  }, [existing]);

  function update<K extends keyof typeof form>(field: K, value: (typeof form)[K]) {
    setForm((f) => ({ ...f, [field]: value }));
    // Clear a field's error the moment the user starts correcting it.
    setErrors((e) => (e[field as string] ? { ...e, [field as string]: "" } : e));
  }

  // ── Conditional sections ───────────────────────────────────────────────────
  // "No caregiver" switches off the whole caregiver section: there is nobody to
  // name, relate or ring, so those inputs grey out and store as N/A rather than
  // sitting there as misleading blanks. Device condition works the same way.
  const hasCaregiver = form.caregiverAvailability !== "No caregiver";
  const hasDevice = form.deviceCondition !== NA;
  const hasHouseholdContact = form.householdContact !== NA;

  useEffect(() => {
    setForm((f) =>
      hasCaregiver
        ? {
            ...f,
            caregiverName: f.caregiverName === "None" ? "" : f.caregiverName,
            caregiverRelationship: f.caregiverRelationship === NA ? "" : f.caregiverRelationship,
            caregiverContact: f.caregiverContact === NA ? "" : f.caregiverContact,
          }
        : { ...f, caregiverName: "None", caregiverRelationship: NA, caregiverContact: NA }
    );
  }, [hasCaregiver]);

  useEffect(() => {
    setForm((f) =>
      hasHouseholdContact
        ? {
            ...f,
            householdContactNumber: f.householdContactNumber === NA ? "" : f.householdContactNumber,
          }
        : // The number column stores the N/A sentinel; the email column never
          // does, because an email field holds an address or nothing at all.
          { ...f, householdContactNumber: NA, householdEmail: "" }
    );
  }, [hasHouseholdContact]);

  useEffect(() => {
    setForm((f) =>
      hasDevice
        ? { ...f, assistiveDevice: f.assistiveDevice === "None" ? "" : f.assistiveDevice }
        : { ...f, assistiveDevice: "None" }
    );
  }, [hasDevice]);

  /** Live preview of the rule-based score, matching riskEngine.ts weights. */
  const screenScore = useMemo(
    () => INDICATORS.reduce((sum, i) => sum + (indicators[i.key] ? i.weight : 0), 0),
    [indicators]
  );
  const screenLevel = screenScore >= 9 ? "High Risk" : screenScore >= 5 ? "Moderate Risk" : "Low Risk";

  /** Fills `errors` and returns the labels of everything wrong, for the toast. */
  function validate(): string[] {
    const e: Record<string, string> = {};
    const bad: string[] = [];

    const req = (key: keyof typeof form, label: string) => {
      if (!String(form[key]).trim()) {
        e[key] = label + " is required.";
        bad.push(label);
      }
    };
    req("fullName", "Full Name");
    req("dateOfBirth", "Date of Birth");
    req("address", "Address");
    req("pwdIdNumber", "PWD ID Number");
    req("dateRegistered", "Date Registered");
    req("purok", "Purok / Zone");

    const phone = (key: keyof typeof form, label: string) => {
      const v = String(form[key]).trim();
      if (v && v !== NA && !PH_MOBILE.test(v)) {
        e[key] = "Must be a Philippine mobile number — 11 digits starting 09.";
        bad.push(label);
      }
    };
    phone("contactNumber", "Contact Number");
    if (hasHouseholdContact) phone("householdContactNumber", "Household Contact Number");
    if (hasCaregiver) phone("caregiverContact", "Caregiver Contact Number");

    // Email is strict: a real address or empty. "N/A" is not a valid value here.
    const email = form.householdEmail.trim();
    if (hasHouseholdContact && email && !EMAIL.test(email)) {
      e.householdEmail = "Enter a valid email address, e.g. name@example.com — or leave it blank.";
      bad.push("Household Email");
    }

    if (hasCaregiver && !form.caregiverName.trim()) {
      e.caregiverName = 'Name the caregiver, or set Availability to "No caregiver".';
      bad.push("Caregiver Name");
    }
    if (hasDevice && !form.assistiveDevice.trim()) {
      e.assistiveDevice = 'Name the device, or set Device Condition to "N/A".';
      bad.push("Assistive Device");
    }

    setErrors(e);
    return bad;
  }

  /** Submit handler: validate, then ask for confirmation before writing. */
  function handleReview(ev: React.FormEvent) {
    ev.preventDefault();
    const bad = validate();
    if (bad.length > 0) {
      notify.missingFields(bad);
      // Bring the first offending field on screen.
      window.setTimeout(() => {
        document
          .querySelector<HTMLElement>("[data-error='true']")
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 0);
      return;
    }
    setConfirmOpen(true);
  }

  async function save() {
    setConfirmOpen(false);
    setSubmitting(true);
    const willScreen = !isEdit && screenNow;
    try {
      // `householdContact` only drives this form; the database records the
      // decision as N/A in the number column, so it is not part of the payload.
      const { householdContact: _switch, ...fields } = form;
      const payload = {
        ...fields,
        additionalDisabilities: additional,
        ...(willScreen ? { initialIndicators: indicators } : {}),
      };
      if (isEdit) {
        await api.put("/pwd-profiles/" + id, payload);
        notify.success("Profile updated", form.fullName);
      } else {
        await api.post("/pwd-profiles", payload);
        notify.success(
          "PWD registered",
          willScreen
            ? form.fullName + " — initial screening: " + screenLevel + ". Awaiting your confirmation."
            : form.fullName + " — saved as not yet assessed."
        );
      }
      navigate("/pwd-profiles");
    } catch (err) {
      // e.g. a duplicate PWD ID number, which the server rejects with 409.
      notify.error("Could not save the profile", errorMessage(err, "Please try again."));
    } finally {
      setSubmitting(false);
    }
  }

  const err = (k: string) => errors[k] || undefined;
  const mark = (k: string) => ({ "data-error": err(k) ? "true" : undefined });

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate("/pwd-profiles")}
          className="p-2 text-gray-500 hover:bg-gray-100 rounded-lg transition-colors"
        >
          <ArrowLeft size={18} />
        </button>
        <h1 className="text-2xl font-bold text-gray-900">
          {isEdit ? "Edit PWD Profile" : "Add PWD Profile"}
        </h1>
      </div>

      <p className="text-sm text-gray-500 -mt-2">
        Fields marked <span className="text-red-600">*</span> are required. Fields that do not apply
        are greyed out automatically.
      </p>

      <form onSubmit={handleReview} className="space-y-5">
        <FormSection title="Personal Information">
          <Field label="Full Name" required error={err("fullName")}>
            <Input
              {...mark("fullName")}
              value={form.fullName}
              onChange={(e) => update("fullName", e.target.value)}
            />
          </Field>
          <Field label="Date of Birth" required error={err("dateOfBirth")}>
            <Input
              {...mark("dateOfBirth")}
              type="date"
              value={form.dateOfBirth}
              onChange={(e) => update("dateOfBirth", e.target.value)}
            />
          </Field>
          <Field label="Sex">
            <select value={form.sex} onChange={(e) => update("sex", e.target.value)} className={selectCls}>
              <option>Female</option>
              <option>Male</option>
            </select>
          </Field>
          <Field label="Civil Status">
            <select
              value={form.civilStatus}
              onChange={(e) => update("civilStatus", e.target.value)}
              className={selectCls}
            >
              {["Single", "Married", "Widowed", "Separated"].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
          <Field label="Purok / Zone" required error={err("purok")}>
            <select value={form.purok} onChange={(e) => update("purok", e.target.value)} className={selectCls}>
              {PUROKS.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </Field>
          <Field label="Address" required error={err("address")}>
            <Input
              {...mark("address")}
              value={form.address}
              onChange={(e) => update("address", e.target.value)}
              placeholder="Street, Purok, Barangay"
            />
          </Field>
          <Field
            label="Contact Number"
            error={err("contactNumber")}
            hint="Philippine mobile, e.g. 09171234567"
          >
            <Input
              {...mark("contactNumber")}
              inputMode="numeric"
              maxLength={11}
              value={form.contactNumber}
              onChange={(e) => update("contactNumber", e.target.value.replace(/\D/g, ""))}
              placeholder="09XXXXXXXXX"
            />
          </Field>
        </FormSection>

        <FormSection
          title="Household Contact"
          note='How to reach the household when the PWD does not hold a phone themselves. Choose "N/A" if the household has no contact details to give.'
        >
          <Field label="Household Contact">
            <select
              value={form.householdContact}
              onChange={(e) => update("householdContact", e.target.value)}
              className={selectCls}
            >
              {HOUSEHOLD_CONTACT_OPTIONS.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          </Field>
          <Field
            label="Household Contact Number"
            error={err("householdContactNumber")}
            hint={hasHouseholdContact ? "Philippine mobile, e.g. 09171234567" : undefined}
          >
            <Input
              {...mark("householdContactNumber")}
              inputMode="numeric"
              maxLength={11}
              value={form.householdContactNumber}
              disabled={!hasHouseholdContact}
              onChange={(e) => update("householdContactNumber", e.target.value.replace(/\D/g, ""))}
              placeholder={hasHouseholdContact ? "09XXXXXXXXX" : "Not applicable"}
            />
          </Field>
          <Field
            label="Household Email Address"
            error={err("householdEmail")}
            hint={
              hasHouseholdContact
                ? "A real email address, or leave blank. N/A is not accepted here."
                : undefined
            }
            full
          >
            <Input
              {...mark("householdEmail")}
              type="email"
              inputMode="email"
              autoComplete="off"
              spellCheck={false}
              value={form.householdEmail}
              disabled={!hasHouseholdContact}
              onChange={(e) => update("householdEmail", e.target.value.trim())}
              placeholder={hasHouseholdContact ? "name@example.com" : "Not applicable"}
            />
          </Field>
        </FormSection>

        <FormSection
          title="Disability and PWD ID"
          note="The primary disability is the one printed on the PWD ID card and is what the reports group by. Tick any additional disabilities that also apply."
        >
          <Field label="Primary Disability" required>
            <select
              value={form.disabilityType}
              onChange={(e) => update("disabilityType", e.target.value as DisabilityType)}
              className={selectCls}
            >
              {DISABILITY_TYPES.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </Field>
          <Field label="PWD ID Number" required error={err("pwdIdNumber")}>
            <Input
              {...mark("pwdIdNumber")}
              value={form.pwdIdNumber}
              onChange={(e) => update("pwdIdNumber", e.target.value)}
              placeholder="PWD-YYYY-XXX"
            />
          </Field>
          <Field label="PWD ID Status">
            <select
              value={form.pwdIdStatus}
              onChange={(e) => update("pwdIdStatus", e.target.value)}
              className={selectCls}
            >
              {["Active", "Expired", "Pending"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
          <Field label="Date Registered" required error={err("dateRegistered")}>
            <Input
              {...mark("dateRegistered")}
              type="date"
              value={form.dateRegistered}
              onChange={(e) => update("dateRegistered", e.target.value)}
            />
          </Field>

          <Field label="Additional Disabilities" full>
            <div className="flex flex-wrap gap-2 pt-1">
              {DISABILITY_TYPES.filter((d) => d !== form.disabilityType).map((d) => {
                const on = additional.includes(d);
                return (
                  <button
                    type="button"
                    key={d}
                    onClick={() =>
                      setAdditional((prev) => (on ? prev.filter((x) => x !== d) : [...prev, d]))
                    }
                    className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                      on
                        ? "bg-indigo-100 text-indigo-800 border-indigo-300"
                        : "bg-white text-gray-500 border-gray-200 hover:bg-gray-50"
                    }`}
                  >
                    {d}
                  </button>
                );
              })}
            </div>
          </Field>
        </FormSection>

        <FormSection
          title="Assistive Device"
          note="Choose the condition first. If no device applies, leave it as N/A and the device name stays hidden."
        >
          <Field label="Device Condition">
            <select
              value={form.deviceCondition}
              onChange={(e) => update("deviceCondition", e.target.value)}
              className={selectCls}
            >
              {DEVICE_CONDITIONS.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
          {hasDevice && (
            <Field label="Assistive Device Used" required error={err("assistiveDevice")}>
              <Input
                {...mark("assistiveDevice")}
                value={form.assistiveDevice}
                onChange={(e) => update("assistiveDevice", e.target.value)}
                placeholder="e.g., Wheelchair, White Cane, Hearing Aid"
              />
            </Field>
          )}
        </FormSection>

        <FormSection title="Household Situation">
          <Field label="Household Size">
            <Input
              type="number"
              min="1"
              value={form.householdSize}
              onChange={(e) => update("householdSize", e.target.value)}
            />
          </Field>
          <Field label="Living Condition">
            <select
              value={form.livingCondition}
              onChange={(e) => update("livingCondition", e.target.value)}
              className={selectCls}
            >
              {LIVING_CONDITIONS.map((c) => (
                <option key={c} value={c}>
                  {c || "— Select —"}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Support Situation" full>
            <Input
              value={form.supportSituation}
              onChange={(e) => update("supportSituation", e.target.value)}
              placeholder="e.g., Has family support, Lives alone"
            />
          </Field>
        </FormSection>

        <FormSection
          title="Caregiver Information"
          note='Set Availability first. Choosing "No caregiver" greys out the rest of this section and records it as N/A.'
        >
          <Field label="Availability">
            <select
              value={form.caregiverAvailability}
              onChange={(e) => update("caregiverAvailability", e.target.value)}
              className={selectCls}
            >
              {CAREGIVER_AVAILABILITY.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </Field>
          <Field label="Caregiver Name" required={hasCaregiver} error={err("caregiverName")}>
            <Input
              {...mark("caregiverName")}
              value={form.caregiverName}
              disabled={!hasCaregiver}
              onChange={(e) => update("caregiverName", e.target.value)}
              placeholder={hasCaregiver ? "Full name" : "Not applicable"}
            />
          </Field>
          <Field label="Relationship">
            <Input
              value={form.caregiverRelationship}
              disabled={!hasCaregiver}
              onChange={(e) => update("caregiverRelationship", e.target.value)}
              placeholder={hasCaregiver ? "e.g., Spouse, Parent, Sibling" : "Not applicable"}
            />
          </Field>
          <Field
            label="Caregiver Contact Number"
            error={err("caregiverContact")}
            hint={hasCaregiver ? "Philippine mobile, e.g. 09171234567" : undefined}
          >
            <Input
              {...mark("caregiverContact")}
              inputMode="numeric"
              maxLength={11}
              value={form.caregiverContact}
              disabled={!hasCaregiver}
              onChange={(e) => update("caregiverContact", e.target.value.replace(/\D/g, ""))}
              placeholder={hasCaregiver ? "09XXXXXXXXX" : "Not applicable"}
            />
          </Field>
        </FormSection>

        {/* Initial screening — new records only. An existing PWD is re-assessed
            through Welfare Assessment, which preserves assessment history. */}
        {!isEdit && (
          <div className="bg-white rounded-xl border border-gray-200 p-6">
            <h3 className="text-sm font-semibold text-gray-700 uppercase tracking-wide pb-2 border-b border-gray-100">
              Initial Risk Screening
            </h3>
            <p className="text-xs text-gray-400 mt-2 mb-4">
              These six answers are the only inputs the Random Forest takes. Ticking them here runs
              the rule-based engine and the model immediately, so the new record arrives with a real
              risk level instead of defaulting to Low.
            </p>

            <label className="flex items-center gap-2 text-sm text-gray-700 mb-4">
              <input
                type="checkbox"
                checked={screenNow}
                onChange={(e) => setScreenNow(e.target.checked)}
              />
              Run the initial screening now
            </label>

            {screenNow ? (
              <>
                <div className="space-y-2">
                  {INDICATORS.map((i) => (
                    <label
                      key={i.key}
                      className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={indicators[i.key]}
                        onChange={(e) =>
                          setIndicators((prev) => ({ ...prev, [i.key]: e.target.checked }))
                        }
                      />
                      <span>{i.label}</span>
                      <span className="text-xs text-gray-400">(+{i.weight})</span>
                    </label>
                  ))}
                </div>
                <div className="mt-4 rounded-lg px-4 py-3 text-sm flex items-center justify-between bg-gray-50 border border-gray-200">
                  <span className="text-gray-600">
                    Rule-based preview — the server recomputes this authoritatively
                  </span>
                  <span className="font-semibold text-gray-900">
                    {screenScore}/14 · {screenLevel}
                  </span>
                </div>
              </>
            ) : (
              <p className="text-sm text-gray-500 flex items-center gap-2">
                <ShieldAlert size={15} className="text-amber-500 flex-shrink-0" />
                This PWD will be saved as <strong>not yet assessed</strong>. No risk level is shown
                until a welfare assessment is recorded.
              </p>
            )}
          </div>
        )}

        <div className="flex gap-3 justify-end">
          <button
            type="button"
            onClick={() => navigate("/pwd-profiles")}
            className="px-5 py-2 border border-gray-200 text-gray-700 text-sm rounded-lg hover:bg-gray-50 transition-colors"
          >
            Cancel
          </button>
          <Button
            type="submit"
            disabled={submitting}
            className="flex items-center gap-2"
            style={{ backgroundColor: "#2142A6" }}
          >
            <Save size={15} /> {isEdit ? "Save Changes" : "Register PWD"}
          </Button>
        </div>
      </form>

      {/* Confirmation step — a profile write should not happen by accident, and
          the summary is the last chance to catch a typo. */}
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {isEdit ? "Save changes to this profile?" : "Register this PWD?"}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-1 text-sm">
                <div className="text-gray-900">
                  <strong>{form.fullName}</strong> · {form.pwdIdNumber}
                </div>
                <div className="text-gray-500">
                  {[form.disabilityType, ...additional].join(", ")} · {form.purok}
                </div>
                <div className="text-gray-500">
                  Contact:{" "}
                  {/* N/A is a stored sentinel, not a contact detail — never
                      present it to the reviewer as one. */}
                  {[form.contactNumber, form.householdContactNumber, form.householdEmail]
                    .map((v) => v.trim())
                    .filter((v) => v && v !== NA)
                    .join(" · ") || "None recorded"}
                </div>
                <div className="text-gray-500">
                  Caregiver:{" "}
                  {hasCaregiver ? form.caregiverName + " (" + form.caregiverAvailability + ")" : "None"}
                </div>
                {!isEdit && (
                  <div className="pt-2 text-gray-700">
                    {screenNow
                      ? "Initial screening will run now — preview " +
                        screenScore +
                        "/14 (" +
                        screenLevel +
                        ")."
                      : "No initial screening — this PWD will be marked not yet assessed."}
                  </div>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back and edit</AlertDialogCancel>
            <AlertDialogAction onClick={save} style={{ backgroundColor: "#2142A6" }}>
              {isEdit ? "Save Changes" : "Register PWD"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
