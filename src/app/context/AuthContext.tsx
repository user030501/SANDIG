import React, { createContext, useContext, useEffect, useState } from "react";
import { api, ApiError } from "../lib/api";

/**
 * SANDIG has three roles, superseding the single-Administrator design of
 * manuscript Section 1.5 / FR-23 (the panel judged a single-user system too
 * heavy a workload for one coordinator):
 *
 *   super_admin    — manages accounts, reads the audit log. No case work.
 *   administrator  — the Assigned PWD Coordinator. Reviews and approves or
 *                    returns referrals, manages PWD records.
 *   bhw            — Barangay Health Worker / Referral Encoder. Records
 *                    assessments, drafts and submits referrals.
 *
 * The Barangay Health Center and other referred offices remain external
 * entities that never log in, so they are still not modelled as roles.
 *
 * These literals match the UserRole enum in schema.prisma exactly.
 */
export type UserRole = "super_admin" | "administrator" | "bhw";

export const ROLE_LABELS: Record<UserRole, string> = {
  super_admin: "Super Admin",
  administrator: "Administrator",
  bhw: "BHW",
};

/** Where each role lands after signing in — every role has a different home. */
export const ROLE_HOME: Record<UserRole, string> = {
  super_admin: "/account-settings",
  administrator: "/referrals/pending",
  bhw: "/referrals",
};

export interface AuthUser {
  id: string;
  fullName: string;
  username: string;
  /** Machine value — branch on this, never on the display title. */
  role: UserRole;
  /** Human label from the server, e.g. "Administrator / Assigned PWD Coordinator". */
  roleTitle: string;
  status?: string;
  lastLogin?: string;
  contactNumber?: string;
  email?: string;
  hasSecurityQuestion?: boolean;
}

export interface UpdateProfileInput {
  fullName: string;
  username: string;
  contactNumber: string;
  email: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  /** True while the initial session probe is in flight. */
  loading: boolean;
  login: (username: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  /** Convenience for the many `user?.role === x` checks in the pages. */
  hasRole: (...roles: UserRole[]) => boolean;
  updateProfile: (input: UpdateProfileInput) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  login: async () => {
    throw new Error("AuthProvider is missing.");
  },
  logout: async () => {},
  hasRole: () => false,
  updateProfile: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  // Restore an existing session on mount — the JWT lives in an httpOnly cookie,
  // so the only way to know whether we are signed in is to ask the server.
  useEffect(() => {
    let cancelled = false;
    api
      .get<{ user: AuthUser }>("/auth/me")
      .then((res) => {
        if (!cancelled) setUser(res.user);
      })
      .catch((err: unknown) => {
        // Only a genuine 401 means "not signed in". Anything else — a rate
        // limit, a dropped connection — is not proof the session is gone, and
        // treating it as a logout stranded the user on the login screen with
        // no way back in until the same limit let the next request through.
        if (!cancelled && err instanceof ApiError && err.status === 401) {
          setUser(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Returns the user so the login page can redirect to the right landing page
  // without waiting for a state update to flush.
  async function login(username: string, password: string) {
    const res = await api.post<{ user: AuthUser }>("/auth/login", { username, password });
    setUser(res.user);
    return res.user;
  }

  async function logout() {
    try {
      await api.post("/auth/logout", {});
    } finally {
      setUser(null);
    }
  }

  function hasRole(...roles: UserRole[]) {
    return user ? roles.includes(user.role) : false;
  }

  async function updateProfile(input: UpdateProfileInput) {
    const res = await api.patch<{ user: AuthUser }>("/auth/me", input);
    setUser(res.user);
  }

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, hasRole, updateProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
