// Referrals, shown differently to each role:
//
//   BHW           — "My Referrals". Own work only (scoped server-side). Can
//                   submit a draft, read the remarks on a returned referral and
//                   resubmit it. No tracking or outcome controls at all.
//   Administrator — every referral. Can mark an approved one as referred, then
//                   track its downstream status and outcome (FR-13 to FR-16).
//
// Controls a role cannot use are absent from the markup, not disabled, so the
// page never offers an action the server would refuse.

import { useState } from "react";
import { useNavigate } from "react-router";
import { Plus, Edit, FileText, Printer, CheckCircle, Send, CornerUpLeft } from "lucide-react";
import { type Referral, type ReferralStatus } from "../data/mockData";
import { useApi } from "../lib/useApi";
import { api } from "../lib/api";
import { notify, errorMessage } from "../lib/notify";
import { useAuth } from "../context/AuthContext";
import { ReferralBadge, RiskBadge, WorkflowBadge } from "../components/StatusBadge";
import { FollowUpBadge } from "../components/RiskPanels";
import { PrintableReferral } from "../components/PrintableReferral";

export function ReferralTrackingPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isBhw = user?.role === "bhw";
  const isAdmin = user?.role === "administrator";

  // Polled: a referral's approval state changes because the OTHER role acted
  // on it, so the page must refresh without the viewer doing anything.
  const { data, loading, error, refetch } = useApi<Referral[]>("/referrals", [], {
    refreshMs: 30_000,
  });
  const referrals = data ?? [];
  const [actionError, setActionError] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState("");
  const [filterWorkflow, setFilterWorkflow] = useState("");
  const [editId, setEditId] = useState<string | null>(null);
  const [newStatus, setNewStatus] = useState<ReferralStatus>("Pending");
  const [outcomeId, setOutcomeId] = useState<string | null>(null);
  const [outcomeText, setOutcomeText] = useState("");
  /** The referral currently staged for printing, if any. */
  const [printing, setPrinting] = useState<Referral | null>(null);

  /**
   * Printing needs the slip in the DOM before the print dialog opens, so the
   * referral is put into state first and the dialog is triggered on the next
   * frame. `afterprint` clears it again so the hidden slip does not linger.
   */
  function printReferral(r: Referral) {
    setPrinting(r);
    requestAnimationFrame(() => {
      window.print();
      setPrinting(null);
    });
  }

  const filtered = referrals.filter((r) => {
    if (filterWorkflow && r.workflowStatus !== filterWorkflow) return false;
    // The tracking status is only meaningful once a referral has actually been
    // referred — every earlier state still carries the default "Pending", so
    // matching on it alone would list drafts under "Pending".
    if (filterStatus && (r.workflowStatus !== "Referred" || r.status !== filterStatus)) {
      return false;
    }
    return true;
  });

  async function updateStatus(id: string, status: ReferralStatus) {
    setActionError(null);
    try {
      await api.patch(`/referrals/${id}/status`, { status });
      refetch();
      notify.success("Tracking status updated", `Now ${status}.`);
    } catch (err) {
      const message = errorMessage(err, "Could not update the referral.");
      setActionError(message);
      notify.error("Action refused", message);
    } finally {
      setEditId(null);
    }
  }

  async function saveOutcome(id: string) {
    setActionError(null);
    try {
      const current = referrals.find((r) => r.id === id);
      await api.patch(`/referrals/${id}/status`, {
        status: current?.status ?? "Pending",
        outcome: outcomeText,
      });
      refetch();
      notify.success("Outcome recorded");
    } catch (err) {
      const message = errorMessage(err, "Could not save the outcome.");
      setActionError(message);
      notify.error("Could not save the outcome", message);
    } finally {
      setOutcomeId(null);
      setOutcomeText("");
    }
  }

  /** Workflow moves. The server re-checks role and current state on every call. */
  async function workflow(id: string, action: "submit" | "refer") {
    setActionError(null);
    try {
      await api.post(`/referrals/${id}/workflow`, { action });
      refetch();
      notify.success(
        action === "submit" ? "Submitted for approval" : "Marked as referred",
        action === "submit"
          ? "The Administrator will review it next."
          : "Downstream tracking is now available for this referral."
      );
    } catch (err) {
      const message = errorMessage(err, "Could not update the referral.");
      setActionError(message);
      notify.error("Action refused", message);
    }
  }

  const pendingCount = referrals.filter((r) => r.status === "Pending").length;
  const inProgressCount = referrals.filter((r) => r.status === "In Progress").length;
  const completedCount = referrals.filter((r) => r.status === "Completed").length;
  const escalatedCount = referrals.filter((r) => r.status === "Escalated").length;

  // The BHW's figures are about getting work through approval, not about
  // downstream tracking, which they have no part in.
  const draftCount = referrals.filter((r) => r.workflowStatus === "Draft").length;
  const submittedCount = referrals.filter((r) => r.workflowStatus === "Submitted").length;
  const returnedCount = referrals.filter((r) => r.workflowStatus === "Returned").length;
  const approvedCount = referrals.filter(
    (r) => r.workflowStatus === "Approved" || r.workflowStatus === "Referred"
  ).length;

  const summary = isBhw
    ? [
        { label: "Draft", count: draftCount, color: "#4b5563", bg: "#f9fafb", border: "#e5e7eb" },
        { label: "Submitted", count: submittedCount, color: "#4338ca", bg: "#eef2ff", border: "#c7d2fe" },
        { label: "Returned", count: returnedCount, color: "#be123c", bg: "#fff1f2", border: "#fecdd3" },
        { label: "Approved", count: approvedCount, color: "#0f766e", bg: "#f0fdfa", border: "#99f6e4" },
      ]
    : [
        { label: "Pending", count: pendingCount, color: "#f59e0b", bg: "#fffbeb", border: "#fde68a" },
        { label: "In Progress", count: inProgressCount, color: "#2142A6", bg: "#EEF0FF", border: "#c7d2fe" },
        { label: "Completed", count: completedCount, color: "#16a34a", bg: "#f0fdf4", border: "#bbf7d0" },
        { label: "Escalated", count: escalatedCount, color: "#ea580c", bg: "#fff7ed", border: "#fed7aa" },
      ];

  const returned = referrals.filter((r) => r.workflowStatus === "Returned");

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            {isBhw ? "My Referrals" : "Referral Tracking"}
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            {isBhw
              ? "Referrals you have recorded, and their approval status"
              : "Monitor and manage all PWD referrals"}
          </p>
        </div>
        {/* Only the BHW authors referrals — the Administrator reviews them. */}
        {isBhw && (
          <button
            onClick={() => navigate("/referrals/new")}
            className="flex items-center gap-2 px-4 py-2 text-white text-sm rounded-lg transition-colors"
            style={{ backgroundColor: "#2142A6" }}
          >
            <Plus size={16} /> Create Referral
          </button>
        )}
      </div>

      {actionError && (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 rounded-lg text-sm">
          {actionError}
        </div>
      )}

      {/* Returned referrals, surfaced for the BHW with the Administrator's
          remarks in full — the whole point of a return is that they can act on
          the reason without hunting for it in a table cell. */}
      {isBhw && returned.length > 0 && (
        <div className="space-y-3">
          {returned.map((r) => (
            <div key={r.id} className="bg-rose-50 border border-rose-200 rounded-xl p-4">
              <div className="flex items-start gap-2">
                <CornerUpLeft size={16} className="text-rose-700 mt-0.5 flex-shrink-0" />
                <div className="flex-1">
                  <div className="text-sm font-semibold text-rose-900">
                    Returned — {r.pwdName}
                  </div>
                  <div className="text-sm text-rose-800 mt-1">
                    {r.reviewRemarks || "No remarks were recorded."}
                  </div>
                  <div className="text-xs text-rose-600 mt-1">
                    {r.reviewedByName}
                    {r.reviewedAt ? ` · ${new Date(r.reviewedAt).toLocaleString()}` : ""}
                  </div>
                  <div className="flex gap-2 mt-3">
                    <button
                      onClick={() => navigate(`/referrals/new?edit=${r.id}`)}
                      className="text-xs px-3 py-1.5 rounded border border-rose-300 text-rose-800 hover:bg-rose-100"
                    >
                      Edit Referral
                    </button>
                    <button
                      onClick={() => workflow(r.id, "submit")}
                      className="text-xs px-3 py-1.5 rounded text-white"
                      style={{ backgroundColor: "#2142A6" }}
                    >
                      Resubmit for Approval
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {summary.map((s) => (
          <div key={s.label} className="rounded-xl border p-4 text-center" style={{ backgroundColor: s.bg, borderColor: s.border }}>
            <div className="text-2xl font-bold" style={{ color: s.color }}>{s.count}</div>
            <div className="text-xs mt-1" style={{ color: s.color }}>{s.label}</div>
          </div>
        ))}
      </div>

      {/* Filters — downstream status only matters to the Administrator.
          Two dropdowns, not one: approval and tracking are separate axes, and a
          single list mixing "Approved" with "In Progress" would leave "All
          Statuses" meaning two different things at once. */}
      {isAdmin && (
        <div className="bg-white rounded-xl border border-gray-200 p-4 flex flex-wrap gap-3 items-center">
          <label className="text-sm text-gray-500">Approval</label>
          <select
            value={filterWorkflow}
            onChange={(e) => setFilterWorkflow(e.target.value)}
            className="border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700 bg-white"
          >
            <option value="">All Approval States</option>
            <option>Draft</option>
            <option>Submitted</option>
            <option>Approved</option>
            <option>Returned</option>
            <option>Referred</option>
          </select>

          <label className="text-sm text-gray-500 ml-2">Tracking</label>
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700 bg-white"
          >
            <option value="">All Statuses</option>
            <option>Pending</option>
            <option>In Progress</option>
            <option>Completed</option>
            <option>Received</option>
            <option>Escalated</option>
            <option>Cancelled</option>
          </select>

          {(filterWorkflow || filterStatus) && (
            <button
              onClick={() => {
                setFilterWorkflow("");
                setFilterStatus("");
              }}
              className="text-sm text-gray-500 hover:text-gray-700 underline"
            >
              Clear
            </button>
          )}
        </div>
      )}

      {/* Table. `no-print` keeps the on-screen UI out of the printed slip. */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden no-print">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200">
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Ref. ID</th>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">PWD Name</th>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Identified Need</th>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Receiver / Office</th>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Approval</th>
                {isAdmin && (
                  <th className="text-left px-4 py-3 font-semibold text-gray-600">Referral Status</th>
                )}
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Priority</th>
                {isAdmin && (
                  <>
                    <th className="text-left px-4 py-3 font-semibold text-gray-600">Follow-Up</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-600">Outcome</th>
                  </>
                )}
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => {
                // Downstream tracking only applies once the referral has
                // actually been referred; before that the server rejects it.
                const isReferred = r.workflowStatus === "Referred";
                const canSubmit = r.workflowStatus === "Draft" || r.workflowStatus === "Returned";
                return (
                  <tr key={r.id} className="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                    <td className="px-4 py-3 text-gray-400 font-mono text-xs">{r.id}</td>
                    <td className="px-4 py-3 font-medium text-gray-900 whitespace-nowrap">{r.pwdName}</td>
                    <td className="px-4 py-3 text-gray-600 max-w-[150px]">
                      <p className="line-clamp-1 text-xs">{r.identifiedNeed}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-600">
                      <div className="font-medium">{r.referredOffice}</div>
                      <div className="text-gray-400">{r.receiverName}</div>
                    </td>
                    <td className="px-4 py-3">
                      <WorkflowBadge status={r.workflowStatus} />
                      {isAdmin && r.createdByName && (
                        <div className="text-xs text-gray-400 mt-1">by {r.createdByName}</div>
                      )}
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-3">
                        {editId === r.id ? (
                          <div className="flex gap-1 items-center">
                            <select
                              value={newStatus}
                              onChange={(e) => setNewStatus(e.target.value as ReferralStatus)}
                              className="border border-gray-200 rounded px-2 py-1 text-xs"
                            >
                              {["Pending", "Received", "In Progress", "Completed", "Escalated", "Cancelled"].map((s) => (
                                <option key={s}>{s}</option>
                              ))}
                            </select>
                            <button
                              onClick={() => updateStatus(r.id, newStatus)}
                              className="text-xs px-2 py-1 text-white rounded"
                              style={{ backgroundColor: "#2142A6" }}
                            >
                              Save
                            </button>
                            <button onClick={() => setEditId(null)} className="text-xs px-1 text-gray-400">✕</button>
                          </div>
                        ) : isReferred ? (
                          <ReferralBadge status={r.status} />
                        ) : (
                          <span className="text-xs text-gray-300 italic">Not yet referred</span>
                        )}
                      </td>
                    )}
                    <td className="px-4 py-3"><RiskBadge level={r.priorityLevel} /></td>
                    {isAdmin && (
                      <>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="text-xs text-gray-500 mb-1">{r.followUpDate || "—"}</div>
                          <FollowUpBadge status={r.followUpStatus} />
                        </td>
                        <td className="px-4 py-3 max-w-[160px]">
                          {outcomeId === r.id ? (
                            <div className="flex gap-1 items-center">
                              <input
                                value={outcomeText}
                                onChange={(e) => setOutcomeText(e.target.value)}
                                placeholder="Enter outcome"
                                className="border border-gray-200 rounded px-2 py-1 text-xs w-32"
                              />
                              <button
                                onClick={() => saveOutcome(r.id)}
                                className="text-xs p-1 text-white rounded"
                                style={{ backgroundColor: "#2BB7A9" }}
                              >
                                <CheckCircle size={12} />
                              </button>
                              <button onClick={() => setOutcomeId(null)} className="text-xs px-1 text-gray-400">✕</button>
                            </div>
                          ) : (
                            <span className="text-xs text-gray-500 line-clamp-1">
                              {r.outcome || <span className="text-gray-300 italic">Not yet recorded</span>}
                            </span>
                          )}
                        </td>
                      </>
                    )}
                    <td className="px-4 py-3">
                      <div className="flex gap-1">
                        {/* BHW: submit own draft or returned referral. */}
                        {isBhw && canSubmit && (
                          <button
                            onClick={() => workflow(r.id, "submit")}
                            title="Submit for Approval"
                            className="p-1.5 hover:bg-blue-50 rounded transition-colors"
                            style={{ color: "#2142A6" }}
                          >
                            <Send size={15} />
                          </button>
                        )}
                        {isBhw && canSubmit && (
                          <button
                            onClick={() => navigate(`/referrals/new?edit=${r.id}`)}
                            title="Edit Referral"
                            className="p-1.5 text-gray-500 hover:bg-gray-50 rounded transition-colors"
                          >
                            <Edit size={15} />
                          </button>
                        )}

                        {/* Administrator: release an approved referral, then track it. */}
                        {isAdmin && r.workflowStatus === "Approved" && (
                          <button
                            onClick={() => workflow(r.id, "refer")}
                            title="Mark as Referred"
                            className="text-xs px-2 py-1 rounded text-white"
                            style={{ backgroundColor: "#7c3aed" }}
                          >
                            Mark Referred
                          </button>
                        )}
                        {isAdmin && isReferred && (
                          <>
                            <button
                              onClick={() => { setEditId(r.id); setNewStatus(r.status); }}
                              title="Update Status"
                              className="p-1.5 hover:bg-blue-50 rounded transition-colors"
                              style={{ color: "#2142A6" }}
                            >
                              <Edit size={15} />
                            </button>
                            <button
                              onClick={() => { setOutcomeId(r.id); setOutcomeText(r.outcome); }}
                              title="Add / Edit Outcome"
                              className="p-1.5 text-green-600 hover:bg-green-50 rounded transition-colors"
                            >
                              <FileText size={15} />
                            </button>
                          </>
                        )}
                        <button
                          onClick={() => printReferral(r)}
                          title="Print Referral"
                          className="p-1.5 text-gray-500 hover:bg-gray-50 rounded transition-colors"
                        >
                          <Printer size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={isAdmin ? 10 : 7} className="px-4 py-12 text-center text-gray-400">
                    {loading ? "Loading…" : error ? error : "No referrals found."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-3 bg-gray-50 border-t border-gray-200 text-xs text-gray-500">
          Showing {filtered.length} of {referrals.length} referrals
        </div>
      </div>

      {/* Hidden on screen; revealed by the print stylesheet. */}
      {printing && <PrintableReferral referral={printing} />}
    </div>
  );
}
