// The Administrator's review queue — referrals a BHW has submitted for
// approval. This is the Administrator's landing page: approving or returning
// submitted work is the role's primary job.
//
// The Administrator cannot author a referral here, which is why there is no
// "Create Referral" action anywhere on this page.

import { useState } from "react";
import { CheckCircle, CornerUpLeft, Inbox } from "lucide-react";
import type { Referral } from "../data/mockData";
import { useApi, statusMessage } from "../lib/useApi";
import { api } from "../lib/api";
import { notify, errorMessage } from "../lib/notify";
import { RiskBadge } from "../components/StatusBadge";
import { Button } from "../components/ui/button";

export function PendingApprovalPage() {
  // Polled: this queue fills up because a BHW submitted something, which no
  // action of the Administrator's own would otherwise reveal.
  const { data, loading, error, refetch } = useApi<Referral[]>(
    "/referrals?workflowStatus=Submitted",
    [],
    { refreshMs: 30_000 }
  );
  const pending = data ?? [];

  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  /** Id of the referral whose return-remarks box is open. */
  const [returningId, setReturningId] = useState<string | null>(null);
  const [remarks, setRemarks] = useState("");

  async function act(id: string, action: "approve" | "return", body?: { remarks: string }) {
    setActionError(null);
    setBusyId(id);
    const subject = pending.find((r) => r.id === id)?.pwdName ?? "";
    try {
      await api.post(`/referrals/${id}/workflow`, { action, ...body });
      setReturningId(null);
      setRemarks("");
      refetch();
      if (action === "approve") {
        notify.success("Referral approved", `${subject} — now ready to be marked as referred.`);
      } else {
        notify.success("Referral returned", `${subject} — the BHW can now revise and resubmit.`);
      }
    } catch (err) {
      const message = errorMessage(err, "Could not update the referral.");
      setActionError(message);
      notify.error("Action refused", message);
    } finally {
      setBusyId(null);
    }
  }

  const message = statusMessage(loading, error);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Pending Approval</h1>
        <p className="text-sm text-gray-500 mt-1">
          Referrals submitted by Barangay Health Workers, awaiting your review
        </p>
      </div>

      {actionError && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3 rounded-lg">
          {actionError}
        </div>
      )}

      {message && (
        <div className="bg-white rounded-xl border border-gray-200 p-6 text-sm text-gray-500">
          {message}
        </div>
      )}

      {!message && pending.length === 0 && (
        <div className="bg-white rounded-xl border border-gray-200 p-10 flex flex-col items-center text-center">
          <Inbox size={28} className="text-gray-300 mb-3" />
          <div className="text-sm font-medium text-gray-700">Nothing awaiting approval</div>
          <div className="text-sm text-gray-400 mt-1">
            Submitted referrals from BHWs will appear here for review.
          </div>
        </div>
      )}

      {!message &&
        pending.map((r) => (
          <div key={r.id} className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="font-semibold text-gray-900">{r.pwdName}</div>
                <div className="text-xs text-gray-500 mt-0.5">
                  Submitted by {r.createdByName || "—"}
                  {r.submittedAt ? ` · ${new Date(r.submittedAt).toLocaleString()}` : ""}
                </div>
              </div>
              <RiskBadge level={r.priorityLevel} />
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
              <Detail label="Identified need" value={r.identifiedNeed} />
              <Detail label="Reason" value={r.referralReason} />
              <Detail label="Referred to" value={r.referredOffice} />
              <Detail label="Referral date" value={r.referralDate} />
              {r.remarks && <Detail label="BHW remarks" value={r.remarks} full />}
            </dl>

            {returningId === r.id ? (
              <div className="border-t border-gray-100 pt-4 space-y-3">
                <label className="block text-sm font-medium text-gray-700">
                  Reason for returning <span className="text-red-600">*</span>
                </label>
                <textarea
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  rows={3}
                  autoFocus
                  placeholder="Tell the BHW what needs to be corrected before resubmitting."
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm"
                />
                <div className="flex gap-2">
                  <Button
                    onClick={() => act(r.id, "return", { remarks })}
                    /* Remarks are mandatory — the server rejects a blank return,
                       and a BHW cannot act on a bare rejection. */
                    disabled={!remarks.trim() || busyId === r.id}
                    className="bg-rose-600 hover:bg-rose-700 text-white"
                  >
                    Confirm Return
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setReturningId(null);
                      setRemarks("");
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <div className="border-t border-gray-100 pt-4 flex gap-2">
                <Button
                  onClick={() => act(r.id, "approve")}
                  disabled={busyId === r.id}
                  className="bg-teal-600 hover:bg-teal-700 text-white"
                >
                  <CheckCircle size={15} className="mr-1.5" />
                  Approve
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setReturningId(r.id)}
                  disabled={busyId === r.id}
                >
                  <CornerUpLeft size={15} className="mr-1.5" />
                  Return with Remarks
                </Button>
              </div>
            )}
          </div>
        ))}
    </div>
  );
}

function Detail({ label, value, full }: { label: string; value: string; full?: boolean }) {
  return (
    <div className={full ? "sm:col-span-2" : ""}>
      <dt className="text-xs text-gray-500">{label}</dt>
      <dd className="text-gray-900">{value || "—"}</dd>
    </div>
  );
}
