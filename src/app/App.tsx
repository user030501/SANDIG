import { BrowserRouter, Routes, Route, Navigate, Outlet } from "react-router";
import { AuthProvider, useAuth, ROLE_HOME, type UserRole } from "./context/AuthContext";
import { ToastProvider } from "./components/ui/toast";
import { AppLayout } from "./components/AppLayout";
import { Toaster } from "sonner";
import { LoginPage } from "./pages/LoginPage";
import { DashboardPage } from "./pages/DashboardPage";
import { UserManagementPage } from "./pages/UserManagementPage";
import { PwdProfilesPage } from "./pages/PwdProfilesPage";
import { PwdProfileViewPage } from "./pages/PwdProfileViewPage";
import { PwdProfileFormPage } from "./pages/PwdProfileFormPage";
import { WelfareDashboardPage } from "./pages/WelfareDashboardPage";
import { WelfareAssessmentPage } from "./pages/WelfareAssessmentPage";
import { AtRiskCasesPage } from "./pages/AtRiskCasesPage";
import { CaseDetailPage } from "./pages/CaseDetailPage";
import { ReferralTrackingPage } from "./pages/ReferralTrackingPage";
import { CreateReferralPage } from "./pages/CreateReferralPage";
import { PendingApprovalPage } from "./pages/PendingApprovalPage";
import { ReportsPage } from "./pages/ReportsPage";
import { AuditLogsPage } from "./pages/AuditLogsPage";
import { CaseNotesPage } from "./pages/CaseNotesPage";
import { SettingsPage } from "./pages/SettingsPage";

/** Shown while the session cookie is being verified against the server. */
function SessionLoading() {
  return (
    <div className="min-h-screen flex items-center justify-center text-sm text-gray-400">
      Loading…
    </div>
  );
}

function RootRedirect() {
  const { user, loading } = useAuth();
  if (loading) return <SessionLoading />;
  return user ? <Navigate to={ROLE_HOME[user.role]} replace /> : <LoginPage />;
}

/** Blocks the authenticated area until a real session exists. */
function RequireAuth() {
  const { user, loading } = useAuth();
  if (loading) return <SessionLoading />;
  if (!user) return <Navigate to="/" replace />;
  return <AppLayout />;
}

/**
 * Route-level role gate. The sidebar already hides what a role cannot use, but
 * a hidden link is not a control — this stops a hand-typed URL, and the server
 * rejects the same request independently. Landing on the role's own home page
 * rather than an error screen keeps a mistyped URL from looking like a fault.
 */
function RequireRole({ roles }: { roles: UserRole[] }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/" replace />;
  if (!roles.includes(user.role)) return <Navigate to={ROLE_HOME[user.role]} replace />;
  return <Outlet />;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<RootRedirect />} />
      <Route element={<RequireAuth />}>
        {/* ── Super Admin: accounts and audit log only ── */}
        <Route element={<RequireRole roles={["super_admin"]} />}>
          <Route path="/account-settings" element={<UserManagementPage />} />
          <Route path="/audit-logs" element={<AuditLogsPage />} />
        </Route>

        {/* ── Administrator: review queue, PWD records, case management ── */}
        <Route element={<RequireRole roles={["administrator"]} />}>
          <Route path="/referrals/pending" element={<PendingApprovalPage />} />
          <Route path="/pwd-profiles/new" element={<PwdProfileFormPage />} />
          <Route path="/pwd-profiles/:id/edit" element={<PwdProfileFormPage />} />
          <Route path="/at-risk" element={<AtRiskCasesPage />} />
          <Route path="/at-risk/:caseId" element={<CaseDetailPage />} />
          <Route path="/case-notes" element={<CaseNotesPage />} />
          <Route path="/reports" element={<ReportsPage />} />
        </Route>

        {/* ── BHW: authors referrals ── */}
        <Route element={<RequireRole roles={["bhw"]} />}>
          <Route path="/referrals/new" element={<CreateReferralPage />} />
        </Route>

        {/* ── Shared between the two case-work roles ── */}
        <Route element={<RequireRole roles={["administrator", "bhw"]} />}>
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/pwd-profiles" element={<PwdProfilesPage />} />
          <Route path="/pwd-profiles/:id" element={<PwdProfileViewPage />} />
          {/* Welfare: /assessments = dashboard; /assessments/new or /assessments/new/:pwdId = form */}
          <Route path="/assessments" element={<WelfareDashboardPage />} />
          <Route path="/assessments/new" element={<WelfareAssessmentPage />} />
          <Route path="/assessments/new/:pwdId" element={<WelfareAssessmentPage />} />
          <Route path="/referrals" element={<ReferralTrackingPage />} />
        </Route>

        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<RootRedirect />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      {/* Two toast hosts for now: 6 pages report through lib/notify.ts
          (sonner), 3 of the newer pages use components/ui/toast. Worth
          consolidating onto one, but not mid-merge. */}
      <ToastProvider>
        <AuthProvider>
          <AppRoutes />
          <Toaster position="top-right" richColors closeButton />
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
