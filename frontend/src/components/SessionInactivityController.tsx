"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { apiFetch } from "@/lib/api";

type SessionKind = "fan" | "admin";

type SessionStatus = {
  authenticated: boolean;
  idleExpiresAt: string;
  expiresAt: string;
  serverNow: string;
};

export default function SessionInactivityController({
  kind,
  enabled = true,
}: {
  kind: SessionKind;
  enabled?: boolean;
}) {
  const pathname = usePathname();

  useEffect(() => {
    if (!enabled) return;

    const endpoint = kind === "fan"
      ? "/api/auth/session"
      : "/api/admin/session";

    const redirect = kind === "fan"
      ? "/?reason=timeout"
      : "/sf-vault-k8m42x/login?reason=timeout";

    const channelName = `sportyfanz-session-${kind}`;

    let disposed = false;
    let authenticated = false;
    let deadline = 0;
    let lastTouch = 0;
    let pending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const channel =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel(channelName)
        : null;

    const requestController = new AbortController();

    function expire() {
      if (disposed) return;

      const wasAuthenticated = authenticated;
      authenticated = false;

      clearTimeout(timer);

      if (wasAuthenticated || kind === "admin") {
        window.location.replace(redirect);
      }
    }

    function schedule() {
      clearTimeout(timer);

      if (!authenticated || disposed) return;

      const remaining = deadline - performance.now();

      timer = setTimeout(
        () => void check(false),
        Math.max(100, Math.min(remaining, 15000))
      );
    }

    async function check(touch: boolean) {
      if (disposed || pending) return;

      pending = true;

      try {
        const startedAt = performance.now();

        const response = await apiFetch(endpoint, {
          method: touch ? "POST" : "GET",
          cache: "no-store",
          signal: requestController.signal,
        });

        if (disposed) return;

        if (response.status === 401) {
          expire();
          return;
        }

        if (!response.ok) {
          throw new Error("SESSION_STATUS_UNAVAILABLE");
        }

        const data: SessionStatus = await response.json();

        if (disposed) return;

        const remaining = Math.min(
          Date.parse(data.idleExpiresAt),
          Date.parse(data.expiresAt)
        ) - Date.parse(data.serverNow);

        if (
          !data.authenticated ||
          !Number.isFinite(remaining) ||
          remaining <= 0
        ) {
          expire();
          return;
        }

        authenticated = true;
        deadline = startedAt + remaining;

        if (touch) {
          channel?.postMessage("activity");
        }

        schedule();
      } catch {
        if (disposed) return;

        if (
          authenticated &&
          performance.now() >= deadline
        ) {
          expire();
        } else {
          clearTimeout(timer);

          timer = setTimeout(
            () => void check(false),
            5000
          );
        }
      } finally {
        pending = false;
      }
    }

    function onActivity(event: Event) {
      if (
        disposed ||
        !authenticated ||
        !event.isTrusted ||
        document.visibilityState !== "visible"
      ) {
        return;
      }

      const now = performance.now();

      if (now >= deadline) {
        void check(false);
        return;
      }

      if (pending || now - lastTouch < 15000) {
        return;
      }

      lastTouch = now;

      void check(true);
    }

    function onVisibility() {
      if (document.visibilityState === "visible") {
        void check(false);
      }
    }

    function onFocus() {
      void check(false);
    }

    const activityEvents = [
      "pointerdown",
      "keydown",
      "wheel",
      "touchstart",
    ] as const;

    for (const event of activityEvents) {
      window.addEventListener(event, onActivity, {
        passive: true,
      });
    }

    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onFocus);

    document.addEventListener(
      "visibilitychange",
      onVisibility
    );

    if (channel) {
      channel.onmessage = () => void check(false);
    }

    void check(false);

    return () => {
      disposed = true;

      requestController.abort();

      clearTimeout(timer);

      channel?.close();

      for (const event of activityEvents) {
        window.removeEventListener(event, onActivity);
      }

      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onFocus);

      document.removeEventListener(
        "visibilitychange",
        onVisibility
      );
    };
  }, [kind, enabled, pathname]);

  return null;
}
