// User Management — Super Admin only.
//
// This is the only place Administrator and BHW accounts come into existence.
// The Super Admin account itself is created by the seed script and cannot be
// created, edited or deactivated here, so the access model always has a root.

import { useState } from "react";
import { Key, Power, Plus, UserCog } from "lucide-react";
import type { SystemUser } from "../data/mockData";
import { useApi, statusMessage } from "../lib/useApi";
import { api } from "../lib/api";
import { notify, errorMessage } from "../lib/notify";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Button } from "../components/ui/button";

/** The only roles a Super Admin may create — never another Super Admin. */
const CREATABLE_ROLES = [
  { value: "bhw", label: "BHW / Referral Encoder" },
  { value: "administrator", label: "Administrator / PWD Coordinator" },
] as const;

const selectCls = "border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700 bg-white w-full";

const BLANK_FORM = {
  fullName: "",
  username: "",
  password: "",
  role: "bhw" as "bhw" | "administrator",
  contactNumber: "",
};

export function UserManagementPage() {
  const { data, loading, error, refetch } = useApi<SystemUser[]>("/users");
  const users = data ?? [];

  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState(BLANK_FORM);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** Id of the account whose password-reset box is open. */
  const [resetId, setResetId] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function flash(message: string) {
    setNotice(message);
    setTimeout(() => setNotice(null), 3000);
  }

  async function run(work: () => Promise<void>, success: string) {
    setActionError(null);
    setBusy(true);
    try {
      await work();
      flash(success);
      notify.success(success);
      refetch();
    } catch (err) {
      const message = errorMessage(err, "The action could not be completed.");
      setActionError(message);
      notify.error("Action refused", message);
    } finally {
      setBusy(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    await run(async () => {
      await api.post("/users", form);
      setForm(BLANK_FORM);
      setShowCreate(false);
    }, "Account created.");
  }

  async function handleReset(e: React.FormEvent) {
    e.preventDefault();
    const id = resetId!;
    await run(async () => {
      await api.post(`/users/${id}/reset-password`, { newPassword });
      setResetId(null);
      setNewPassword("");
    }, "Password reset.");
  }

  const message = statusMessage(loading, error);

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">User Management</h1>
          <p className="text-sm text-gray-500 mt-1">
            Create and manage Administrator and BHW accounts
          </p>
        </div>
        <Button onClick={() => setShowCreate((s) => !s)} style={{ backgroundColor: "#2142A6" }}>
          <Plus size={15} className="mr-1.5" />
          New Account
        </Button>
      </div>

      {notice && (
        <div className="bg-green-50 border border-green-200 text-green-800 text-sm px-4 py-3 rounded-lg">
          {notice}
        </div>
      )}
      {actionError && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3 rounded-lg">
          {actionError}
        </div>
      )}

      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="bg-white rounded-xl border border-gray-200 p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <UserCog size={16} style={{ color: "#2142A6" }} />
            <h2 className="font-semibold text-gray-900">New Account</h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex flex-col gap-1">
              <Label className="text-gray-700 text-sm">Full Name</Label>
              <Input
                value={form.fullName}
                onChange={(e) => set("fullName", e.target.value)}
                required
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label className="text-gray-700 text-sm">Username</Label>
              <Input
                value={form.username}
                onChange={(e) => set("username", e.target.value.toLowerCase())}
                placeholder="lowercase, no spaces"
                autoComplete="off"
                required
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label className="text-gray-700 text-sm">Role</Label>
              <select
                value={form.role}
                onChange={(e) => set("role", e.target.value as typeof form.role)}
                className={selectCls}
              >
                {CREATABLE_ROLES.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <Label className="text-gray-700 text-sm">Contact Number</Label>
              <Input
                value={form.contactNumber}
                onChange={(e) => set("contactNumber", e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1 sm:col-span-2">
              <Label className="text-gray-700 text-sm">Temporary Password</Label>
              <Input
                type="password"
                value={form.password}
                onChange={(e) => set("password", e.target.value)}
                placeholder="At least 8 characters"
                autoComplete="new-password"
                required
              />
            </div>
          </div>

          <div className="flex gap-2">
            <Button type="submit" disabled={busy} style={{ backgroundColor: "#2142A6" }}>
              Create Account
            </Button>
            <Button type="button" variant="outline" onClick={() => setShowCreate(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        {message ? (
          <div className="p-6 text-sm text-gray-500">{message}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left text-gray-600">
                <tr>
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="px-4 py-3 font-medium">Username</th>
                  <th className="px-4 py-3 font-medium">Role</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Last Login</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  // The Super Admin row is informational: the account that runs
                  // this page cannot be altered from inside it.
                  const isRoot = u.role === "super_admin";
                  return (
                    <tr key={u.id} className="border-t border-gray-100">
                      <td className="px-4 py-3 text-gray-900">{u.fullName}</td>
                      <td className="px-4 py-3 text-gray-600">{u.username}</td>
                      <td className="px-4 py-3 text-gray-600">{u.roleTitle}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium border ${
                            u.status === "Active"
                              ? "bg-green-100 text-green-800 border-green-200"
                              : "bg-gray-100 text-gray-600 border-gray-200"
                          }`}
                        >
                          {u.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-gray-500">
                        {u.lastLogin ? new Date(u.lastLogin).toLocaleString() : "Never"}
                      </td>
                      <td className="px-4 py-3">
                        {/* Actions are omitted entirely for the root account
                            rather than shown disabled. */}
                        {isRoot ? (
                          <div className="text-right text-xs text-gray-400">Root account</div>
                        ) : (
                          <div className="flex gap-2 justify-end">
                            <button
                              onClick={() => {
                                setResetId(u.id);
                                setNewPassword("");
                              }}
                              className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded border border-gray-200 text-gray-700 hover:bg-gray-50"
                            >
                              <Key size={13} />
                              Reset
                            </button>
                            <button
                              onClick={() =>
                                run(
                                  () =>
                                    api.post(
                                      `/users/${u.id}/${
                                        u.status === "Active" ? "deactivate" : "activate"
                                      }`
                                    ),
                                  u.status === "Active" ? "Account deactivated." : "Account reactivated."
                                )
                              }
                              disabled={busy}
                              className={`inline-flex items-center gap-1 text-xs px-2 py-1 rounded border ${
                                u.status === "Active"
                                  ? "border-rose-200 text-rose-700 hover:bg-rose-50"
                                  : "border-green-200 text-green-700 hover:bg-green-50"
                              }`}
                            >
                              <Power size={13} />
                              {u.status === "Active" ? "Deactivate" : "Activate"}
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {users.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-sm text-gray-400">
                      No accounts yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {resetId && (
        <form onSubmit={handleReset} className="bg-white rounded-xl border border-gray-200 p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Key size={16} style={{ color: "#2142A6" }} />
            <h2 className="font-semibold text-gray-900">
              Reset password — {users.find((u) => u.id === resetId)?.fullName}
            </h2>
          </div>
          <div className="flex flex-col gap-1 max-w-sm">
            <Label className="text-gray-700 text-sm">New Password</Label>
            <Input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="At least 8 characters"
              autoComplete="new-password"
              required
            />
          </div>
          <div className="flex gap-2">
            <Button type="submit" disabled={busy} style={{ backgroundColor: "#2142A6" }}>
              Reset Password
            </Button>
            <Button type="button" variant="outline" onClick={() => setResetId(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
