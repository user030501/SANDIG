// Polls /api/notifications on an interval and pops a toast for each new
// event. "Live" here means polled every 20s, not pushed — see the backend
// route for why (no WebSocket/SSE server set up yet).

import { useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { api } from "./api";

const POLL_INTERVAL_MS = 20_000;

interface NotificationDto {
  id: string;
  kind: "referral_submitted" | "referral_approved" | "referral_returned" | "case_opened" | "followup_overdue";
  title: string;
  message: string;
  link: string;
  createdAt: string;
}

interface NotificationsResponse {
  notifications: NotificationDto[];
  serverTime: string;
}

/** Only administrator and bhw have anything to be notified about — see the route. */
export function useLiveNotifications(enabled: boolean) {
  const navigate = useNavigate();
  const sinceRef = useRef<string | null>(null);
  const seenIds = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    async function poll() {
      try {
        const query = sinceRef.current ? `?since=${encodeURIComponent(sinceRef.current)}` : "";
        const res = await api.get<NotificationsResponse>(`/notifications${query}`);
        if (cancelled) return;
        sinceRef.current = res.serverTime;

        for (const n of res.notifications) {
          if (seenIds.current.has(n.id)) continue;
          seenIds.current.add(n.id);
          const variant = n.kind === "referral_returned" || n.kind === "followup_overdue" ? "warning" : "info";
          toast[variant](n.title, {
            description: n.message,
            duration: 7000,
            action: { label: "View", onClick: () => navigate(n.link) },
          });
        }
      } catch {
        // A missed poll is not worth surfacing — it'll just try again.
      }
    }

    void poll();
    const id = window.setInterval(poll, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [enabled, navigate]);
}
