import { Link, useLocation, useNavigate } from "react-router";
import {
  LayoutDashboard,
  Users,
  UserCircle,
  ClipboardList,
  AlertTriangle,
  ArrowRightLeft,
  FileText,
  Settings,
  LogOut,
  ShieldCheck,
  StickyNote,
  ChevronLeft,
  ChevronRight,
  Inbox,
  FilePlus,
} from "lucide-react";
import { useAuth, type UserRole } from "../context/AuthContext";
import logoIcon from "@/imports/image-2.png";

interface NavItem {
  label: string;
  path: string;
  icon: React.ReactNode;
  /** Roles that may see this item. Items are hidden, not disabled. */
  roles: UserRole[];
}

// Navigation is filtered by role: an item a role cannot use is absent from the
// sidebar entirely rather than shown greyed out, so the UI never advertises an
// action that would be refused. The same rules are enforced again by the route
// guards in App.tsx and, independently, by the server.
//
// The `roles` list here must agree with the <RequireRole> groupings in App.tsx.

const ALL_CASE_WORK: UserRole[] = ["administrator", "bhw"];

const NAV_ITEMS: NavItem[] = [
  // ── Case work ──
  { label: "Dashboard", path: "/dashboard", icon: <LayoutDashboard size={18} />, roles: ALL_CASE_WORK },
  { label: "PWD Profiles", path: "/pwd-profiles", icon: <UserCircle size={18} />, roles: ALL_CASE_WORK },
  { label: "Welfare Assessment", path: "/assessments", icon: <ClipboardList size={18} />, roles: ALL_CASE_WORK },
  // The Administrator's review queue — the BHW has nothing to approve.
  { label: "Pending Approval", path: "/referrals/pending", icon: <Inbox size={18} />, roles: ["administrator"] },
  // The BHW's authoring action. The Administrator reviews but never creates.
  { label: "Create Referral", path: "/referrals/new", icon: <FilePlus size={18} />, roles: ["bhw"] },
  { label: "My Referrals", path: "/referrals", icon: <ArrowRightLeft size={18} />, roles: ["bhw"] },
  { label: "Referrals", path: "/referrals", icon: <ArrowRightLeft size={18} />, roles: ["administrator"] },
  { label: "At-Risk Cases", path: "/at-risk", icon: <AlertTriangle size={18} />, roles: ["administrator"] },
  { label: "Case Notes", path: "/case-notes", icon: <StickyNote size={18} />, roles: ["administrator"] },
  { label: "Reports", path: "/reports", icon: <FileText size={18} />, roles: ["administrator"] },

  // ── Super Admin only ──
  { label: "User Management", path: "/account-settings", icon: <Users size={18} />, roles: ["super_admin"] },
  { label: "Audit Logs", path: "/audit-logs", icon: <ShieldCheck size={18} />, roles: ["super_admin"] },

  // ── Everyone ──
  { label: "Settings", path: "/settings", icon: <Settings size={18} />, roles: ["super_admin", "administrator", "bhw"] },
];

// Brand palette constants
const BRAND = {
  primary: "#2142A6",
  indigo: "#5B48B0",
  activeItem: "rgba(255,255,255,0.15)",
  hoverItem: "rgba(255,255,255,0.08)",
  border: "rgba(255,255,255,0.12)",
  mutedText: "rgba(255,255,255,0.55)",
};

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
}

export function Sidebar({ collapsed, onToggle }: SidebarProps) {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const visibleItems = user ? NAV_ITEMS.filter((i) => i.roles.includes(user.role)) : [];

  // "/referrals" is now a parent of "/referrals/pending" and "/referrals/new",
  // so a plain startsWith would light up two items at once. The longest
  // matching path wins instead, which is the one actually being viewed.
  const activePath = visibleItems
    .filter(
      (i) => location.pathname === i.path || location.pathname.startsWith(i.path + "/")
    )
    .reduce((best, i) => (i.path.length > best.length ? i.path : best), "");

  function handleLogout() {
    void logout().finally(() => navigate("/"));
  }

  return (
    <aside
      style={{ backgroundColor: BRAND.primary }}
      className={`flex flex-col h-full text-white transition-all duration-300 flex-shrink-0 ${
        collapsed ? "w-16" : "w-60"
      }`}
    >
      {/* Header — logo + wordmark */}
      <div
        style={{ borderBottom: `1px solid ${BRAND.border}` }}
        className={`flex items-center gap-2.5 ${collapsed ? "px-3 py-3 justify-center" : "px-4 py-3"}`}
      >
        <img
          src={logoIcon}
          alt="SANDIG logo"
          className={`object-contain flex-shrink-0 ${collapsed ? "w-8 h-8" : "w-9 h-9"}`}
        />
        {!collapsed && (
          <div className="flex-1 min-w-0">
            <div className="font-bold text-lg tracking-widest leading-none text-white" style={{ fontFamily: "'Poppins', sans-serif" }}>
              SANDIG
            </div>
            <div className="text-xs mt-0.5 truncate" style={{ color: BRAND.mutedText }}>
              PWD Welfare System
            </div>
          </div>
        )}
        {!collapsed && (
          <button
            onClick={onToggle}
            style={{ color: BRAND.mutedText }}
            className="hover:text-white transition-colors flex-shrink-0"
            title="Collapse sidebar"
          >
            <ChevronLeft size={15} />
          </button>
        )}
      </div>

      {/* Collapsed expand button */}
      {collapsed && (
        <button
          onClick={onToggle}
          style={{ borderBottom: `1px solid ${BRAND.border}`, color: BRAND.mutedText }}
          className="flex items-center justify-center py-2 hover:text-white transition-colors"
          title="Expand sidebar"
        >
          <ChevronRight size={15} />
        </button>
      )}

      {/* User chip */}
      {!collapsed && user && (
        <div
          style={{ borderBottom: `1px solid ${BRAND.border}`, backgroundColor: "rgba(0,0,0,0.15)" }}
          className="px-4 py-2.5"
        >
          <div className="text-sm font-semibold text-white truncate leading-snug">{user.fullName}</div>
          <div className="text-xs truncate mt-0.5" style={{ color: BRAND.mutedText }}>
            {user.roleTitle}
          </div>
        </div>
      )}
      {collapsed && user && (
        <div
          style={{ borderBottom: `1px solid ${BRAND.border}` }}
          className="flex justify-center px-3 py-2"
        >
          <div
            title={`${user.fullName} · ${user.roleTitle}`}
            style={{ backgroundColor: BRAND.indigo }}
            className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold text-white flex-shrink-0"
          >
            {user.fullName.charAt(0)}
          </div>
        </div>
      )}

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto py-2">
        {visibleItems.map((item) => {
          const active = item.path === activePath;
          return (
            <Link
              key={`${item.path}:${item.label}`}
              to={item.path}
              title={collapsed ? item.label : undefined}
              style={{
                backgroundColor: active ? BRAND.activeItem : undefined,
                color: active ? "#ffffff" : BRAND.mutedText,
              }}
              className={`flex items-center gap-3 mx-2 my-0.5 px-3 py-2.5 rounded-lg text-sm transition-all ${
                active ? "font-medium shadow-sm" : "hover:bg-white/10 hover:text-white"
              }`}
            >
              <span className="flex-shrink-0">{item.icon}</span>
              {!collapsed && <span className="truncate">{item.label}</span>}
            </Link>
          );
        })}
      </nav>

      {/* Logout */}
      <div style={{ borderTop: `1px solid ${BRAND.border}` }} className="p-2">
        <button
          onClick={handleLogout}
          title={collapsed ? "Logout" : undefined}
          style={{ color: BRAND.mutedText }}
          className="flex items-center gap-3 w-full px-3 py-2.5 text-sm hover:bg-white/10 hover:text-white rounded-lg transition-colors"
        >
          <LogOut size={18} className="flex-shrink-0" />
          {!collapsed && <span>Logout</span>}
        </button>
      </div>
    </aside>
  );
}
