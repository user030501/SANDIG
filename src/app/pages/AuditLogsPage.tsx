// Audit log — Super Admin only, read-only (FR-22).
//
// This is the oversight record for the Administrator and BHW roles, which is
// why neither of them can reach it and why there is no edit or delete action
// anywhere on this page.

import { useMemo, useState } from "react";
import type { AuditLog } from "../data/mockData";
import { useApi } from "../lib/useApi";

export function AuditLogsPage() {
  const { data, loading, error } = useApi<AuditLog[]>("/dashboard/audit-logs");
  const logs = data ?? [];

  const [userFilter, setUserFilter] = useState("");
  const [moduleFilter, setModuleFilter] = useState("");
  const [dateFilter, setDateFilter] = useState("");

  // Filter options are derived from the rows actually present, so they can
  // never drift out of step with the data the way a hardcoded list does.
  const users = useMemo(
    () => Array.from(new Set(logs.map((l) => l.user))).sort(),
    [logs]
  );
  const modules = useMemo(
    () => Array.from(new Set(logs.map((l) => l.module))).sort(),
    [logs]
  );

  const filtered = logs.filter(
    (l) =>
      (!userFilter || l.user === userFilter) &&
      (!moduleFilter || l.module === moduleFilter) &&
      (!dateFilter || l.dateTime.startsWith(dateFilter))
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Audit Logs</h1>
        <p className="text-sm text-gray-500 mt-1">
          System activity and action history across all accounts
        </p>
      </div>

      <div className="bg-white rounded-xl border border-gray-200 p-4 flex flex-wrap gap-3">
        <select
          value={userFilter}
          onChange={(e) => setUserFilter(e.target.value)}
          className="border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700 bg-white"
        >
          <option value="">All Users</option>
          {users.map((u) => (
            <option key={u}>{u}</option>
          ))}
        </select>
        <select
          value={moduleFilter}
          onChange={(e) => setModuleFilter(e.target.value)}
          className="border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700 bg-white"
        >
          <option value="">All Modules</option>
          {modules.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <input
          type="date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          className="border border-gray-200 rounded-lg px-3 py-2 text-sm"
        />
        {(userFilter || moduleFilter || dateFilter) && (
          <button
            onClick={() => {
              setUserFilter("");
              setModuleFilter("");
              setDateFilter("");
            }}
            className="text-sm text-gray-500 hover:text-gray-700 underline"
          >
            Clear
          </button>
        )}
      </div>

      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200">
                <th className="text-left px-4 py-3 font-semibold text-gray-600">User</th>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Action</th>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Module</th>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Date & Time</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((log, i) => (
                <tr key={log.id} className={`border-b border-gray-100 hover:bg-gray-50 ${i % 2 === 0 ? "" : "bg-gray-50/50"}`}>
                  <td className="px-4 py-3 font-medium text-gray-900">{log.user}</td>
                  <td className="px-4 py-3 text-gray-700">{log.action}</td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-blue-50 text-blue-700 border border-blue-100">
                      {log.module}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-500 text-xs font-mono">{log.dateTime}</td>
                </tr>
              ))}
              {!loading && filtered.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-sm text-gray-400">
                    No audit entries match these filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-3 bg-gray-50 border-t border-gray-200 text-xs text-gray-500">
          {loading
            ? "Loading…"
            : error
            ? error
            : `Showing ${filtered.length} of ${logs.length} recent entries`}
        </div>
      </div>
    </div>
  );
}
