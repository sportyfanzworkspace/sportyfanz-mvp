"use client";

import {
  useEffect,
  useId,
  useState,
} from "react";

import styles from "./poll-card.module.css";

export type PublicPollOption = {
  id: number;
  label: string;
  votes: number;
  percentage: number;
};

export type PublicPoll = {
  id: number;
  question: string;
  description?: string | null;
  imageUrl?: string | null;
  imageAttribution?: string | null;
  pointsReward: number | null;
  startsAt?: string | null;
  endsAt: string | null;
  publishedAt?: string | null;
  source?: "MANUAL" | "AI" | "TEMPLATE";
  category?: string;
  sport?: string | null;
  fixtureId?: string | null;
  fixtureProvider?: string | null;
  competitionId?: string | null;
  isOpen: boolean;
  totalVotes: number;
  myVote: {
    optionId: number;
  } | null;
  options: PublicPollOption[];
};

type PollCardProps = {
  poll: PublicPoll;
  selectedOptionId?: number | null;
  submitting?: boolean;
  isGuest?: boolean;
  disabled?: boolean;
  onSelect: (optionId: number) => void;
  onSubmit: () => void | Promise<void>;
};

const categoryLabels: Record<string, string> = {
  GENERAL: "Fan Opinion",
  SCHEDULED: "Daily Poll",
  BREAKING_NEWS: "Breaking News",
  PRE_MATCH: "Pre-match",
  LIVE_MATCH: "Match Poll",
  POST_MATCH: "Post-match",
};

function countdown(
  endsAt: string | null,
  now: number | null
): string {
  if (!endsAt) return "Open for voting";
  if (now === null) return "Checking deadline";

  const remaining = Date.parse(endsAt) - now;

  if (!Number.isFinite(remaining)) {
    return "Deadline unavailable";
  }

  if (remaining <= 0) {
    return "Voting closed";
  }

  const seconds = Math.ceil(remaining / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(
    seconds % 3600 / 60
  );

  if (hours > 0) {
    return `${hours}h ${minutes}m left`;
  }

  if (minutes > 0) {
    return `${minutes}m ${seconds % 60}s left`;
  }

  return `${seconds}s left`;
}

export default function PollCard({
  poll,
  selectedOptionId = null,
  submitting = false,
  isGuest,
  disabled = false,
  onSelect,
  onSubmit,
}: PollCardProps) {
  const groupId = useId();

  const [now, setNow] =
    useState<number | null>(null);

  const [failedImage, setFailedImage] =
    useState<string | null>(null);

  useEffect(() => {
    setNow(Date.now());

    if (!poll.endsAt) return;

    const timer = window.setInterval(
      () => setNow(Date.now()),
      1000
    );

    return () => window.clearInterval(timer);
  }, [poll.endsAt]);

  const hasVoted = poll.myVote !== null;

  const deadline = poll.endsAt
    ? Date.parse(poll.endsAt)
    : null;

  const expired =
    deadline !== null &&
    (
      !Number.isFinite(deadline) ||
      (now !== null && deadline <= now)
    );

  const open =
    poll.isOpen && !expired;

  const locked =
    disabled ||
    submitting ||
    hasVoted ||
    !open;

  const validSelection =
    poll.options.some(
      option => option.id === selectedOptionId
    );

  const showImage =
    Boolean(poll.imageUrl) &&
    failedImage !== poll.imageUrl;

  const category =
    categoryLabels[poll.category ?? "GENERAL"]
    ?? "Fan Opinion";

  return (
    <article
      className={styles.card}
      aria-labelledby={`${groupId}-question`}
    >
      <div className={styles.top}>
        <div className={styles.metadata}>
          <span
            className={
              open
                ? styles.openDot
                : styles.closedDot
            }
            aria-hidden="true"
          />

          {poll.sport && (
            <span>{poll.sport}</span>
          )}

          <span>{category}</span>
        </div>

        {typeof poll.pointsReward === "number" &&
          poll.pointsReward > 0 &&
          isGuest === false && (
          <span className={styles.reward}>
            +{poll.pointsReward} Fan Points
          </span>
        )}
      </div>

      <div className={styles.questionRow}>
        <div className={styles.questionContent}>
          <h3 id={`${groupId}-question`}>
            {poll.question}
          </h3>
        </div>

        {showImage && (
          <img
            className={styles.thumbnail}
            src={poll.imageUrl!}
            alt="Sports poll image"
            title={
              poll.imageAttribution ?? undefined
            }
            width={1200}
            height={900}
            loading="lazy"
            decoding="async"
            onError={() =>
              setFailedImage(poll.imageUrl!)
            }
          />
        )}

        {showImage &&
          poll.imageAttribution?.trim() && (
            <details className={styles.imageCredits}>
              <summary>Image credits</summary>
              <div>
                {poll.imageAttribution}
              </div>
            </details>
          )}

        {poll.description?.trim() && (
          <p className={styles.description}>
            {poll.description}
          </p>
        )}
      </div>

      <fieldset
        className={styles.options}
        disabled={locked}
        aria-labelledby={`${groupId}-question`}
      >
        {poll.options.map(option => {
          const selected =
            hasVoted
              ? poll.myVote?.optionId === option.id
              : selectedOptionId === option.id;

          const percentage =
            Number.isFinite(option.percentage)
              ? Math.max(
                  0,
                  Math.min(100, option.percentage)
                )
              : 0;

          return (
            <label
              key={option.id}
              className={[
                styles.option,
                selected ? styles.selected : "",
              ].join(" ")}
            >
              <div className={styles.optionContent}>
                <input
                  type="radio"
                  name={`${groupId}-option`}
                  checked={selected}
                  value={option.id}
                  onChange={() =>
                    onSelect(option.id)
                  }
                />

                <span className={styles.optionLabel}>
                  {option.label}
                </span>

                <strong>
                  {option.votes.toLocaleString()}
                  {" "}
                  {option.votes === 1 ? "vote" : "votes"}
                </strong>
              </div>

              <div
                className={styles.progress}
                aria-hidden="true"
              >
                <span
                  style={{
                    width: `${percentage}%`,
                  }}
                />
              </div>
            </label>
          );
        })}
      </fieldset>

      <div className={styles.footer}>
        <span>
          {poll.totalVotes.toLocaleString()}
          {" "}
          {poll.totalVotes === 1 ? "vote" : "votes"}
        </span>

        <span className={styles.deadline}>
          {open
            ? countdown(poll.endsAt, now)
            : "Voting closed"}
        </span>
      </div>

      {hasVoted ? (
        <div
          className={styles.confirmation}
          role="status"
        >
          ✓ Your vote has been recorded
        </div>
      ) : (
        <button
          type="button"
          className={styles.submit}
          disabled={locked || !validSelection}
          onClick={() => void onSubmit()}
        >
          {submitting
            ? "Submitting..."
            : open
              ? "Submit Vote"
              : "Voting Closed"}
        </button>
      )}

    </article>
  );
}
