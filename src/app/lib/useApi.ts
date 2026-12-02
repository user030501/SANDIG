import { useCallback, useEffect, useState } from "react";
import { api } from "./api";

interface State<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
}

/**
 * Fetches a GET endpoint and re-fetches when `deps` change.
 *
 * Deliberately minimal — the app has no client cache and each page owns its own
 * data, so a query library would be more machinery than this needs.
 */
export function useApi<T>(
  path: string | null,
  deps: unknown[] = [],
  options: { refreshMs?: number } = {}
) {
  const [state, setState] = useState<State<T>>({ data: null, loading: true, error: null });

  const refetch = useCallback(() => {
    if (path === null) {
      setState({ data: null, loading: false, error: null });
      return () => {};
    }
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    api
      .get<T>(path)
      .then((data) => {
        if (!cancelled) setState({ data, loading: false, error: null });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setState({
            data: null,
            loading: false,
            error: err instanceof Error ? err.message : "Failed to load data.",
          });
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);

  useEffect(() => refetch(), [refetch]);

  /**
   * Optional polling, for queues that change because of someone ELSE's action —
   * the Administrator's approval queue fills up when a BHW submits, and no
   * action of the Administrator's own would otherwise trigger a refetch.
   *
   * Paused while the tab is hidden: there is no point polling a page nobody is
   * looking at, and it resyncs on focus anyway.
   */
  const { refreshMs } = options;
  useEffect(() => {
    if (!refreshMs || path === null) return;
    const tick = () => {
      if (!document.hidden) refetch();
    };
    const timer = window.setInterval(tick, refreshMs);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, [refreshMs, path, refetch]);

  return { ...state, refetch };
}

/** Shared empty/error/loading presentation so every page behaves the same. */
export function statusMessage(loading: boolean, error: string | null): string | null {
  if (loading) return "Loading…";
  if (error) return error;
  return null;
}
