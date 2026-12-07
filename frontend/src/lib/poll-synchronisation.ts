"use client";

export const POLL_REFRESH_INTERVAL_MS = 30000;

const POLL_EVENT = "sportyfanz:polls-changed";
const AUTH_EVENT = "sportyfanz:fan-auth-changed";
const STORAGE_KEY = "sportyfanz:poll-sync";

export type PollSyncReason =
  | "vote"
  | "auth"
  | "focus"
  | "interval";

type BroadcastReason = "vote" | "auth";

type RefreshHandler = (
  reason: PollSyncReason
) => void | Promise<void>;

function broadcastChange(
  reason: BroadcastReason
) {
  if (typeof window === "undefined") return;

  window.dispatchEvent(
    new Event(
      reason === "auth"
        ? AUTH_EVENT
        : POLL_EVENT
    )
  );

  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        reason,
        timestamp: Date.now(),
        nonce: Math.random().toString(36),
      })
    );
  } catch {
    // Same-tab synchronisation remains available
    // when browser storage is restricted.
  }
}

export function notifyPollVoteChanged() {
  broadcastChange("vote");
}

export function notifyPollAuthChanged() {
  broadcastChange("auth");
}

export function subscribeToPollChanges(
  refresh: RefreshHandler,
  invalidateAuth?: () => void
): () => void {
  let disposed = false;
  let refreshing = false;
  let pending: PollSyncReason | null = null;

  async function requestRefresh(
    reason: PollSyncReason
  ) {
    if (disposed) return;

    if (reason === "auth") {
      invalidateAuth?.();
    }

    if (
      document.visibilityState !== "visible"
    ) {
      return;
    }

    if (refreshing) {
      if (pending !== "auth") {
        pending = reason;
      }
      return;
    }

    refreshing = true;

    try {
      await refresh(reason);
    } catch {
      // Individual poll consumers handle
      // their own loading and error states.
    } finally {
      refreshing = false;

      if (!disposed && pending) {
        const next = pending;
        pending = null;

        void requestRefresh(next);
      }
    }
  }

  function onVote() {
    void requestRefresh("vote");
  }

  function onAuth() {
    void requestRefresh("auth");
  }

  function onFocus() {
    void requestRefresh("focus");
  }

  function onVisibility() {
    if (
      document.visibilityState === "visible"
    ) {
      void requestRefresh("focus");
    }
  }

  function onStorage(event: StorageEvent) {
    if (
      event.key !== STORAGE_KEY ||
      !event.newValue
    ) {
      return;
    }

    try {
      const data = JSON.parse(event.newValue);

      if (
        data.reason === "vote" ||
        data.reason === "auth"
      ) {
        void requestRefresh(data.reason);
      }
    } catch {
      // Ignore invalid synchronisation messages.
    }
  }

  const timer = window.setInterval(
    () => {
      void requestRefresh("interval");
    },
    POLL_REFRESH_INTERVAL_MS
  );

  window.addEventListener(POLL_EVENT, onVote);
  window.addEventListener(AUTH_EVENT, onAuth);
  window.addEventListener("focus", onFocus);
  window.addEventListener("storage", onStorage);

  document.addEventListener(
    "visibilitychange",
    onVisibility
  );

  return () => {
    disposed = true;
    pending = null;

    window.clearInterval(timer);

    window.removeEventListener(
      POLL_EVENT,
      onVote
    );

    window.removeEventListener(
      AUTH_EVENT,
      onAuth
    );

    window.removeEventListener(
      "focus",
      onFocus
    );

    window.removeEventListener(
      "storage",
      onStorage
    );

    document.removeEventListener(
      "visibilitychange",
      onVisibility
    );
  };
}
