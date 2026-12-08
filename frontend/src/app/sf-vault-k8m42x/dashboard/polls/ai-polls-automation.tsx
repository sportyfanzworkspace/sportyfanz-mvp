"use client";

import { apiFetch } from "@/lib/api";
import {
  useCallback,
  useEffect,
  useState,
} from "react";

type Settings = {
  enabled: boolean;
  scheduledPollsPerDay: number;
  breakingPollsPerDay: number;
  preMatchPollsPerDay: number;
  liveMatchPollsPerDay: number;
  postMatchPollsPerDay: number;
  publicationHours: number;
  pointsReward: number;
  generateImages: boolean;
  footballPriority: boolean;
  liveMatchPriority: boolean;
  sports: string[];
  timezone: string;
  maxTextRequestsPerDay: number;
  maxImageRequestsPerDay: number;
  revision: number;
};

type NumericField =
  | "scheduledPollsPerDay"
  | "breakingPollsPerDay"
  | "preMatchPollsPerDay"
  | "liveMatchPollsPerDay"
  | "postMatchPollsPerDay"
  | "maxTextRequestsPerDay"
  | "maxImageRequestsPerDay";

type BooleanField =
  | "enabled"
  | "generateImages"
  | "footballPriority"
  | "liveMatchPriority";

type HistoryRow = Record<
  string,
  string | number | boolean | null
>;

type DashboardData = {
  settings: Settings;
  usage: {
    usageDate: string;
    textRequests: number;
    imageRequests: number;
    textTokens: number;
    imageTokens: number;
    successfulTextRequests: number;
    successfulImageRequests: number;
  };
  statistics: {
    status: string;
    count: number;
  }[];
  publicationCounts: {
    category: string;
    count: number;
  }[];
  jobs: HistoryRow[];
  events: HistoryRow[];
  publications: HistoryRow[];
  verificationFailures: HistoryRow[];
  environmentEnabled: boolean;
  effectiveEnabled: boolean;
  canManage: boolean;
  imageEngine: {
    internalImagesEnabled: boolean;
    generativeImagesEnabled: boolean;
  };
  options: {
    sports: string[];
    limits: Record<string, number>;
  };
};

type HistoryTab =
  | "jobs"
  | "publications"
  | "events"
  | "verificationFailures";

const publicationFields: {
  key: NumericField;
  label: string;
  maximum: number;
}[] = [
  {
    key: "scheduledPollsPerDay",
    label: "Scheduled polls",
    maximum: 5,
  },
  {
    key: "breakingPollsPerDay",
    label: "Breaking news",
    maximum: 2,
  },
  {
    key: "preMatchPollsPerDay",
    label: "Pre-match polls",
    maximum: 3,
  },
  {
    key: "liveMatchPollsPerDay",
    label: "Live match polls",
    maximum: 3,
  },
  {
    key: "postMatchPollsPerDay",
    label: "Post-match polls",
    maximum: 3,
  },
];

const panel: React.CSSProperties = {
  background: "#171b28",
  border: "1px solid #303447",
  borderRadius: 12,
  padding: 18,
  minWidth: 0,
};

const button: React.CSSProperties = {
  border: 0,
  borderRadius: 8,
  padding: "10px 15px",
  background: "#f5b82e",
  color: "#171717",
  fontWeight: 700,
  cursor: "pointer",
};

const secondaryButton: React.CSSProperties = {
  ...button,
  background: "#242a3a",
  color: "#f5f6fa",
};

const fieldStyle: React.CSSProperties = {
  background: "#10121b",
  color: "#f5f6fa",
  border: "1px solid #303447",
  borderRadius: 8,
  padding: 9,
  width: 76,
};

const grid: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns:
    "repeat(auto-fit, minmax(min(100%, 180px), 1fr))",
  gap: 12,
};

const line: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: 10,
  marginBottom: 12,
};

const muted = "#a5acc1";

function totalCapacity(settings: Settings) {
  return publicationFields.reduce(
    (sum, field) => sum + settings[field.key],
    0
  );
}

function formatValue(
  value: HistoryRow[string] | undefined,
  key: string
) {
  if (value === null || value === undefined) {
    return "—";
  }

  if (
    key.endsWith("At") &&
    typeof value === "string"
  ) {
    const date = new Date(value);

    if (Number.isFinite(date.getTime())) {
      return date.toLocaleString("en-GB", {
        timeZone: "Africa/Lagos",
      });
    }
  }

  return String(value).replace(
    /_/g,
    " "
  );
}

const historyTabs: {
  key: HistoryTab;
  label: string;
  columns: [string, string][];
}[] = [
  {
    key: "jobs",
    label: "Generation jobs",
    columns: [
      ["id", "Job"],
      ["category", "Category"],
      ["sport", "Sport"],
      ["status", "Status"],
      ["stage", "Stage"],
      ["attempts", "Attempts"],
      ["startsAt", "Publication time"],
      ["pollId", "Poll ID"],
      ["lastErrorCode", "Last error"],
    ],
  },
  {
    key: "publications",
    label: "Publications",
    columns: [
      ["pollId", "Poll"],
      ["question", "Question"],
      ["category", "Category"],
      ["sport", "Sport"],
      ["source", "Source"],
      ["status", "Status"],
      ["publishedAt", "Published"],
      ["endsAt", "Deadline"],
    ],
  },
  {
    key: "events",
    label: "Event candidates",
    columns: [
      ["id", "Event"],
      ["category", "Category"],
      ["sport", "Sport"],
      ["eventType", "Event type"],
      ["status", "Status"],
      ["priority", "Priority"],
      ["detectedAt", "Detected"],
      ["expiresAt", "Expires"],
    ],
  },
  {
    key: "verificationFailures",
    label: "Verification failures",
    columns: [
      ["id", "Record"],
      ["jobId", "Job"],
      ["rejectionCode", "Reason"],
      ["verifierModel", "Verifier"],
      ["createdAt", "Recorded"],
    ],
  },
];

export default function AIPollsAutomation() {
  const [data, setData] =
    useState<DashboardData | null>(null);

  const [draft, setDraft] =
    useState<Settings | null>(null);

  const [loading, setLoading] =
    useState(true);

  const [saving, setSaving] =
    useState(false);

  const [error, setError] =
    useState("");

  const [notice, setNotice] =
    useState("");

  const [historyTab, setHistoryTab] =
    useState<HistoryTab>("jobs");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const response = await apiFetch(
        "/api/admin/polls/automation",
        { cache: "no-store" }
      );

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(
          result.error ||
          "Unable to load Polls automation."
        );
      }

      setData(result);
      setDraft(result.settings);

    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load automation."
      );

    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  function updateSetting<
    K extends keyof Settings
  >(key: K, value: Settings[K]) {
    setDraft(current =>
      current
        ? { ...current, [key]: value }
        : current
    );
    setNotice("");
  }

  function toggleSport(sport: string) {
    if (!draft) return;

    updateSetting(
      "sports",
      draft.sports.includes(sport)
        ? draft.sports.filter(
            item => item !== sport
          )
        : [...draft.sports, sport]
    );
  }

  async function saveSettings() {
    if (
      !data ||
      !draft ||
      !data.canManage ||
      saving
    ) return;

    setError("");
    setNotice("");

    if (!draft.sports.length) {
      setError(
        "Select at least one sport."
      );
      return;
    }

    if (totalCapacity(draft) > 16) {
      setError(
        "Daily capacity cannot exceed 16 polls."
      );
      return;
    }

    setSaving(true);

    try {
      const response = await apiFetch(
        "/api/admin/polls/automation",
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            expectedRevision: draft.revision,
            enabled: draft.enabled,
            scheduledPollsPerDay:
              draft.scheduledPollsPerDay,
            breakingPollsPerDay:
              draft.breakingPollsPerDay,
            preMatchPollsPerDay:
              draft.preMatchPollsPerDay,
            liveMatchPollsPerDay:
              draft.liveMatchPollsPerDay,
            postMatchPollsPerDay:
              draft.postMatchPollsPerDay,
            generateImages:
              draft.generateImages,
            footballPriority:
              draft.footballPriority,
            liveMatchPriority:
              draft.liveMatchPriority,
            sports: draft.sports,
            maxTextRequestsPerDay:
              draft.maxTextRequestsPerDay,
            maxImageRequestsPerDay:
              draft.maxImageRequestsPerDay,
          }),
        }
      );

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(
          result.error ||
          "Unable to save automation settings."
        );
      }

      setNotice(
        result.message ||
        "Automation settings saved."
      );

      await loadData();

    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to save settings."
      );

    } finally {
      setSaving(false);
    }
  }

  if (loading && !data) {
    return (
      <section style={panel}>
        Loading AI Polls automation...
      </section>
    );
  }

  if (!data || !draft) {
    return (
      <section style={panel}>
        <p role="alert">
          {error || "Automation unavailable."}
        </p>
        <button
          style={button}
          onClick={() => void loadData()}
        >
          Retry
        </button>
      </section>
    );
  }

  const disabled =
    !data.canManage || saving || loading;

  const dirty =
    JSON.stringify(draft) !==
    JSON.stringify(data.settings);

  const publishedToday =
    data.publicationCounts.reduce(
      (sum, item) => sum + item.count,
      0
    );

  const pendingJobs =
    data.statistics
      .filter(item =>
        ["PENDING", "RUNNING", "RETRY"]
          .includes(item.status)
      )
      .reduce(
        (sum, item) => sum + item.count,
        0
      );

  const failedJobs =
    data.statistics.find(
      item => item.status === "FAILED"
    )?.count ?? 0;

  const activeHistory =
    historyTabs.find(
      item => item.key === historyTab
    )!;

  function renderNumber(
    key: NumericField,
    label: string,
    maximum: number
  ) {
    return (
      <label key={key} style={line}>
        <span>{label}</span>
        <input
          type="number"
          min={0}
          max={maximum}
          step={1}
          value={draft![key]}
          disabled={disabled}
          style={fieldStyle}
          onChange={event => {
            const value =
              event.target.valueAsNumber;

            if (
              Number.isSafeInteger(value) &&
              value >= 0 &&
              value <= maximum
            ) {
              updateSetting(key, value);
            }
          }}
        />
      </label>
    );
  }

  function renderToggle(
    key: BooleanField,
    label: string,
    extraDisabled = false
  ) {
    return (
      <label key={key} style={line}>
        <span>{label}</span>
        <input
          type="checkbox"
          checked={draft![key]}
          disabled={disabled || extraDisabled}
          onChange={event =>
            updateSetting(
              key,
              event.target.checked
            )
          }
          style={{
            width: 18,
            height: 18,
            accentColor: "#f5b82e",
          }}
        />
      </label>
    );
  }

  function renderUsage(
    label: string,
    used: number,
    limit: number
  ) {
    const percentage =
      limit > 0
        ? Math.min(100, used / limit * 100)
        : used > 0 ? 100 : 0;

    return (
      <div style={{ marginBottom: 18 }}>
        <div style={line}>
          <span>{label}</span>
          <strong>{used} / {limit}</strong>
        </div>
        <div
          role="progressbar"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(percentage)}
          style={{
            height: 8,
            borderRadius: 8,
            background: "#303447",
            overflow: "hidden",
          }}
        >
          <div style={{
            height: "100%",
            width: `${percentage}%`,
            background:
              percentage >= 100
                ? "#ef7777"
                : "#f5b82e",
          }} />
        </div>
      </div>
    );
  }

  return (
    <section style={{
      display: "grid",
      gap: 16,
      marginBottom: 24,
      padding: "clamp(12px, 2vw, 24px)",
      background: "#10121B",
      color: "#f5f6fa",
      colorScheme: "dark",
      borderRadius: 12,
      boxSizing: "border-box",
      minWidth: 0,
    }}>
      <div style={line}>
        <div>
          <h2 style={{
            margin: "0 0 6px",
            color: "#f5f6fa",
          }}>
            AI Polls Automation
          </h2>
          <span style={{ color: muted }}>
            Independent automatic poll generation
          </span>
        </div>

        <button
          style={secondaryButton}
          disabled={loading || saving}
          onClick={() => {
            if (
              dirty &&
              !window.confirm(
                "Discard unsaved settings?"
              )
            ) return;

            void loadData();
          }}
        >
          {loading ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {error && (
        <div
          role="alert"
          style={{ ...panel, color: "#ff9999" }}
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          style={{ ...panel, color: "#64dba0" }}
        >
          {notice}
        </div>
      )}

      <div style={panel}>
        <div style={line}>
          <strong>Automation status</strong>
          <strong style={{
            color: data.effectiveEnabled
              ? "#64dba0"
              : "#f5b82e",
          }}>
            {data.effectiveEnabled
              ? "Enabled"
              : "Disabled"}
          </strong>
        </div>

        {!data.environmentEnabled && (
          <p style={{ color: muted }}>
            Automatic generation is disabled
            in the server environment.
          </p>
        )}

        {!data.canManage && (
          <p style={{ color: muted }}>
            Read-only access. Only a Super Admin
            can change automation settings.
          </p>
        )}

        {renderToggle(
          "enabled",
          "Enable automatic polls",
          !data.environmentEnabled &&
            !draft.enabled
        )}
      </div>

      <div style={grid}>
        {[
          ["Daily capacity", totalCapacity(data.settings)],
          ["Published today", publishedToday],
          ["Pending / running", pendingJobs],
          ["Failed today", failedJobs],
        ].map(([label, value]) => (
          <div key={label} style={panel}>
            <div style={{ color: muted }}>
              {label}
            </div>
            <strong style={{
              display: "block",
              fontSize: 28,
              marginTop: 8,
            }}>
              {value}
            </strong>
          </div>
        ))}
      </div>

      <div style={grid}>
        <div style={panel}>
          <h3>Publication settings</h3>

          {publicationFields.map(field =>
            renderNumber(
              field.key,
              field.label,
              Math.min(
                field.maximum,
                data.options.limits[field.key]
                  ?? field.maximum
              )
            )
          )}

          <div style={line}>
            <span>Configured daily capacity</span>
            <strong>
              {totalCapacity(draft)} / 16
            </strong>
          </div>

          <div style={line}>
            <span>Voting duration</span>
            <strong>
              {draft.publicationHours} hours
            </strong>
          </div>

          <div style={line}>
            <span>Registered vote reward</span>
            <strong>
              {draft.pointsReward} Fan Points
            </strong>
          </div>

          <p style={{ color: muted }}>
            Guest voting remains free and
            does not award Fan Points.
          </p>
        </div>

        <div style={panel}>
          <h3>AI resource monitoring</h3>

          <p style={{ color: muted }}>
            Usage date: {data.usage.usageDate}
            {" "}— Africa/Lagos
          </p>

          {renderUsage(
            "Text requests",
            data.usage.textRequests,
            data.settings.maxTextRequestsPerDay
          )}

          {renderUsage(
            "Image requests",
            data.usage.imageRequests,
            data.settings.maxImageRequestsPerDay
          )}

          {renderNumber(
            "maxTextRequestsPerDay",
            "Daily text allowance",
            40
          )}

          {renderNumber(
            "maxImageRequestsPerDay",
            "Daily image allowance",
            16
          )}

          <p style={{ color: muted }}>
            Successful text requests:{" "}
            {data.usage.successfulTextRequests}
          </p>

          <p style={{ color: muted }}>
            Successful image requests:{" "}
            {data.usage.successfulImageRequests}
          </p>
        </div>
      </div>

      <div style={panel}>
        <h3>Automation preferences</h3>

        {renderToggle(
          "generateImages",
          "Automatic poll images"
        )}

        {renderToggle(
          "footballPriority",
          "Football priority"
        )}

        {renderToggle(
          "liveMatchPriority",
          "Live match priority"
        )}

        <div style={line}>
          <span>Internal illustrations</span>
          <strong>
            {data.imageEngine.internalImagesEnabled
              ? "Available"
              : "Disabled"}
          </strong>
        </div>

        <div style={line}>
          <span>Generative images</span>
          <strong>
            {data.imageEngine.generativeImagesEnabled
              ? "Enabled"
              : "Disabled"}
          </strong>
        </div>
      </div>

      <div style={panel}>
        <div style={line}>
          <h3 style={{ margin: 0 }}>
            Sports coverage
          </h3>
          <span>
            {draft.sports.length} /{" "}
            {data.options.sports.length}
          </span>
        </div>

        <button
          style={{
            ...secondaryButton,
            marginBottom: 15,
          }}
          disabled={disabled}
          onClick={() =>
            updateSetting(
              "sports",
              [...data.options.sports]
            )
          }
        >
          Select all sports
        </button>

        <div style={grid}>
          {data.options.sports.map(sport => (
            <label
              key={sport}
              style={{
                display: "flex",
                gap: 8,
                alignItems: "center",
              }}
            >
              <input
                type="checkbox"
                checked={
                  draft.sports.includes(sport)
                }
                disabled={disabled}
                onChange={() => toggleSport(sport)}
                style={{
                  accentColor: "#f5b82e",
                }}
              />
              {sport}
            </label>
          ))}
        </div>
      </div>

      {data.canManage && (
        <div style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 10,
        }}>
          <button
            style={{
              ...button,
              opacity:
                disabled || !dirty ? 0.5 : 1,
            }}
            disabled={disabled || !dirty}
            onClick={() => void saveSettings()}
          >
            {saving
              ? "Saving..."
              : "Save Automation Settings"}
          </button>

          <button
            style={secondaryButton}
            disabled={disabled || !dirty}
            onClick={() => {
              setDraft(data.settings);
              setError("");
              setNotice("");
            }}
          >
            Reset changes
          </button>
        </div>
      )}

      <div style={panel}>
        <h3>Activity monitoring</h3>

        <p style={{ color: muted }}>
          All activity times are displayed
          in West Africa Time.
        </p>

        <div style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 8,
          marginBottom: 18,
        }}>
          {historyTabs.map(tab => (
            <button
              key={tab.key}
              style={
                historyTab === tab.key
                  ? button
                  : secondaryButton
              }
              aria-pressed={
                historyTab === tab.key
              }
              onClick={() =>
                setHistoryTab(tab.key)
              }
            >
              {tab.label}
            </button>
          ))}
        </div>

        {data[historyTab].length === 0 ? (
          <p style={{
            textAlign: "center",
            padding: 24,
            color: muted,
          }}>
            No {activeHistory.label.toLowerCase()}
            {" "}recorded yet.
          </p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{
              width: "100%",
              borderCollapse: "collapse",
              fontSize: 13,
            }}>
              <thead>
                <tr>
                  {activeHistory.columns.map(
                    ([key, label]) => (
                      <th
                        key={key}
                        style={{
                          padding: 10,
                          textAlign: "left",
                          whiteSpace: "nowrap",
                          color: muted,
                          borderBottom:
                            "1px solid #303447",
                        }}
                      >
                        {label}
                      </th>
                    )
                  )}
                </tr>
              </thead>
              <tbody>
                {data[historyTab].map(
                  (item, index) => (
                    <tr key={
                      String(item.id ?? index)
                    }>
                      {activeHistory.columns.map(
                        ([key]) => (
                          <td
                            key={key}
                            style={{
                              padding: 10,
                              minWidth:
                                key === "question"
                                  ? 220 : undefined,
                              borderBottom:
                                "1px solid #303447",
                              verticalAlign: "top",
                            }}
                          >
                            {formatValue(
                              item[key],
                              key
                            )}
                          </td>
                        )
                      )}
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
