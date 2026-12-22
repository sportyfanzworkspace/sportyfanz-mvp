"use client";

import { useState } from "react";
import {
  BarChart3,
  ChevronDown,
  ChevronUp,
  Loader2,
} from "lucide-react";

import { apiFetch } from "@/lib/api";

type TeamForm = {
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsScored: number;
  goalsConceded: number;
  form: ("W" | "D" | "L")[];
};

type Insights = {
  available: boolean;
  homeForm: TeamForm | null;
  awayForm: TeamForm | null;
  headToHead: {
    played: number;
    homeWins: number;
    draws: number;
    awayWins: number;
  } | null;
};

type Props = {
  matchId: number;
  homeName: string;
  awayName: string;
};

function FormRow({
  name,
  form,
}: {
  name: string;
  form: TeamForm | null;
}) {
  if (!form) return null;

  return (
    <div className="sf-insight-team">
      <div className="sf-insight-team-heading">
        <strong>{name}</strong>

        <div className="sf-insight-form">
          {form.form.map((result, index) => (
            <span
              key={index}
              className={
                `sf-insight-result sf-insight-${result.toLowerCase()}`
              }
              title={
                result === "W"
                  ? "Win"
                  : result === "D"
                    ? "Draw"
                    : "Loss"
              }
            >
              {result}
            </span>
          ))}
        </div>
      </div>

      <small>
        {form.played} played ·{" "}
        {form.goalsScored} scored ·{" "}
        {form.goalsConceded} conceded
      </small>
    </div>
  );
}

export default function PredictionInsights({
  matchId,
  homeName,
  awayName,
}: Props) {
  const [expanded, setExpanded] =
    useState(false);

  const [loading, setLoading] =
    useState(false);

  const [data, setData] =
    useState<Insights | null>(null);

  const [failed, setFailed] =
    useState(false);

  async function load() {
    if (loading) return;

    setLoading(true);
    setFailed(false);

    try {
      const response = await apiFetch(
        `/api/predictions/${matchId}/insights`
      );

      if (!response.ok) {
        throw new Error("Insights unavailable");
      }

      const result: Insights =
        await response.json();

      setData(result);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  function toggle() {
    const next = !expanded;

    setExpanded(next);

    if (next && !data && !loading) {
      void load();
    }
  }

  return (
    <section className="sf-prediction-insights">
      <button
        type="button"
        className="sf-insight-toggle"
        aria-expanded={expanded}
        aria-controls={`prediction-insights-${matchId}`}
        onClick={toggle}
      >
        <BarChart3 size={16} />

        <span>Statistical Insights</span>

        {expanded
          ? <ChevronUp size={16} />
          : <ChevronDown size={16} />}
      </button>

      {expanded && (
        <div
          className="sf-insight-content"
          id={`prediction-insights-${matchId}`}
          aria-live="polite"
        >
          {loading ? (
            <div className="sf-insight-loading">
              <Loader2
                size={15}
                className="animate-spin"
              />
              Loading statistics...
            </div>
          ) : failed || !data?.available ? (
            <div>
              <small>
                Statistics are currently unavailable.
                You can still submit your prediction.
              </small>

              <button
                type="button"
                className="sf-insight-retry"
                onClick={() => void load()}
              >
                Retry
              </button>
            </div>
          ) : (
            <>
              {(data.homeForm || data.awayForm) && (
                <>
                  <h4>Recent form</h4>

                  <small>
                    Up to five matches, newest first
                  </small>

                  <FormRow
                    name={homeName}
                    form={data.homeForm}
                  />

                  <FormRow
                    name={awayName}
                    form={data.awayForm}
                  />
                </>
              )}

              {data.headToHead && (
                <>
                  <h4>Head-to-head</h4>

                  <small>
                    Last {data.headToHead.played} meetings
                  </small>

                  <div className="sf-insight-h2h">
                    <div>
                      <strong>
                        {data.headToHead.homeWins}
                      </strong>
                      <small>{homeName} wins</small>
                    </div>

                    <div>
                      <strong>
                        {data.headToHead.draws}
                      </strong>
                      <small>Draws</small>
                    </div>

                    <div>
                      <strong>
                        {data.headToHead.awayWins}
                      </strong>
                      <small>{awayName} wins</small>
                    </div>
                  </div>
                </>
              )}

              <small className="sf-insight-disclaimer">
                Historical statistics do not guarantee
                future results.
              </small>
            </>
          )}
        </div>
      )}
    </section>
  );
}
