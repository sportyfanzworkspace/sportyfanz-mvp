"use client";

import {
  useCallback,
  useEffect,
  useState,
} from "react";

import type {
  CSSProperties,
  FormEvent,
} from "react";

import { apiFetch } from "@/lib/api";

type Settings = {
  enabled: boolean;
  singleQuestionsPerDay: number;
  multipleQuizzesPerDay: number;
  questionsPerQuiz: number;
  singleDurationSeconds: number;
  quizDurationSeconds: number;
  singleQuestionReward: number;
  multipleQuizTotalReward: number;
  publicationHours: number;
  generateImages: boolean;
  sports: string[];
  difficulties: string[];
  timezone: string;
  maxTextRequestsPerDay: number;
  maxImageRequestsPerDay: number;
  revision: number;
};

type Usage = {
  usageDate: string;
  textRequests: number;
  imageRequests: number;
  successfulTextRequests: number;
  successfulImageRequests: number;
  textTokens: number;
  imageTokens: number;
};

type Job = {
  id: number;
  format: string;
  questionCount: number;
  status: string;
  stage: string;
  attempts: number;
  maxAttempts: number;
  startsAt: string;
  completedAt: string | null;
  lastErrorCode: string | null;
  questionId: number | null;
  quizId: number | null;
};

type DashboardData = {
  settings: Settings;
  usage: Usage;
  statistics: {
    status: string;
    count: number;
  }[];
  jobs: Job[];
  environmentEnabled: boolean;
  imageEngine?: {
    mode: "HYBRID" | "INTERNAL" | "GENERATIVE";
    realImagesEnabled: boolean;
    internalImagesEnabled: boolean;
    generativeImagesEnabled: boolean;
  };
  canManage: boolean;
  options: {
    sports: string[];
    difficulties: string[];
  };
};

type NumericField = {
  key: keyof Settings;
  label: string;
  min: number;
  max: number;
  help?: string;
};

const fields: NumericField[] = [
  {
    key: "singleQuestionsPerDay",
    label: "Single questions per day",
    min: 0,
    max: 20,
  },
  {
    key: "multipleQuizzesPerDay",
    label: "Multiple quizzes per day",
    min: 0,
    max: 5,
  },
  {
    key: "questionsPerQuiz",
    label: "Questions per quiz",
    min: 2,
    max: 20,
  },
  {
    key: "singleDurationSeconds",
    label: "Single question timer (seconds)",
    min: 10,
    max: 600,
  },
  {
    key: "quizDurationSeconds",
    label: "Entire quiz timer (seconds)",
    min: 30,
    max: 3600,
  },
  {
    key: "singleQuestionReward",
    label: "Single question Fan Points",
    min: 0,
    max: 100,
    help: "Awarded for a correct answer.",
  },
  {
    key: "multipleQuizTotalReward",
    label: "Maximum quiz Fan Points",
    min: 0,
    max: 100,
    help: "Total reward for the entire quiz.",
  },
  {
    key: "publicationHours",
    label: "Publication duration (hours)",
    min: 1,
    max: 168,
  },
  {
    key: "maxTextRequestsPerDay",
    label: "Daily text request limit",
    min: 0,
    max: 50,
  },
  {
    key: "maxImageRequestsPerDay",
    label: "Daily image request limit",
    min: 0,
    max: 20,
  },
];

const panel: CSSProperties = {
  background: "#141722",
  border: "1px solid #303447",
  borderRadius: 14,
  padding: 20,
  minWidth: 0,
};

const grid: CSSProperties = {
  display: "grid",
  gridTemplateColumns:
    "repeat(auto-fit, minmax(min(100%, 210px), 1fr))",
  gap: 16,
};

const input: CSSProperties = {
  width: "100%",
  padding: "11px 12px",
  background: "#10121b",
  border: "1px solid #303447",
  borderRadius: 9,
  color: "#f5f6fa",
  boxSizing: "border-box",
  fontSize: 14,
};

const button: CSSProperties = {
  background: "#f5b82e",
  color: "#171717",
  border: 0,
  borderRadius: 9,
  padding: "12px 18px",
  fontWeight: 700,
  cursor: "pointer",
};

const secondaryButton: CSSProperties = {
  ...button,
  background: "#252a3a",
  color: "#f5f6fa",
  border: "1px solid #303447",
};

const muted: CSSProperties = {
  color: "#a7afc2",
  fontSize: 13,
  lineHeight: 1.6,
};

function formatDate(value: string | null) {
  if (!value) return "—";

  const date = new Date(value);

  return Number.isFinite(date.getTime())
    ? date.toLocaleString("en-NG", {
        timeZone: "Africa/Lagos",
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "—";
}

function statusColor(status: string) {
  switch (status) {
    case "COMPLETED":
      return "#7ccf72";
    case "FAILED":
      return "#ff8585";
    case "RUNNING":
      return "#68b7f5";
    case "RETRY":
      return "#f5b82e";
    default:
      return "#a7afc2";
  }
}

function UsageMeter({
  label,
  used,
  limit,
  successful,
}: {
  label: string;
  used: number;
  limit: number;
  successful: number;
}) {
  const percent =
    limit > 0
      ? Math.min(100, (used / limit) * 100)
      : 0;

  return (
    <div style={{ display: "grid", gap: 9 }}>
      <div style={{
        display: "flex",
        justifyContent: "space-between",
        gap: 12,
        flexWrap: "wrap",
      }}>
        <strong>{label}</strong>
        <span>{used} / {limit}</span>
      </div>

      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
        style={{
          height: 9,
          background: "#303447",
          borderRadius: 20,
          overflow: "hidden",
        }}
      >
        <div style={{
          width: `${percent}%`,
          height: "100%",
          background:
            percent >= 90
              ? "#f5b82e"
              : "#7ccf72",
        }} />
      </div>

      <span style={muted}>
        {successful} successful requests recorded
      </span>
    </div>
  );
}

export default function AIAutomationManagement() {
  const [data, setData] =
    useState<DashboardData | null>(null);

  const [form, setForm] =
    useState<Settings | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState("ALL");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const response = await apiFetch(
        "/api/admin/trivia/automation",
        { cache: "no-store" }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.error ||
          "Unable to load AI automation."
        );
      }

      setData(result);
      setForm(result.settings);

    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load AI automation."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function update<K extends keyof Settings>(
    key: K,
    value: Settings[K]
  ) {
    setForm((current) =>
      current
        ? { ...current, [key]: value }
        : current
    );
  }

  function toggleSelection(
    key: "sports" | "difficulties",
    value: string
  ) {
    setForm((current) => {
      if (!current) return current;

      const selected = current[key];

      return {
        ...current,
        [key]: selected.includes(value)
          ? selected.filter((item) => item !== value)
          : [...selected, value],
      };
    });
  }

  async function save(event: FormEvent) {
    event.preventDefault();

    if (
      !form ||
      !data?.canManage ||
      saving ||
      loading
    ) {
      return;
    }

    setError("");
    setNotice("");

    for (const field of fields) {
      const value = form[field.key];

      if (
        typeof value !== "number" ||
        !Number.isSafeInteger(value) ||
        value < field.min ||
        value > field.max
      ) {
        setError(
          `${field.label} must be between ${field.min} and ${field.max}.`
        );
        return;
      }
    }

    if (
      !form.sports.length ||
      !form.difficulties.length
    ) {
      setError(
        "Select at least one sport and difficulty."
      );
      return;
    }

    if (
      form.enabled &&
      !data.environmentEnabled
    ) {
      setError(
        "AI automation is disabled in the server environment."
      );
      return;
    }

    const enabling =
      form.enabled && !data.settings.enabled;

    if (
      enabling &&
      !window.confirm(
        "Enable automatic AI Trivia generation? " +
        "Scheduled jobs may consume paid AI requests."
      )
    ) {
      return;
    }

    setSaving(true);

    try {
      const payload = {
        expectedRevision: form.revision,
        enabled: form.enabled,
        singleQuestionsPerDay:
          form.singleQuestionsPerDay,
        multipleQuizzesPerDay:
          form.multipleQuizzesPerDay,
        questionsPerQuiz:
          form.questionsPerQuiz,
        singleDurationSeconds:
          form.singleDurationSeconds,
        quizDurationSeconds:
          form.quizDurationSeconds,
        singleQuestionReward:
          form.singleQuestionReward,
        multipleQuizTotalReward:
          form.multipleQuizTotalReward,
        publicationHours:
          form.publicationHours,
        generateImages:
          form.generateImages,
        sports: form.sports,
        difficulties: form.difficulties,
        maxTextRequestsPerDay:
          form.maxTextRequestsPerDay,
        maxImageRequestsPerDay:
          form.maxImageRequestsPerDay,
      };

      const response = await apiFetch(
        "/api/admin/trivia/automation",
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.error ||
          "Unable to save automation settings."
        );
      }

      setNotice(
        result.message ||
        "Automation settings saved."
      );

      await load();

    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to save automation settings."
      );
    } finally {
      setSaving(false);
    }
  }

  const dirty =
    !!data &&
    !!form &&
    JSON.stringify(form) !==
      JSON.stringify(data.settings);

  const disabled =
    !data?.canManage ||
    saving ||
    loading;

  const effectiveEnabled =
    !!data?.environmentEnabled &&
    !!data.settings.enabled;

  const jobs = (data?.jobs ?? []).filter(
    (job) =>
      filter === "ALL" ||
      job.status === filter
  );

  const statistics = new Map(
    (data?.statistics ?? []).map(
      (item) => [item.status, item.count]
    )
  );

  const estimatedQuestions = form
    ? form.singleQuestionsPerDay +
      form.multipleQuizzesPerDay *
        form.questionsPerQuiz
    : 0;

  const estimatedImages =
    form?.generateImages
      ? estimatedQuestions +
        form.multipleQuizzesPerDay
      : 0;

  const imageEngine = data?.imageEngine;

  const estimatedProviderImages =
    !imageEngine ||
    (
      imageEngine.mode === "GENERATIVE" &&
      imageEngine.generativeImagesEnabled
    )
      ? estimatedImages
      : 0;

  const estimatedText =
    form
      ? form.singleQuestionsPerDay +
        form.multipleQuizzesPerDay +
        estimatedQuestions +
        estimatedImages
      : 0;

  return (
    <section style={{
      padding: "24px clamp(12px, 3vw, 28px)",
      display: "grid",
      gap: 20,
    }}>
      <header style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 12,
      }}>
        <div>
          <h1 style={{ margin: "0 0 6px" }}>
            AI Trivia Automation
          </h1>
          <p style={{ ...muted, margin: 0 }}>
            Generate, verify and publish sports
            Trivia automatically.
          </p>
        </div>

        <button
          type="button"
          style={secondaryButton}
          disabled={loading || saving}
          onClick={() => {
            if (
              !dirty ||
              window.confirm(
                "Discard unsaved settings?"
              )
            ) {
              void load();
            }
          }}
        >
          {loading ? "Loading..." : "Refresh"}
        </button>
      </header>

      {error && (
        <div role="alert" style={{
          ...panel,
          color: "#ff8585",
        }}>
          {error}
        </div>
      )}

      {notice && (
        <div role="status" style={{
          ...panel,
          color: "#7ccf72",
        }}>
          {notice}
        </div>
      )}

      {!data || !form ? (
        <div style={panel}>
          {loading
            ? "Loading automation settings..."
            : "Automation settings unavailable."}
        </div>
      ) : (
        <>
          <div style={panel}>
            <div style={{
              display: "flex",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 12,
            }}>
              <strong>Automation status</strong>

              <strong style={{
                color: effectiveEnabled
                  ? "#7ccf72"
                  : "#f5b82e",
              }}>
                {effectiveEnabled
                  ? "ENABLED"
                  : "DISABLED"}
              </strong>
            </div>

            <p style={muted}>
              Server environment: {
                data.environmentEnabled
                  ? "Enabled"
                  : "Disabled"
              }
              {" · "}
              Admin setting: {
                data.settings.enabled
                  ? "Enabled"
                  : "Disabled"
              }
            </p>

            {!data.canManage && (
              <p style={muted}>
                Read-only access. Only a Super Admin
                can modify automation settings.
              </p>
            )}

            {!data.environmentEnabled && (
              <p style={{ color: "#f5b82e" }}>
                The server environment currently
                prevents automated AI generation.
              </p>
            )}
          </div>

          <div style={grid}>
            {[
              ["Single questions / day",
                data.settings.singleQuestionsPerDay],
              ["Multiple quizzes / day",
                data.settings.multipleQuizzesPerDay],
              ["Single reward",
                `${data.settings.singleQuestionReward} FP`],
              ["Maximum quiz reward",
                `${data.settings.multipleQuizTotalReward} FP`],
            ].map(([label, value]) => (
              <div key={label} style={panel}>
                <span style={muted}>{label}</span>
                <div style={{
                  fontSize: 27,
                  fontWeight: 800,
                  color: "#f5b82e",
                  marginTop: 8,
                }}>
                  {value}
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={save} style={panel}>
            <h2 style={{ marginTop: 0 }}>
              Automation settings
            </h2>

            <fieldset
              disabled={disabled}
              style={{
                border: 0,
                padding: 0,
                margin: 0,
                minWidth: 0,
                display: "grid",
                gap: 22,
              }}
            >
              <label style={{
                display: "flex",
                gap: 10,
                alignItems: "center",
              }}>
                <input
                  type="checkbox"
                  checked={form.enabled}
                  disabled={
                    !data.environmentEnabled &&
                    !form.enabled
                  }
                  onChange={(event) =>
                    update(
                      "enabled",
                      event.target.checked
                    )
                  }
                />
                Enable automatic AI Trivia
              </label>

              <div style={grid}>
                {fields.map((field) => (
                  <label key={field.key} style={{
                    display: "grid",
                    gap: 8,
                    alignContent: "start",
                  }}>
                    <span>{field.label}</span>

                    <input
                      style={input}
                      type="number"
                      required
                      min={field.min}
                      max={field.max}
                      step={1}
                      value={
                        Number.isFinite(
                          form[field.key] as number
                        )
                          ? String(form[field.key])
                          : ""
                      }
                      onChange={(event) =>
                        update(
                          field.key,
                          event.target.valueAsNumber
                        )
                      }
                    />

                    {field.help && (
                      <span style={muted}>
                        {field.help}
                      </span>
                    )}
                  </label>
                ))}
              </div>

              <div>
                <h3>Sports coverage</h3>

                <div style={grid}>
                  {data.options.sports.map(
                    (sport) => (
                      <label
                        key={sport}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={
                            form.sports.includes(sport)
                          }
                          onChange={() =>
                            toggleSelection(
                              "sports",
                              sport
                            )
                          }
                        />
                        {sport}
                      </label>
                    )
                  )}
                </div>
              </div>

              <div>
                <h3>Difficulty levels</h3>

                <div style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 20,
                }}>
                  {data.options.difficulties.map(
                    (difficulty) => (
                      <label
                        key={difficulty}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={
                            form.difficulties.includes(
                              difficulty
                            )
                          }
                          onChange={() =>
                            toggleSelection(
                              "difficulties",
                              difficulty
                            )
                          }
                        />
                        {difficulty}
                      </label>
                    )
                  )}
                </div>
              </div>

              <label style={{
                display: "flex",
                gap: 10,
                alignItems: "center",
              }}>
                <input
                  type="checkbox"
                  checked={form.generateImages}
                  onChange={(event) =>
                    update(
                      "generateImages",
                      event.target.checked
                    )
                  }
                />
                Automatically prepare Trivia images
              </label>

              <div style={{
                background: "#10121b",
                borderRadius: 10,
                padding: 16,
              }}>
                <strong>Estimated daily workload</strong>

                <p style={muted}>
                  {estimatedQuestions} questions,
                  {" "}{estimatedText} text requests
                  and {estimatedImages} prepared images,
                  before retries.
                </p>

                <p style={muted}>
                  Estimated generative image API requests:
                  {" "}{estimatedProviderImages}.
                  Internal graphics do not consume
                  generative image API allowance.
                </p>

                <p style={muted}>
                  Image engine: {imageEngine?.mode ?? "Unknown"}.
                  {" "}Licensed photographs:
                  {" "}{imageEngine?.realImagesEnabled
                    ? "Enabled"
                    : "Disabled"}.
                  {" "}Text estimates include possible
                  visual verification requests.
                </p>

                {(
                  estimatedText >
                    form.maxTextRequestsPerDay ||
                  estimatedProviderImages >
                    form.maxImageRequestsPerDay
                ) && (
                  <p style={{ color: "#f5b82e" }}>
                    The planned workload exceeds the
                    configured daily request limits.
                    Some jobs may not complete.
                  </p>
                )}

                <p style={muted}>
                  Factual verification and duplicate
                  prevention are mandatory.
                  Timezone: {form.timezone}.
                </p>
              </div>

              {data.canManage && (
                <div style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 10,
                }}>
                  <button
                    type="submit"
                    disabled={!dirty || disabled}
                    style={{
                      ...button,
                      opacity: !dirty || disabled
                        ? 0.5
                        : 1,
                    }}
                  >
                    {saving
                      ? "Saving..."
                      : "Save Automation Settings"}
                  </button>

                  <button
                    type="button"
                    style={secondaryButton}
                    disabled={!dirty || disabled}
                    onClick={() =>
                      setForm(data.settings)
                    }
                  >
                    Reset Changes
                  </button>
                </div>
              )}
            </fieldset>
          </form>

          <div style={{
            ...panel,
            display: "grid",
            gap: 22,
          }}>
            <h2 style={{ margin: 0 }}>
              Daily AI usage
            </h2>

            <UsageMeter
              label="Text generation and verification"
              used={data.usage.textRequests}
              limit={
                data.settings.maxTextRequestsPerDay
              }
              successful={
                data.usage.successfulTextRequests
              }
            />

            <UsageMeter
              label="Generative image API requests"
              used={data.usage.imageRequests}
              limit={
                data.settings.maxImageRequestsPerDay
              }
              successful={
                data.usage.successfulImageRequests
              }
            />

            <span style={muted}>
              Usage date: {data.usage.usageDate}.
              Limits reset at midnight, Nigerian time.
              Failed requests also consume the
              daily request budget.
            </span>
          </div>

          <div style={panel}>
            <h2 style={{ marginTop: 0 }}>
              Generation history
            </h2>

            <div style={grid}>
              {[
                "PENDING",
                "RUNNING",
                "RETRY",
                "COMPLETED",
                "FAILED",
                "CANCELLED",
              ].map((status) => (
                <div key={status} style={{
                  background: "#10121b",
                  padding: 14,
                  borderRadius: 10,
                }}>
                  <span style={muted}>
                    {status}
                  </span>

                  <div style={{
                    fontSize: 23,
                    fontWeight: 700,
                    color: statusColor(status),
                  }}>
                    {statistics.get(status) ?? 0}
                  </div>
                </div>
              ))}
            </div>

            <label style={{
              display: "block",
              margin: "20px 0",
              maxWidth: 240,
            }}>
              <span style={muted}>
                Filter recent jobs
              </span>

              <select
                style={input}
                value={filter}
                onChange={(event) =>
                  setFilter(event.target.value)
                }
              >
                {[
                  "ALL",
                  "PENDING",
                  "RUNNING",
                  "RETRY",
                  "COMPLETED",
                  "FAILED",
                  "CANCELLED",
                ].map((status) => (
                  <option
                    key={status}
                    value={status}
                  >
                    {status}
                  </option>
                ))}
              </select>
            </label>

            {jobs.length === 0 ? (
              <p style={muted}>
                No matching generation jobs.
              </p>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  minWidth: 850,
                  fontSize: 13,
                }}>
                  <thead>
                    <tr>
                      {[
                        "Job",
                        "Format",
                        "Questions",
                        "Status",
                        "Stage",
                        "Attempts",
                        "Publication time",
                        "Error",
                      ].map((label) => (
                        <th key={label} style={{
                          textAlign: "left",
                          padding: 12,
                          borderBottom:
                            "1px solid #303447",
                        }}>
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>

                  <tbody>
                    {jobs.map((job) => (
                      <tr key={job.id}>
                        {[
                          `#${job.id}`,
                          job.format,
                          job.questionCount,
                          job.status,
                          job.stage,
                          `${job.attempts}/${job.maxAttempts}`,
                          formatDate(job.startsAt),
                          job.lastErrorCode ?? "—",
                        ].map((value, index) => (
                          <td
                            key={index}
                            style={{
                              padding: 12,
                              borderBottom:
                                "1px solid #303447",
                              color:
                                index === 3
                                  ? statusColor(
                                      job.status
                                    )
                                  : "#f5f6fa",
                            }}
                          >
                            {value}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <p style={muted}>
              Showing up to 100 recent generation jobs.
              Published content can be managed through
              the Single Questions and Multiple
              Questions tabs.
            </p>
          </div>
        </>
      )}
    </section>
  );
}
