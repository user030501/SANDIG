// Create or revise a referral — BHW only.
//
// Doubles as the edit form for a returned referral (`?edit=<id>`): the fields
// are the same, and a return exists precisely so the BHW can correct them and
// resubmit. A referral is saved as a Draft; submitting for approval is a
// separate, explicit step so a half-finished record never reaches the
// Administrator's queue.

import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { ArrowLeft, Save, Search, Send } from "lucide-react";
import { REFERRED_OFFICES, REFERRAL_REASONS, type PwdProfile, type Referral } from "../data/mockData";
import { useApi } from "../lib/useApi";
import { api } from "../lib/api";
import { notify, errorMessage } from "../lib/notify";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Button } from "../components/ui/button";

function Field({ label, children, full }: { label: string; children: React.ReactNode; full?: boolean }) {
  return (
    <div className={`flex flex-col gap-1 ${full ? "sm:col-span-2" : ""}`}>
      <Label className="text-gray-700 text-sm">{label}</Label>
      {children}
    </div>
  );
}

const selectCls = "border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700 bg-white w-full";

export function CreateReferralPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [saved, setSaved] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({
    // Coming from a specific PWD's row (At-Risk Cases, Case Detail, Profile)
    // should land here with that PWD already selected, not an empty dropdown.
    pwdId: searchParams.get("pwdId") ?? "",
    identifiedNeed: "",
    referralReason: REFERRAL_REASONS[0],
    referredOffice: REFERRED_OFFICES[0],
    receiverName: "",
    referralDate: new Date().toISOString().split("T")[0],
    followUpDate: "",
    priorityLevel: "Moderate Risk",
    outcome: "",
    remarks: "",
  });

  function update(field: string, value: string) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  // Revising an existing draft or returned referral. The id comes from the
  // query string so the BHW's returned-referral banner can link straight here.
  const editId = searchParams.get("edit");
  /** Pre-selected PWD, when arriving from that person's profile page. */
  const presetPwdId = searchParams.get("pwdId");

  useEffect(() => {
    if (presetPwdId && !editId) setForm((f) => ({ ...f, pwdId: presetPwdId }));
  }, [presetPwdId, editId]);

  /** Free-text filter over the PWD list — by name or PWD ID number. */
  const [pwdSearch, setPwdSearch] = useState("");

  useEffect(() => {
    if (!editId) return;
    api
      .get<Referral>(`/referrals/${editId}`)
      .then((r) => {
        setForm({
          pwdId: r.pwdId,
          identifiedNeed: r.identifiedNeed,
          referralReason: r.referralReason,
          referredOffice: r.referredOffice,
          receiverName: r.receiverName,
          referralDate: r.referralDate,
          followUpDate: r.followUpDate ?? "",
          priorityLevel: r.priorityLevel,
          outcome: r.outcome,
          remarks: r.remarks,
        });
      })
      .catch((err: unknown) => {
        setSubmitError(err instanceof Error ? err.message : "Could not load the referral.");
      });
  }, [editId]);

  /**
   * `submitForApproval` saves first, then moves the referral Draft → Submitted.
   * Two calls rather than one: the workflow transition is a separate, audited
   * event, and keeping it separate means the save is not lost if the
   * transition is refused.
   */
  async function save(submitForApproval: boolean) {
    setSubmitError(null);
    setSubmitting(true);
    try {
      const id = editId
        ? ((await api.patch<Referral>(`/referrals/${editId}`, form)).id)
        : ((await api.post<Referral>("/referrals", form)).id);

      if (submitForApproval) {
        await api.post(`/referrals/${id}/workflow`, { action: "submit" });
      }
      setSaved(true);
      notify.success(
        submitForApproval ? "Submitted for approval" : "Saved as draft",
        submitForApproval
          ? "The Administrator will review it next."
          : "You can keep editing it until you submit."
      );
      setTimeout(() => navigate("/referrals"), 900);
    } catch (err) {
      // The server refuses when the PWD's latest assessment is unconfirmed
      // (FR-10/FR-11), so surface that rather than silently succeeding.
      const message = errorMessage(err, "Could not save the referral.");
      setSubmitError(message);
      notify.error("Could not save the referral", message);
    } finally {
      setSubmitting(false);
    }
  }

  const { data: profileData } = useApi<PwdProfile[]>("/pwd-profiles");
  const profiles = profileData ?? [];
  const selectedPwd = profiles.find((p) => p.id === form.pwdId);

  // A selected PWD always stays in the list, so narrowing the search can never
  // silently clear the choice the user already made.
  const needle = pwdSearch.trim().toLowerCase();
  const matchingProfiles = needle
    ? profiles.filter(
        (p) =>
          p.id === form.pwdId ||
          p.fullName.toLowerCase().includes(needle) ||
          p.pwdIdNumber.toLowerCase().includes(needle)
      )
    : profiles;

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate("/referrals")}
          className="p-2 text-gray-500 hover:bg-gray-100 rounded-lg transition-colors"
        >
          <ArrowLeft size={18} />
        </button>
        <h1 className="text-2xl font-bold text-gray-900">
          {editId ? "Revise Referral" : "Create Referral"}
        </h1>
      </div>

      {saved && (
        <div className="bg-green-50 border border-green-200 text-green-700 px-4 py-3 rounded-lg text-sm">
          Referral saved. Redirecting…
        </div>
      )}

      {submitError && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">
          {submitError}
        </div>
      )}

      {/* Default form action is the safe one: save without submitting. */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save(false);
        }}
      >
        <div className="bg-white rounded-xl border border-gray-200 p-6">
          <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-5 pb-2 border-b border-gray-100">
            Referral Details
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">

            <Field label="PWD Name" full>
              {/* Search then select. The register grows well past what is
                  comfortable to scroll, and the coordinator often knows the PWD
                  ID rather than the spelling of the name. */}
              {!editId && (
                <div className="relative mb-2">
                  <Search
                    size={14}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
                  />
                  <Input
                    value={pwdSearch}
                    onChange={(e) => setPwdSearch(e.target.value)}
                    placeholder="Search by name or PWD ID number"
                    className="pl-9"
                  />
                </div>
              )}
              <select
                value={form.pwdId}
                onChange={(e) => update("pwdId", e.target.value)}
                className={selectCls}
                /* The subject of an existing referral is fixed — changing it
                   would silently turn a revision into a different referral. */
                disabled={Boolean(editId)}
                required
              >
                <option value="">— Select a PWD —</option>
                {matchingProfiles.map((p) => (
                  <option key={p.id} value={p.id}>{p.fullName} — {p.pwdIdNumber}</option>
                ))}
              </select>
              {pwdSearch && (
                <span className="text-xs text-gray-400">
                  {matchingProfiles.length} of {profiles.length} shown
                </span>
              )}
            </Field>

            {selectedPwd && (
              <div
                className="sm:col-span-2 rounded-lg px-4 py-3 text-sm"
                style={{ backgroundColor: "#EEF0FF", color: "#2142A6" }}
              >
                <span className="font-medium">Disability:</span> {selectedPwd.disabilityTypes.join(", ")}
                &nbsp;·&nbsp;
                <span className="font-medium">Risk:</span> {selectedPwd.riskStatus}
                &nbsp;·&nbsp;
                <span className="font-medium">Purok:</span> {selectedPwd.purok}
              </div>
            )}

            <Field label="Priority Level">
              <select value={form.priorityLevel} onChange={(e) => update("priorityLevel", e.target.value)} className={selectCls}>
                <option>Low Risk</option>
                <option>Moderate Risk</option>
                <option>High Risk</option>
              </select>
            </Field>

            <Field label="Identified Need" full>
              <Input
                value={form.identifiedNeed}
                onChange={(e) => update("identifiedNeed", e.target.value)}
                placeholder="e.g., Wheelchair repair, Medical assistance"
                required
              />
            </Field>

            <Field label="Referral Reason">
              <select value={form.referralReason} onChange={(e) => update("referralReason", e.target.value)} className={selectCls}>
                {REFERRAL_REASONS.map((r) => <option key={r}>{r}</option>)}
              </select>
            </Field>

            <Field label="Referred Office">
              <select value={form.referredOffice} onChange={(e) => update("referredOffice", e.target.value)} className={selectCls}>
                {REFERRED_OFFICES.map((o) => <option key={o}>{o}</option>)}
              </select>
            </Field>

            <Field label="Receiver / Contact Person">
              <Input
                value={form.receiverName}
                onChange={(e) => update("receiverName", e.target.value)}
                placeholder="e.g., BHC Nurse-in-Charge, Dr. Santos"
              />
            </Field>

            <Field label="Referral Date">
              <Input type="date" value={form.referralDate} onChange={(e) => update("referralDate", e.target.value)} required />
            </Field>

            <Field label="Follow-Up Date">
              <Input type="date" value={form.followUpDate} onChange={(e) => update("followUpDate", e.target.value)} />
            </Field>

            <Field label="Expected Outcome" full>
              <Input
                value={form.outcome}
                onChange={(e) => update("outcome", e.target.value)}
                placeholder="e.g., PWD to receive therapy at BHC within 2 weeks"
              />
            </Field>

            <Field label="Remarks" full>
              <textarea
                value={form.remarks}
                onChange={(e) => update("remarks", e.target.value)}
                placeholder="Additional notes or special instructions"
                rows={2}
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700 bg-white w-full resize-none"
              />
            </Field>
          </div>
        </div>

        <div className="flex gap-3 justify-end mt-5">
          <button
            type="button"
            onClick={() => navigate("/referrals")}
            className="px-5 py-2 border border-gray-200 text-gray-700 text-sm rounded-lg hover:bg-gray-50 transition-colors"
          >
            Cancel
          </button>
          <Button
            type="submit"
            disabled={submitting}
            variant="outline"
            className="flex items-center gap-2"
          >
            <Save size={15} /> Save as Draft
          </Button>
          <Button
            type="button"
            onClick={() => void save(true)}
            disabled={submitting}
            className="flex items-center gap-2"
            style={{ backgroundColor: "#2142A6" }}
          >
            <Send size={15} /> Submit for Approval
          </Button>
        </div>
      </form>
    </div>
  );
}
