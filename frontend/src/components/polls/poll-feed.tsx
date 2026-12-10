"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { apiFetch } from "@/lib/api";

import {
  notifyPollVoteChanged,
  subscribeToPollChanges,
} from "@/lib/poll-synchronisation";
import Link from "next/link";

import PollCard, {
  type PublicPoll,
} from "./poll-card";

type PollFeedResponse = {
  success: boolean;
  balance: number | null;
  totalPoints: number | null;
  polls: PublicPoll[];
};

type PollFeedProps = {
  query: string;
  title: string;
  emptyMessage: string;
  viewAllHref?: string;
};

export default function PollFeed(
  props: PollFeedProps
) {
  return (
    <PollFeedContent
      key={props.query}
      {...props}
    />
  );
}

function PollFeedContent({
  query,
  title,
  emptyMessage,
  viewAllHref,
}: PollFeedProps) {
  const [data, setData] =
    useState<PollFeedResponse | null>(null);

  const [loading, setLoading] =
    useState(true);

  const [error, setError] =
    useState("");

  const [notice, setNotice] =
    useState("");

  const [votingPollId, setVotingPollId] =
    useState<number | null>(null);

  const [selected, setSelected] =
    useState<Record<number, number>>({});

  const mounted = useRef(false);
  const loadLock = useRef(false);
  const voteLock = useRef(false);
  const requestVersion = useRef(0);
  const authVersion = useRef(0);
  const refreshPending = useRef(false);

  const loadPolls = useCallback(
    async (
      afterVote = false,
      background = false
    ) => {
      if (
        loadLock.current ||
        (voteLock.current && !afterVote)
      ) {
        refreshPending.current = true;
        return;
      }

      loadLock.current = true;
      refreshPending.current = false;

      const version = ++requestVersion.current;

      if (!background) {
        setLoading(true);
        setError("");
      }

      try {
        const response = await apiFetch(
          `/api/polls?${query}`,
          { cache: "no-store" }
        );

        const result = await response.json();

        if (
          !response.ok ||
          result.success !== true ||
          !Array.isArray(result.polls)
        ) {
          throw new Error(
            result.error ||
            "Unable to load polls."
          );
        }

        if (
          mounted.current &&
          version === requestVersion.current
        ) {
          setError("");
          setData(result);
        }
      } catch (err) {
        if (
          !background &&
          mounted.current &&
          version === requestVersion.current
        ) {
          setError(
            err instanceof Error
              ? err.message
              : "Unable to load polls."
          );
        }
      } finally {
        if (
          version === requestVersion.current
        ) {
          loadLock.current = false;

          if (mounted.current) {
            setLoading(false);

            if (
              refreshPending.current &&
              !voteLock.current
            ) {
              queueMicrotask(() => {
                if (mounted.current) {
                  void loadPolls(false, true);
                }
              });
            }
          }
        }
      }
    },
    [query]
  );

  useEffect(() => {
    mounted.current = true;

    void loadPolls();

    const unsubscribe = subscribeToPollChanges(
      async reason => {
        if (reason === "auth") {
          setNotice("");
        }

        await loadPolls(false, reason !== "auth");
      },
      () => {
        authVersion.current += 1;
        requestVersion.current += 1;

        loadLock.current = false;
        refreshPending.current = true;

        setData(null);
        setSelected({});
        setNotice("");
        setError("");
        setLoading(true);
      }
    );

    return () => {
      mounted.current = false;
      authVersion.current += 1;
      requestVersion.current += 1;
      loadLock.current = false;
      refreshPending.current = false;

      unsubscribe();
    };
  }, [loadPolls]);

  async function submitVote(
    poll: PublicPoll,
    optionId: number
  ) {
    if (
      !mounted.current ||
      Boolean(error) ||
      voteLock.current ||
      loadLock.current ||
      !poll.isOpen ||
      poll.myVote !== null ||
      !poll.options.some(
        option => option.id === optionId
      )
    ) {
      return;
    }

    if (poll.endsAt) {
      const deadline =
        Date.parse(poll.endsAt);

      if (
        !Number.isFinite(deadline) ||
        deadline <= Date.now()
      ) {
        return;
      }
    }

    voteLock.current = true;

    const voteAuthVersion = authVersion.current;

    setVotingPollId(poll.id);
    setError("");
    setNotice("");

    try {
      const response = await apiFetch(
        "/api/polls/vote",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            pollId: poll.id,
            optionId,
          }),
        }
      );

      const result = await response.json();

      if (
        !mounted.current ||
        voteAuthVersion !== authVersion.current
      ) {
        return;
      }

      if (
        !response.ok ||
        result.success !== true
      ) {
        if (response.status === 409) {
          await loadPolls(true, true);
        }

        throw new Error(
          result.error ||
          "Unable to submit your vote."
        );
      }

      const registeredFan =
        result.isGuestVote !== true &&
        typeof result.balance === "number" &&
        Number.isFinite(result.balance);

      setNotice(
        registeredFan
          ? `Your vote has been recorded successfully! You earned ${result.pointsEarned ?? 0} Fan Points.`
          : "Your vote has been recorded successfully!"
      );

      setData(previous => {
        if (!previous) return previous;

        return {
          ...previous,
          balance: registeredFan
            ? result.balance
            : null,
          totalPoints: registeredFan
            ? result.totalPoints ??
              previous.totalPoints
            : null,
          polls: previous.polls.map(item =>
            item.id === poll.id
              ? {
                  ...item,
                  myVote: { optionId },
                }
              : item
          ),
        };
      });

      setSelected(previous => {
        const next = { ...previous };
        delete next[poll.id];
        return next;
      });

      notifyPollVoteChanged();

      await loadPolls(true, true);
    } catch (err) {
      if (
        mounted.current &&
        voteAuthVersion === authVersion.current
      ) {
        setError(
          err instanceof Error
            ? err.message
            : "Unable to submit your vote."
        );
      }
    } finally {
      voteLock.current = false;

      if (mounted.current) {
        setVotingPollId(null);

        if (refreshPending.current) {
          void loadPolls(false, true);
        }
      }
    }
  }

  const registeredFan =
    !loading &&
    !error &&
    typeof data?.balance === "number" &&
    Number.isFinite(data.balance);

  return (
    <section
      aria-label={title}
      style={{
        display: "grid",
        gap: 14,
        minWidth: 0,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <h3 style={{ margin: 0 }}>
          {title}
        </h3>

        {viewAllHref && (
          <Link
            href={viewAllHref}
            style={{
              marginLeft: "auto",
              fontSize: 13,
              fontWeight: 600,
              color: "inherit",
            }}
          >
            View All →
          </Link>
        )}

        <button
          type="button"
          disabled={
            loading ||
            votingPollId !== null
          }
          onClick={() => {
            setNotice("");
            void loadPolls();
          }}
          style={{
            padding: "8px 12px",
            borderRadius: 8,
            border: "1px solid currentColor",
            background: "transparent",
            color: "inherit",
            cursor: "pointer",
          }}
        >
          {loading
            ? "Refreshing..."
            : "Refresh polls"}
        </button>
      </div>

      {error && (
        <p role="alert">{error}</p>
      )}

      {notice && (
        <p role="status">
          {registeredFan
            ? notice
            : "Your vote has been recorded successfully!"}
        </p>
      )}

      {loading && !data ? (
        <p role="status">
          Loading polls...
        </p>
      ) : !data?.polls.length ? (
        !error && <p>{emptyMessage}</p>
      ) : (
        data.polls.map(poll => (
          <PollCard
            key={poll.id}
            poll={poll}
            selectedOptionId={
              selected[poll.id] ?? null
            }
            submitting={
              votingPollId === poll.id
            }
            isGuest={!registeredFan}
            disabled={
              loading ||
              Boolean(error) ||
              votingPollId !== null
            }
            onSelect={optionId => {
              setSelected(previous => ({
                ...previous,
                [poll.id]: optionId,
              }));
            }}
            onSubmit={async () => {
              const optionId =
                selected[poll.id];

              if (optionId !== undefined) {
                await submitVote(
                  poll,
                  optionId
                );
              }
            }}
          />
        ))
      )}
    </section>
  );
}
