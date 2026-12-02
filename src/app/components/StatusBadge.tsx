import type { RiskLevel, ReferralStatus, ReferralWorkflowStatus } from "../data/mockData";

const RISK_CLASSES: Record<RiskLevel, string> = {
  "Low Risk": "bg-green-100 text-green-800 border-green-200",
  "Moderate Risk": "bg-amber-100 text-amber-800 border-amber-200",
  "High Risk": "bg-red-100 text-red-800 border-red-200",
};

const REFERRAL_CLASSES: Record<ReferralStatus, string> = {
  Pending: "bg-amber-100 text-amber-800 border-amber-200",
  Received: "bg-sky-100 text-sky-800 border-sky-200",
  "In Progress": "bg-blue-100 text-blue-800 border-blue-200",
  Completed: "bg-green-100 text-green-800 border-green-200",
  Escalated: "bg-orange-100 text-orange-800 border-orange-200",
  Cancelled: "bg-gray-100 text-gray-600 border-gray-200",
};

// Approval workflow. Deliberately a different palette from REFERRAL_CLASSES so
// the two status axes are not mistaken for each other at a glance.
const WORKFLOW_CLASSES: Record<ReferralWorkflowStatus, string> = {
  Draft: "bg-gray-100 text-gray-700 border-gray-200",
  Submitted: "bg-indigo-100 text-indigo-800 border-indigo-200",
  Approved: "bg-teal-100 text-teal-800 border-teal-200",
  Returned: "bg-rose-100 text-rose-800 border-rose-200",
  Referred: "bg-violet-100 text-violet-800 border-violet-200",
};

export function WorkflowBadge({ status }: { status: ReferralWorkflowStatus }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${WORKFLOW_CLASSES[status]}`}>
      {status}
    </span>
  );
}

export function RiskBadge({ level }: { level: RiskLevel }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${RISK_CLASSES[level]}`}>
      {level}
    </span>
  );
}

export function ReferralBadge({ status }: { status: ReferralStatus }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${REFERRAL_CLASSES[status]}`}>
      {status}
    </span>
  );
}

export function PwdIdBadge({ status }: { status: string }) {
  const cls =
    status === "Active"
      ? "bg-green-100 text-green-800 border-green-200"
      : status === "Expired"
      ? "bg-red-100 text-red-800 border-red-200"
      : "bg-amber-100 text-amber-800 border-amber-200";
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${cls}`}>
      {status}
    </span>
  );
}
