"use client";

import {
  TriviaImageCredit,
} from "@/components/trivia/trivia-image-credit";

import { apiFetch } from "@/lib/api";

import {
  notifyPollVoteChanged,
  subscribeToPollChanges,
} from "@/lib/poll-synchronisation";

import PollCard, {
  type PublicPoll,
} from "@/components/polls/poll-card";
import PredictionInsights from "@/components/predictions/PredictionInsights";
import TriviaCountdown from "@/components/trivia/TriviaCountdown";
import { formatTriviaDuration } from "@/lib/trivia-duration";
import {
  createTriviaCountdownClock,
  getEffectiveTriviaSessionStatus,
  canSubmitTriviaAnswer,
  type TriviaCountdownFields,
  type TriviaCountdownClock,
  type TriviaSessionStatus,
  type TriviaCountdownSession,
} from "@/lib/trivia-countdown";
import Link from "next/link";

import {
  CheckCircle2,
  Loader2,
  Sparkles,
  Target,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

type Prediction = {
  id: number;
  homeScore: number;
  awayScore: number;
  pointsAwarded: number;
  status: string;
};

type PredictionMatch = {
  id: number;
  competition: string | null;
  venue: string | null;
  imageUrl: string | null;
  scheduledAt: string;
  status: string;
  maxScore?: number;
  sport: {
    id: number;
    name: string;
  } | null;
  homeTeam: {
    id: number;
    name: string;
    shortName: string | null;
    logoUrl: string | null;
  };
  awayTeam: {
    id: number;
    name: string;
    shortName: string | null;
    logoUrl: string | null;
  };
  prediction: Prediction | null;
};

type PredictionsResponse = {
  balance: number | null;
  matches: PredictionMatch[];
};


type FanPoll = PublicPoll;

type PollsResponse = {
  balance: number | null;
  totalPoints: number | null;
  polls: FanPoll[];
};

type TriviaImageAttribution =
  import("@/components/trivia/trivia-image-credit")
    .TriviaImageAttribution;

type TriviaParticipationMode =
  | "STANDARD"
  | "PERSONALISED";

function getTriviaQuestionKey(
  questionId: number,
  participationMode: TriviaParticipationMode = "STANDARD",
  quizId?: number
): string {
  if (participationMode === "PERSONALISED") {
    if (
      typeof quizId !== "number" ||
      !Number.isSafeInteger(quizId) ||
      quizId <= 0
    ) {
      throw new Error(
        "Personalised Trivia requires a quiz identifier."
      );
    }

    return `PERSONALISED:${quizId}:${questionId}`;
  }

  return `QUESTION:${questionId}`;
}

type TriviaOption = {
  value: "A" | "B" | "C" | "D";
  label: string;
};

type TriviaQuestion = Partial<TriviaCountdownFields> & {
  id: number;
  participationMode?: TriviaParticipationMode;
  activityType?: "SINGLE";
  questionCount?: number;
  previewTitle?: string;
  previewImageUrl?: string | null;
  previewImageAttribution?:
    TriviaImageAttribution | null;
  contentRevealed?: boolean;
  question: string;
  imageUrl: string | null;
  imageAttribution?: TriviaImageAttribution | null;
  options: TriviaOption[];
  pointsReward: number | null;
  attempted: boolean;
};

type TriviaResponse = {
  viewerUserId: number | null;
  success: boolean;
  serverNow: string;
  balance: number | null;
  totalPoints: number | null;
  roundSize: number;
  questions: TriviaQuestion[];
  attemptedCount: number;
};

type TriviaAnswerResponse = {
  participationMode?: TriviaParticipationMode;
  recovered?: boolean;
  feedbackAvailable?: boolean;
  viewerUserId: number | null;
  success: boolean;
  message: string;
  isCorrect: boolean;
  selectedOption: string;
  correctOption: string;
  correctAnswer: string;
  explanation: string | null;
  pointsAwarded: number;
  quizRewardSummary?: {
    maximumReward: number;
    earnedReward: number;
    correctAnswers: number;
    totalQuestions: number;
  } | null;
  balance: number;
  totalPoints: number;
  questionId: number;
  attemptId: number;
  sessionCompleted?: boolean;
  individualQuizQuestion?: boolean;
  sessionStatus?: TriviaSessionStatus;
  sessionExpiresAt?: string | null;
  serverNow?: string;
};

type TriviaSessionResponse = {
  participationMode?: TriviaParticipationMode;
  viewerUserId: number | null;
  status: TriviaSessionStatus;
  durationSeconds: number | null;
  session: TriviaCountdownSession | null;
  remainingSeconds: number;
  serverNow: string;
};

type LocalTriviaSession = TriviaCountdownFields & {
  clock: TriviaCountdownClock | null;
  serverTimestamp?: number;
};

type TriviaQuizSummary = TriviaCountdownFields & {
  id: number;
  participationMode?: TriviaParticipationMode;
  title: string;
  description: string | null;
  coverImageUrl: string | null;
  coverImageAttribution?: TriviaImageAttribution | null;
  startsAt: string | null;
  endsAt: string | null;
  questionCount: number;
  maxPoints: number | null;
  rewardMode?: "PROPORTIONAL" | "PER_QUESTION";
  timingMode?: "LEGACY_SHARED" | "INDIVIDUAL_QUESTION";
  questionDurationSeconds?: number | null;
  maximumAnsweringSeconds?: number;
  completedCount: number | null;
  earnedPoints: number | null;
  isCompleted: boolean | null;
};

type TriviaQuizzesResponse = {
  viewerUserId: number | null;
  success: boolean;
  serverNow: string;
  quizzes: TriviaQuizSummary[];
};

type TriviaQuizQuestion = TriviaQuestion & {
  resolved?: boolean;
  timedOut?: boolean;
  isNextQuestion?: boolean;
  questionOrder: number;
  imageUrl: string | null;
  earnedPoints: number | null;
};

type TriviaQuizDetailsResponse = {
  participationMode?: TriviaParticipationMode;
  viewerUserId: number | null;
  success: boolean;
  serverNow: string;
  quiz: TriviaCountdownFields & Pick<
    TriviaQuizSummary,
    | "id"
    | "title"
    | "description"
    | "coverImageUrl"
    | "coverImageAttribution"
    | "startsAt"
    | "endsAt"
    | "questionCount"
    | "maxPoints" | "rewardMode"
    | "timingMode"
    | "participationMode"
    | "questionDurationSeconds"
    | "maximumAnsweringSeconds"
  >;
  progress: {
    completedCount: number;
    earnedPoints: number;
    isCompleted: boolean;
    answeredCount?: number;
    correctAnswers?: number;
    incorrectAnswers?: number;
    timedOutCount?: number;
    resolvedCount?: number;
    totalQuestions?: number;
    nextQuestionId?: number | null;
    nextQuestionPosition?: number | null;
  } | null;
  questions: TriviaQuizQuestion[];
};

type ParticipateTab =
  | "predictions"
  | "polls"
  | "trivia";

function formatPoints(points: number) {
  return new Intl.NumberFormat("en-US").format(points);
}

function formatDate(date: string | null) {
  if (!date) return null;

  return new Date(date).toLocaleDateString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatMatchDate(date: string) {
  const value = new Date(date);

  return value.toLocaleDateString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatMatchTime(date: string) {
  const value = new Date(date);

  return value.toLocaleTimeString("en-NG", {
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function ParticipatePage() {
  const [activeTab, setActiveTab] =
    useState<ParticipateTab>("predictions");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedTab = params.get("tab");

    if (
      requestedTab === "predictions" ||
      requestedTab === "polls" ||
      requestedTab === "trivia"
    ) {
      setActiveTab(requestedTab);
    }
  }, []);

  /*
   * ============================================================
   * PARTICIPATION AUTHENTICATION
   * ============================================================
   */

  type ParticipationAuthStatus =
    "checking" | "authenticated" | "guest" | "error";

  const [participationAuth, setParticipationAuthState] =
    useState<ParticipationAuthStatus>("checking");

  const participationAuthRef =
    useRef<ParticipationAuthStatus>("checking");

  const participationUserIdRef =
    useRef<number | null>(null);

  const participationAuthEpoch = useRef(0);

  const [participationIdentityVersion,
    setParticipationIdentityVersion] = useState(0);

  function setParticipationAuth(
    status: ParticipationAuthStatus,
    userId: number | null = null
  ) {
    const nextUserId =
      status === "authenticated" ? userId : null;

    const changed =
      participationAuthRef.current !== status ||
      participationUserIdRef.current !== nextUserId;

    if (!changed) return;

    participationAuthRef.current = status;
    participationUserIdRef.current = nextUserId;
    participationAuthEpoch.current += 1;

    pollIdentityVersion.current += 1;
    pollRequestVersion.current += 1;
    pollLoadLock.current = false;
    pollRefreshPending.current = true;

    setPollsData(null);
    setSelectedPollOptions({});
    setPollsLoading(false);

    triviaStartLock.current = false;
    triviaSubmitLock.current = false;
    triviaQuizOpenLock.current = false;
    triviaRevealLock.current = false;
    triviaDataRevision.current += 1;

    setStartingTriviaKey(null);
    setTriviaSubmittingId(null);
    setSelectedTriviaQuizLoading(false);
    setOpeningTriviaQuizId(null);
    setTriviaLoading(false);
    setTriviaQuizzesLoading(false);

    localTriviaSessionsRef.current = {};
    triviaResultsRef.current = {};

    setLocalTriviaSessions({});
    setTriviaResults({});
    setTriviaAnswers({});
    setTriviaData(null);
    setTriviaQuizzes([]);
    setSelectedTriviaQuiz(null);
    setQuizQuestionIndex(0);

    setError("");
    setMessage("");

    setParticipationAuthState(status);

    setParticipationIdentityVersion(
      participationAuthEpoch.current
    );
  }

  useEffect(() => {
    let cancelled = false;
    let requestInProgress = false;

    async function checkParticipationAuth() {
      if (cancelled || requestInProgress) return;

      requestInProgress = true;

      const epoch = participationAuthEpoch.current;

      try {
        const response = await apiFetch("/api/auth/me", {
          cache: "no-store",
        });

        const data = await response.json();

        if (
          cancelled ||
          epoch !== participationAuthEpoch.current
        ) {
          return;
        }

        if (
          response.ok &&
          Number.isSafeInteger(data.user?.id) &&
          data.user.id > 0
        ) {
          setParticipationAuth(
            "authenticated",
            data.user.id
          );
        } else {
          setParticipationAuth(
            response.status === 401
              ? "guest"
              : "error"
          );
        }
      } catch {
        if (
          !cancelled &&
          epoch === participationAuthEpoch.current
        ) {
          setParticipationAuth("error");
        }
      } finally {
        requestInProgress = false;
      }
    }

    function revalidate() {
      if (document.visibilityState === "visible") {
        void checkParticipationAuth();
      }
    }

    void checkParticipationAuth();

    window.addEventListener("focus", revalidate);

    document.addEventListener(
      "visibilitychange",
      revalidate
    );

    const interval = window.setInterval(
      revalidate,
      15000
    );

    return () => {
      cancelled = true;

      window.clearInterval(interval);

      window.removeEventListener(
        "focus",
        revalidate
      );

      document.removeEventListener(
        "visibilitychange",
        revalidate
      );
    };
  }, []);

  /*
   * ============================================================
   * PREDICTIONS STATE
   * ============================================================
   */

  const [predictionsData, setPredictionsData] =
    useState<PredictionsResponse | null>(null);

  const [predictionsLoading, setPredictionsLoading] =
    useState(false);

  const [
    predictionSubmittingId,
    setPredictionSubmittingId,
  ] = useState<number | null>(null);

  const [predictionScores, setPredictionScores] =
    useState<
      Record<
        number,
        {
          homeScore: string;
          awayScore: string;
        }
      >
    >({});


/*
 * ============================================================
 * POLLS STATE
 * ============================================================
 */

    const [pollsData, setPollsData] =
       useState<PollsResponse | null>(null);

    const [pollsLoading, setPollsLoading] =
       useState(false);

    const [votingPollId, setVotingPollId] =
      useState<number | null>(null);

    const [selectedPollOptions, setSelectedPollOptions] =
      useState<Record<number, number>>({});

    const pollVoteLock = useRef(false);
    const pollLoadLock = useRef(false);
    const pollRequestVersion = useRef(0);
    const pollRefreshPending = useRef(false);
    const pollTabActive = useRef(false);
    const pollIdentityVersion = useRef(0);

    useEffect(() => {
      setSelectedPollOptions({});
    }, [participationAuth]);


      /*
 * ============================================================
 * TRIVIA STATE
 * ============================================================
 */

const [triviaData, setTriviaData] =
  useState<TriviaResponse | null>(null);

const [triviaLoading, setTriviaLoading] =
  useState(false);

const [triviaSubmittingId, setTriviaSubmittingId] =
  useState<string | null>(null);

const [triviaAnswers, setTriviaAnswers] =
  useState<Record<string, TriviaOption["value"]>>({});

const [triviaResults, setTriviaResults] =
  useState<Record<string, TriviaAnswerResponse>>({});

const triviaResultsRef =
  useRef<Record<string, TriviaAnswerResponse>>({});

/*
 * ============================================================
 * CONTINUOUS TRIVIA QUIZ STATE
 * ============================================================
 */

const [triviaQuizzes, setTriviaQuizzes] =
  useState<TriviaQuizSummary[]>([]);

const [triviaQuizzesLoading, setTriviaQuizzesLoading] =
  useState(false);

const [selectedTriviaQuiz, setSelectedTriviaQuiz] =
  useState<TriviaQuizDetailsResponse | null>(null);

const [selectedTriviaQuizLoading, setSelectedTriviaQuizLoading] =
  useState(false);

const [openingTriviaQuizId, setOpeningTriviaQuizId] =
  useState<number | null>(null);

const [quizQuestionIndex, setQuizQuestionIndex] =
  useState(0);

const [localTriviaSessions, setLocalTriviaSessions] =
  useState<Record<string, LocalTriviaSession>>({});

const localTriviaSessionsRef =
  useRef<Record<string, LocalTriviaSession>>({});

const triviaStartLock = useRef(false);
const triviaSubmitLock = useRef(false);
const triviaQuizOpenLock = useRef(false);
const triviaRevealLock = useRef(false);
const triviaDataRevision = useRef(0);

const [startingTriviaKey, setStartingTriviaKey] =
  useState<string | null>(null);

const [triviaClockNow, setTriviaClockNow] =
  useState(0);

useEffect(() => {
  if (activeTab !== "trivia") return;

  function tick() {
    setTriviaClockNow(performance.now());
  }

  tick();

  const interval = window.setInterval(tick, 250);

  window.addEventListener("focus", tick);
  document.addEventListener("visibilitychange", tick);

  return () => {
    window.clearInterval(interval);
    window.removeEventListener("focus", tick);
    document.removeEventListener("visibilitychange", tick);
  };
}, [activeTab]);

useEffect(() => {
  if (participationAuth !== "authenticated") {
    localTriviaSessionsRef.current = {};
    setLocalTriviaSessions({});
  }
}, [participationAuth]);

function validateTriviaResponseIdentity(
  result: unknown,
  requestEpoch: number
): boolean {
  if (
    requestEpoch !== participationAuthEpoch.current
  ) {
    return false;
  }

  if (
    !result ||
    typeof result !== "object"
  ) {
    return false;
  }

  const data = result as Record<string, unknown>;

  if (data.code === "TRIVIA_IDENTITY_CHANGED") {
    setParticipationAuth("checking");
    window.dispatchEvent(new Event("focus"));
    return false;
  }

  // Error responses are handled by the request handlers.
  if (data.success !== true) {
    return true;
  }

  const status = participationAuthRef.current;

  if (
    status !== "authenticated" &&
    status !== "guest"
  ) {
    return false;
  }

  const expectedViewer =
    status === "authenticated"
      ? participationUserIdRef.current
      : null;

  if (data.viewerUserId !== expectedViewer) {
    setParticipationAuth("checking");
    window.dispatchEvent(new Event("focus"));
    return false;
  }

  return true;
}

function saveTriviaSession(
  key: string,
  fields: Partial<TriviaCountdownFields>,
  serverNow: string,
  capturedAt: number,
  publicationEndsAt?: string | null
) {
  const previous = localTriviaSessionsRef.current[key];

  const serverTimestamp = Date.parse(serverNow);

  if (!Number.isFinite(serverTimestamp)) {
    return;
  }

  if (
    previous?.serverTimestamp !== undefined &&
    serverTimestamp < previous.serverTimestamp
  ) {
    return;
  }

  let clock = fields.session
    ? createTriviaCountdownClock(
        serverNow,
        fields.session.expiresAt,
        capturedAt,
        publicationEndsAt,
        fields.remainingSeconds
      )
    : null;

  // Never allow a stale response to restart or extend
  // an existing countdown.
  if (previous?.session) {
    if (!fields.session) return;

    if (previous.session.id !== fields.session.id) {
      return;
    }

    if (
      previous.sessionStatus === "COMPLETED" ||
      previous.sessionStatus === "EXPIRED" ||
      previous.sessionStatus === "CLOSED"
    ) {
      return;
    }

    if (previous.clock && clock) {
      const previousDeadline =
        previous.clock.capturedAt +
        previous.clock.remainingMilliseconds;

      const incomingDeadline =
        clock.capturedAt +
        clock.remainingMilliseconds;

      if (incomingDeadline > previousDeadline) {
        clock = previous.clock;
      }
    }
  }

  const next: LocalTriviaSession = {
    durationSeconds: fields.durationSeconds ?? null,
    sessionStatus: fields.sessionStatus ?? null,
    session: fields.session ?? null,
    remainingSeconds: fields.remainingSeconds ?? null,
    clock,
    serverTimestamp,
  };

  const updated = {
    ...localTriviaSessionsRef.current,
    [key]: next,
  };

  localTriviaSessionsRef.current = updated;
  setLocalTriviaSessions(updated);
}

function recoverSingleSessions(data: TriviaResponse) {
  const capturedAt = performance.now();

  for (const question of data.questions) {
    saveTriviaSession(
      `QUESTION:${question.id}`,
      question,
      data.serverNow,
      capturedAt
    );
  }
}

function recoverQuizSessions(data: TriviaQuizzesResponse) {
  const capturedAt = performance.now();

  for (const quiz of data.quizzes) {
    if (quiz.timingMode === "INDIVIDUAL_QUESTION") {
      continue;
    }

    saveTriviaSession(
      `QUIZ:${quiz.id}`,
      quiz,
      data.serverNow,
      capturedAt,
      quiz.endsAt
    );
  }
}

function recoverIndividualQuizSessions(
  data: TriviaQuizDetailsResponse
) {
  if (
    data.quiz.timingMode !== "INDIVIDUAL_QUESTION" ||
    participationAuthRef.current !== "authenticated"
  ) {
    return;
  }

  const capturedAt = performance.now();

  for (const question of data.questions) {
    saveTriviaSession(
      getTriviaQuestionKey(
        question.id,
        data.quiz.participationMode ?? "STANDARD",
        data.quiz.id
      ),
      {
        durationSeconds:
          question.durationSeconds ??
          data.quiz.questionDurationSeconds ??
          null,
        sessionStatus:
          question.sessionStatus ?? null,
        session: question.session ?? null,
        remainingSeconds:
          question.remainingSeconds ?? null,
      },
      data.serverNow,
      capturedAt,
      data.quiz.endsAt
    );
  }
}

function getTriviaActivityKey(
  questionId: number,
  quizContext: TriviaQuizDetailsResponse | null =
    selectedTriviaQuiz
) {
  if (
    quizContext?.questions.some(
      (question) => question.id === questionId
    )
  ) {
    if (
      quizContext.quiz.timingMode ===
      "INDIVIDUAL_QUESTION"
    ) {
      return getTriviaQuestionKey(
        questionId,
        quizContext.quiz.participationMode ??
          "STANDARD",
        quizContext.quiz.id
      );
    }

    return `QUIZ:${quizContext.quiz.id}`;
  }

  return getTriviaQuestionKey(questionId);
}

function getTriviaActivity(
  key: string,
  fallback?: Partial<TriviaCountdownFields>
): LocalTriviaSession {
  const activity = localTriviaSessions[key] ?? {
    durationSeconds: fallback?.durationSeconds ?? null,
    sessionStatus: fallback?.sessionStatus ?? null,
    session: fallback?.session ?? null,
    remainingSeconds: fallback?.remainingSeconds ?? null,
    clock: null,
  };

  if (participationAuth !== "authenticated") {
    return {
      durationSeconds: activity.durationSeconds,
      sessionStatus: null,
      session: null,
      remainingSeconds: null,
      clock: null,
    };
  }

  return {
    ...activity,
    sessionStatus: getEffectiveTriviaSessionStatus(
      activity.sessionStatus,
      activity.clock,
      triviaClockNow
    ),
  };
}

function isTriviaSubmissionBlocked(key: string) {
  if (participationAuth === "guest") {
    return false;
  }

  if (participationAuth !== "authenticated") {
    return true;
  }

  const activity = localTriviaSessions[key];

  return !canSubmitTriviaAnswer(
    activity?.sessionStatus ?? null,
    activity?.clock ?? null,
    triviaClockNow
  );
}

async function startTriviaActivity(
  kind: "QUESTION" | "QUIZ",
  id: number,
  parentQuizId?: number,
  participationMode: TriviaParticipationMode =
    "STANDARD"
) {
  if (participationAuthRef.current === "guest") {
    setParticipationPrompt("trivia");
    return;
  }

  if (participationAuthRef.current !== "authenticated") {
    setError("Unable to verify your sign-in status.");
    return;
  }

  if (
    triviaStartLock.current ||
    triviaSubmitLock.current
  ) {
    return;
  }

  triviaStartLock.current = true;

  const key = kind === "QUESTION"
    ? getTriviaQuestionKey(
        id,
        participationMode,
        parentQuizId
      )
    : `QUIZ:${id}`;

  setStartingTriviaKey(key);
  setError("");

  const requestEpoch =
    participationAuthEpoch.current;

  try {
    const response = await apiFetch(
      parentQuizId !== undefined
        ? "/api/trivia/quiz-question-session"
        : "/api/trivia/session",
      {
        method: "POST",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
        "X-Trivia-Viewer": String(participationUserIdRef.current),
        },
        body: JSON.stringify(
          parentQuizId !== undefined
            ? {
                quizId: parentQuizId,
                questionId: id,
                participationMode,
              }
            : kind === "QUESTION"
              ? { questionId: id }
              : { quizId: id }
        ),
      }
    );

    const result = await response.json();

    if (
      requestEpoch !== participationAuthEpoch.current
    ) {
      return;
    }

    if (
      !validateTriviaResponseIdentity(
        result,
        requestEpoch
      )
    ) {
      return;
    }

    if (response.status === 401) {
      setParticipationAuth("guest");
      setParticipationPrompt("trivia");
      return;
    }

    if (!response.ok) {
      throw new Error(
        result.error || "Unable to start Trivia."
      );
    }

    const data = result as TriviaSessionResponse;

    if (
      (data.participationMode ?? "STANDARD") !==
      participationMode
    ) {
      throw new Error(
        "Trivia participation mode changed. Please reopen the quiz."
      );
    }

    if (
      participationMode === "PERSONALISED" &&
      (
        result.quizId !== parentQuizId ||
        result.questionId !== id ||
        data.session?.questionId !== id
      )
    ) {
      throw new Error(
        "Invalid personalised Trivia session."
      );
    }

    saveTriviaSession(
      key,
      {
        durationSeconds: data.durationSeconds,
        sessionStatus: data.status,
        session: data.session,
        remainingSeconds: data.remainingSeconds,
      },
      data.serverNow,
      performance.now()
    );

    if (
      data.status === "EXPIRED" ||
      data.status === "CLOSED"
    ) {
      setError(
        data.status === "EXPIRED"
          ? "Time is up! This countdown has expired."
          : "This Trivia activity is closed."
      );
    }

    return data;
  } catch (err) {
    if (
      requestEpoch !== participationAuthEpoch.current
    ) {
      return;
    }

    setError(
      err instanceof Error
        ? err.message
        : "Unable to start Trivia."
    );
  } finally {
    if (
      requestEpoch === participationAuthEpoch.current
    ) {
      triviaStartLock.current = false;
      setStartingTriviaKey(null);
    }
  }
}

function renderTriviaCountdown(
  kind: "QUESTION" | "QUIZ",
  id: number,
  fallback: Partial<TriviaCountdownFields>,
  completed = false,
  participationMode: TriviaParticipationMode =
    "STANDARD",
  parentQuizId?: number
) {
  const key = kind === "QUESTION"
    ? getTriviaQuestionKey(
        id,
        participationMode,
        parentQuizId
      )
    : `QUIZ:${id}`;
  const activity = getTriviaActivity(key, fallback);

  const status = completed
    ? "COMPLETED"
    : participationAuth === "guest"
      ? null
      : activity.sessionStatus;

  return (
    <div className="sf-trivia-timing-controls">
      <div className="sf-trivia-compact-timer">
        <TriviaCountdown
          status={status}
          durationSeconds={activity.durationSeconds}
          clock={activity.clock}
        />
      </div>


    </div>
  );
}

  /*
   * ============================================================
   * GLOBAL UI STATE
   * ============================================================
   */

  const [
    failedTriviaPreviewImages,
    setFailedTriviaPreviewImages,
  ] = useState<Record<string, boolean>>({});

  const [guestTriviaReveals, setGuestTriviaReveals] =
    useState<Record<number, boolean>>({});

  useEffect(() => {
    setGuestTriviaReveals({});
  }, [participationIdentityVersion, participationAuth]);

  const [error, setError] = useState("");

  const [message, setMessage] = useState("");

  const [participationPrompt, setParticipationPrompt] =
    useState<"prediction" | "trivia" | null>(null);

  const participationDialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!participationPrompt) return;

    const previouslyFocused = document.activeElement;

    const dialog = participationDialogRef.current;
    const controls = dialog?.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled])'
    );

    controls?.[0]?.focus();

    function handleDialogKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setParticipationPrompt(null);
        return;
      }

      if (event.key !== "Tab") return;

      const focusable = Array.from(
        participationDialogRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled])'
        ) ?? []
      );

      if (!focusable.length) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        document.activeElement === last
      ) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleDialogKeyDown);

    return () => {
      document.removeEventListener("keydown", handleDialogKeyDown);

      if (previouslyFocused instanceof HTMLElement) {
        previouslyFocused.focus();
      }
    };
  }, [participationPrompt]);


  /*
   * ============================================================
   * LOAD PREDICTIONS
   * ============================================================
   */

  async function loadPredictions() {
    try {
      setPredictionsLoading(true);
      setError("");

      const response = await apiFetch("/api/predictions", {
        cache: "no-store",
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.error || "Failed to load predictions"
        );
      }

      setPredictionsData(result);

      const initialScores: Record<
        number,
        {
          homeScore: string;
          awayScore: string;
        }
      > = {};

      for (const match of result.matches ?? []) {
        if (match.prediction) {
          initialScores[match.id] = {
            homeScore: String(
              match.prediction.homeScore
            ),
            awayScore: String(
              match.prediction.awayScore
            ),
          };
        } else {
          initialScores[match.id] = {
            homeScore: "",
            awayScore: "",
          };
        }
      }

      setPredictionScores(initialScores);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to load predictions"
      );
    } finally {
      setPredictionsLoading(false);
    }
  }


/*
 * ============================================================
 * LOAD POLLS
 * ============================================================
 */

async function loadPolls(
  afterVote = false,
  background = false
) {
  if (!pollTabActive.current) return;

  if (
    participationAuthRef.current !== "guest" &&
    participationAuthRef.current !== "authenticated"
  ) {
    return;
  }

  if (
    pollLoadLock.current ||
    (pollVoteLock.current && !afterVote)
  ) {
    pollRefreshPending.current = true;
    return;
  }

  pollLoadLock.current = true;
  pollRefreshPending.current = false;

  const version = ++pollRequestVersion.current;
  const identity = pollIdentityVersion.current;
  const authEpoch = participationAuthEpoch.current;

  const isCurrent = () =>
    pollTabActive.current &&
    version === pollRequestVersion.current &&
    identity === pollIdentityVersion.current &&
    authEpoch === participationAuthEpoch.current;

  try {
    if (!background) {
      setPollsLoading(true);
      setError("");
    }

    const response = await apiFetch("/api/polls", {
      cache: "no-store",
    });

    const result = await response.json();

    if (!isCurrent()) return;

    if (
      !response.ok ||
      result.success !== true ||
      !Array.isArray(result.polls)
    ) {
      throw new Error(
        result.error || "Failed to load polls."
      );
    }

    const authenticated =
      typeof result.balance === "number" &&
      Number.isFinite(result.balance);

    if (
      authenticated !==
      (participationAuthRef.current === "authenticated")
    ) {
      setPollsData(null);
      setParticipationAuth("checking");
      return;
    }

    setError("");
    setPollsData(result);
  } catch (err) {
    if (isCurrent() && !background) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to load polls."
      );
    }
  } finally {
    if (isCurrent()) {
      pollLoadLock.current = false;
      setPollsLoading(false);

      if (
        pollRefreshPending.current &&
        !pollVoteLock.current
      ) {
        void loadPolls(false, true);
      }
    }
  }
}


/*
 * ============================================================
 * LOAD CONTINUOUS TRIVIA QUIZZES
 * ============================================================
 */

function getQuizCatalogueStatus(
  quiz: TriviaQuizSummary
) {
  if (participationAuth !== "authenticated") {
    return null;
  }

  if (quiz.isCompleted) {
    return "COMPLETED";
  }

  if (
    quiz.timingMode === "INDIVIDUAL_QUESTION"
  ) {
    if (
      quiz.endsAt &&
      Date.parse(quiz.endsAt) <= Date.now()
    ) {
      return "CLOSED";
    }

    return quiz.sessionStatus;
  }

  return getTriviaActivity(
    `QUIZ:${quiz.id}`,
    quiz
  ).sessionStatus;
}

async function loadTriviaQuizzes() {
  const requestEpoch =
    participationAuthEpoch.current;

  try {
    setTriviaQuizzesLoading(true);
    setError("");

    const response = await apiFetch("/api/trivia/quizzes", {
      cache: "no-store",
    });

    const result = await response.json();

    if (
      requestEpoch !== participationAuthEpoch.current
    ) {
      return;
    }

    if (
      !validateTriviaResponseIdentity(
        result,
        requestEpoch
      )
    ) {
      return;
    }

    if (!response.ok) {
      throw new Error(
        result.error || "Unable to load Trivia quizzes."
      );
    }

    const data = result as TriviaQuizzesResponse;
    recoverQuizSessions(data);
    setTriviaQuizzes(data.quizzes);
  } catch (err) {
    if (
      requestEpoch !== participationAuthEpoch.current
    ) {
      return;
    }

    setError(
      err instanceof Error
        ? err.message
        : "Unable to load Trivia quizzes."
    );
  } finally {
    if (
      requestEpoch === participationAuthEpoch.current
    ) {
      setTriviaQuizzesLoading(false);
    }
  }
}

/*
 * ============================================================
 * OPEN A CONTINUOUS TRIVIA QUIZ
 * ============================================================
 */

async function fetchTriviaQuizDetails(
  quizId: number,
  requestEpoch: number
): Promise<TriviaQuizDetailsResponse | null> {
  const response = await apiFetch(
    `/api/trivia/quizzes/${quizId}`,
    { cache: "no-store" }
  );

  const result = await response.json();

  if (
    requestEpoch !== participationAuthEpoch.current
  ) {
    return null;
  }

  if (
    !validateTriviaResponseIdentity(
      result,
      requestEpoch
    )
  ) {
    return null;
  }

  if (response.status === 401) {
    setParticipationAuth("guest");
    setParticipationPrompt("trivia");
    return null;
  }

  if (!response.ok) {
    throw new Error(
      result.error || "Unable to load this Trivia quiz."
    );
  }

  const data = result as TriviaQuizDetailsResponse;

  if (
    data.success !== true ||
    data.quiz?.id !== quizId ||
    !Array.isArray(data.questions)
  ) {
    throw new Error(
      "Unable to verify the requested Trivia quiz."
    );
  }

  if (
    (data.participationMode ?? "STANDARD") !==
    (data.quiz.participationMode ?? "STANDARD")
  ) {
    throw new Error(
      "Invalid Trivia participation mode."
    );
  }

  if (
    data.quiz.participationMode === "PERSONALISED" &&
    (
      participationAuthRef.current !== "authenticated" ||
      data.quiz.timingMode !== "INDIVIDUAL_QUESTION" ||
      data.questions.length !== data.quiz.questionCount ||
      !data.progress
    )
  ) {
    throw new Error(
      "Invalid personalised Trivia assignment."
    );
  }

  recoverIndividualQuizSessions(data);

  return data;
}

async function activateNextQuizQuestion(
  data: TriviaQuizDetailsResponse,
  requestEpoch: number
): Promise<TriviaQuizDetailsResponse | null> {
  if (
    participationAuthRef.current !== "authenticated" ||
    data.quiz.timingMode !== "INDIVIDUAL_QUESTION"
  ) {
    return data;
  }

  if (data.progress?.isCompleted) {
    return data;
  }

  const nextQuestionId =
    data.progress?.nextQuestionId;

  if (!nextQuestionId) {
    throw new Error(
      "Unable to identify the next Trivia question."
    );
  }

  const nextQuestion = data.questions.find(
    (question) => question.id === nextQuestionId
  );

  if (!nextQuestion) {
    throw new Error(
      "The next Trivia question is unavailable."
    );
  }

  // Resume an existing active session without
  // creating or restarting its countdown.
  const existingActivity =
    localTriviaSessionsRef.current[
      getTriviaQuestionKey(
        nextQuestionId,
        data.quiz.participationMode ?? "STANDARD",
        data.quiz.id
      )
    ];

  if (
    nextQuestion.contentRevealed &&
    nextQuestion.sessionStatus === "ACTIVE" &&
    canSubmitTriviaAnswer(
      existingActivity?.sessionStatus ?? null,
      existingActivity?.clock ?? null,
      performance.now()
    )
  ) {
    return data;
  }

  if (
    nextQuestion.sessionStatus === "ACTIVE" &&
    existingActivity &&
    !canSubmitTriviaAnswer(
      existingActivity.sessionStatus,
      existingActivity.clock,
      performance.now()
    )
  ) {
    return await fetchTriviaQuizDetails(
      data.quiz.id,
      requestEpoch
    );
  }

  await startTriviaActivity(
    "QUESTION",
    nextQuestionId,
    data.quiz.id,
    data.quiz.participationMode ?? "STANDARD"
  );

  if (
    requestEpoch !== participationAuthEpoch.current ||
    participationAuthRef.current !== "authenticated"
  ) {
    return null;
  }

  // Recover server state after either successful activation
  // or a lost activation response. Never restart the timer.
  const recovered = await fetchTriviaQuizDetails(
    data.quiz.id,
    requestEpoch
  );

  if (
    recovered &&
    (
      recovered.progress?.isCompleted ||
      recovered.progress?.nextQuestionId !== nextQuestionId ||
      recovered.questions.some(
        (question) =>
          question.id === nextQuestionId &&
          question.contentRevealed &&
          question.sessionStatus === "ACTIVE"
      )
    )
  ) {
    setError("");
  }

  return recovered;
}

const autoAdvanceQuestion =
  selectedTriviaQuiz?.questions[quizQuestionIndex];

const autoAdvanceAnswerKey =
  selectedTriviaQuiz && autoAdvanceQuestion
    ? getTriviaQuestionKey(
        autoAdvanceQuestion.id,
        selectedTriviaQuiz.quiz.participationMode ?? "STANDARD",
        selectedTriviaQuiz.quiz.id
      )
    : null;

const autoAdvanceExpired =
  Boolean(
    selectedTriviaQuiz &&
    autoAdvanceQuestion &&
    selectedTriviaQuiz.quiz.timingMode === "INDIVIDUAL_QUESTION" &&
    !autoAdvanceQuestion.attempted &&
    (
      autoAdvanceQuestion.timedOut ||
      getTriviaActivity(
        getTriviaActivityKey(
          autoAdvanceQuestion.id,
          selectedTriviaQuiz
        ),
        autoAdvanceQuestion
      ).sessionStatus === "EXPIRED"
    )
  );

const autoAdvanceReady =
  activeTab === "trivia" &&
  participationAuth === "authenticated" &&
  Boolean(selectedTriviaQuiz && autoAdvanceQuestion) &&
  !selectedTriviaQuizLoading &&
  triviaSubmittingId === null &&
  startingTriviaKey === null &&
  (
    Boolean(
      autoAdvanceAnswerKey &&
      triviaResults[autoAdvanceAnswerKey]
    ) ||
    autoAdvanceExpired
  );

const autoAdvanceQuizId =
  selectedTriviaQuiz?.quiz.id ?? null;

const autoAdvanceQuestionId =
  autoAdvanceQuestion?.id ?? null;

const [quizReviewFinished, setQuizReviewFinished] =
  useState(false);

useEffect(() => {
  if (
    !autoAdvanceReady ||
    autoAdvanceQuizId === null ||
    autoAdvanceQuestionId === null ||
    !selectedTriviaQuiz
  ) {
    return;
  }

  const requestEpoch = participationAuthEpoch.current;
  const quiz = selectedTriviaQuiz;
  const questionIndex = quizQuestionIndex;
  let cancelled = false;

  setQuizReviewFinished(false);

  const timeout = window.setTimeout(() => {
    if (
      cancelled ||
      requestEpoch !== participationAuthEpoch.current ||
      participationAuthRef.current !== "authenticated" ||
      triviaSubmitLock.current ||
      triviaStartLock.current ||
      triviaQuizOpenLock.current ||
      triviaRevealLock.current
    ) {
      return;
    }

    setQuizReviewFinished(true);

    if (quiz.quiz.timingMode === "INDIVIDUAL_QUESTION") {
      void continueIndividualQuiz(quiz.quiz.id);
      return;
    }

    const nextIndex = quiz.questions.findIndex(
      (item, index) =>
        index > questionIndex && !item.attempted
    );

    const firstUnansweredIndex = quiz.questions.findIndex(
      (item) => !item.attempted
    );

    setQuizQuestionIndex(
      nextIndex >= 0
        ? nextIndex
        : firstUnansweredIndex >= 0
          ? firstUnansweredIndex
          : quiz.questions.length
    );
  }, 5000);

  return () => {
    cancelled = true;
    window.clearTimeout(timeout);
  };
}, [
  autoAdvanceReady,
  autoAdvanceQuizId,
  autoAdvanceQuestionId,
  participationIdentityVersion,
]);

async function continueIndividualQuiz(
  quizId: number
) {
  if (
    triviaStartLock.current ||
    triviaSubmitLock.current ||
    selectedTriviaQuizLoading
  ) {
    return;
  }

  await openTriviaQuiz(quizId, true);
}

async function openTriviaQuiz(
  quizId: number,
  activateSession = false,
) {
  if (
    triviaQuizOpenLock.current ||
    triviaRevealLock.current ||
    triviaStartLock.current ||
    triviaSubmitLock.current ||
    (
      participationAuthRef.current !== "authenticated" &&
      participationAuthRef.current !== "guest"
    )
  ) {
    return;
  }

  triviaQuizOpenLock.current = true;
  triviaDataRevision.current += 1;

  const requestEpoch =
    participationAuthEpoch.current;

  try {
    setSelectedTriviaQuizLoading(true);
    setOpeningTriviaQuizId(quizId);
    setError("");
    setMessage("");

    let data = await fetchTriviaQuizDetails(
      quizId,
      requestEpoch
    );

    if (
      requestEpoch !== participationAuthEpoch.current ||
      !data
    ) {
      return;
    }

    if (
      activateSession &&
      participationAuthRef.current === "authenticated" &&
      data.quiz.timingMode === "INDIVIDUAL_QUESTION"
    ) {
      const activated = await activateNextQuizQuestion(
        data,
        requestEpoch
      );

      if (
        requestEpoch !== participationAuthEpoch.current ||
        !activated
      ) {
        return;
      }

      data = activated;
    }

    if (
      data.quiz.timingMode !== "INDIVIDUAL_QUESTION"
    ) {
      saveTriviaSession(
        `QUIZ:${data.quiz.id}`,
        data.quiz,
        data.serverNow,
        performance.now(),
        data.quiz.endsAt
      );
    }

    if (
      activateSession &&
      participationAuthRef.current === "authenticated" &&
      data.quiz.timingMode !== "INDIVIDUAL_QUESTION" &&
      data.quiz.sessionStatus === "NOT_STARTED"
    ) {
      const started = await startTriviaActivity(
        "QUIZ",
        quizId
      );

      if (
        requestEpoch !== participationAuthEpoch.current ||
        !started
      ) {
        return;
      }

      if (
        started.status !== "ACTIVE" &&
        started.status !== "UNTIMED" &&
        started.status !== "COMPLETED"
      ) {
        return;
      }

      data.quiz = {
        ...data.quiz,
        durationSeconds: started.durationSeconds,
        sessionStatus: started.status,
        session: started.session,
        remainingSeconds: started.remainingSeconds,
      };
    }

    setSelectedTriviaQuiz(data);

    const firstUnansweredIndex =
      data.quiz.timingMode === "INDIVIDUAL_QUESTION" &&
      participationAuthRef.current === "authenticated"
        ? data.questions.findIndex(
            (question) =>
              question.id === data.progress?.nextQuestionId
          )
        : data.questions.findIndex(
            (question) => !question.attempted
          );

    setQuizQuestionIndex(
      firstUnansweredIndex >= 0
        ? firstUnansweredIndex
        : data.questions.length
    );

  } catch (err) {
    if (
      requestEpoch !== participationAuthEpoch.current
    ) {
      return;
    }

    setError(
      err instanceof Error
        ? err.message
        : "Unable to open this Trivia quiz."
    );
  } finally {
    if (
      requestEpoch === participationAuthEpoch.current
    ) {
      triviaQuizOpenLock.current = false;
      triviaDataRevision.current += 1;
      setSelectedTriviaQuizLoading(false);
      setOpeningTriviaQuizId(null);
    }
  }
}

/*
 * ============================================================
 * LOAD TRIVIA
 * ============================================================
 */

async function revealSingleTrivia(questionId: number) {
  if (
    triviaRevealLock.current ||
    triviaQuizOpenLock.current ||
    triviaStartLock.current ||
    triviaSubmitLock.current
  ) {
    return;
  }

  if (participationAuthRef.current === "guest") {
    setGuestTriviaReveals((current) => ({
      ...current,
      [questionId]: true,
    }));
    return;
  }

  if (
    participationAuthRef.current !== "authenticated" ||
    triviaStartLock.current
  ) {
    return;
  }

  const requestEpoch = participationAuthEpoch.current;

  triviaRevealLock.current = true;
  triviaDataRevision.current += 1;

  try {
  const started = await startTriviaActivity(
    "QUESTION",
    questionId
  );

  if (
    requestEpoch !== participationAuthEpoch.current ||
    participationAuthRef.current !== "authenticated"
  ) {
    return;
  }

  if (
    started &&
    !["ACTIVE", "UNTIMED"].includes(started.status)
  ) {
    return;
  }

  // A missing activation response does not prove that
  // the backend failed to create the session.
  // Retrieve authoritative question state before retrying.

  {
    const response = await apiFetch(
      "/api/trivia?presentation=card",
      { cache: "no-store" }
    );

    const result = await response.json();

    if (
      requestEpoch !== participationAuthEpoch.current ||
      !validateTriviaResponseIdentity(result, requestEpoch)
    ) {
      return;
    }

    if (response.status === 401) {
      setParticipationAuth("guest");
      setParticipationPrompt("trivia");
      return;
    }

    if (!response.ok) {
      throw new Error(
        result.error || "Unable to reveal this question."
      );
    }

    const incoming = result as TriviaResponse;
    recoverSingleSessions(incoming);

    const revealed = incoming.questions.find(
      (item) => item.id === questionId
    );

    if (!revealed) {
      throw new Error(
        "This Trivia question is no longer available."
      );
    }

    if (!revealed.contentRevealed) {
      throw new Error(
        revealed.sessionStatus === "EXPIRED"
          ? "Time is up! This countdown has expired."
          : "Unable to reveal this question. Please try again."
      );
    }

    setError("");

    setTriviaData((current) =>
      current
        ? {
            ...current,
            questions: current.questions.map((item) =>
              item.id === questionId ? revealed : item
            ),
          }
        : incoming
    );
  }
  } catch (err) {
    if (requestEpoch === participationAuthEpoch.current) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to reveal this question."
      );
    }
  } finally {
    if (
      requestEpoch === participationAuthEpoch.current
    ) {
      triviaRevealLock.current = false;
      triviaDataRevision.current += 1;
    }
  }
}

async function loadTrivia() {
  if (
    triviaRevealLock.current ||
    triviaQuizOpenLock.current ||
    triviaStartLock.current ||
    triviaSubmitLock.current
  ) {
    return;
  }

  const requestEpoch =
    participationAuthEpoch.current;

  const requestRevision =
    ++triviaDataRevision.current;

  try {
    setTriviaLoading(true);
    setError("");

    const response = await apiFetch("/api/trivia?presentation=card", {
      cache: "no-store",
    });

    const result = await response.json();

    if (
      requestEpoch !== participationAuthEpoch.current ||
      requestRevision !== triviaDataRevision.current
    ) {
      return;
    }

    if (
      !validateTriviaResponseIdentity(
        result,
        requestEpoch
      )
    ) {
      return;
    }

    if (!response.ok) {
      throw new Error(
        result.error || "Failed to load Trivia."
      );
    }

    recoverSingleSessions(result as TriviaResponse);
    setTriviaData(result);
    // Preserve selections for questions still being answered.
  } catch (err) {
    if (
      requestEpoch !== participationAuthEpoch.current ||
      requestRevision !== triviaDataRevision.current
    ) {
      return;
    }

    setError(
      err instanceof Error
        ? err.message
        : "Failed to load Trivia."
    );
  } finally {
    if (
      requestEpoch === participationAuthEpoch.current
    ) {
      setTriviaLoading(false);
    }
  }
}

/*
 * ============================================================
 * LOAD POLLS WHEN TAB OPENS
 * ============================================================
 */

useEffect(() => {
  if (activeTab !== "polls") return;

  pollTabActive.current = true;

  void loadPolls();

  const unsubscribe = subscribeToPollChanges(
    async reason => {
      await loadPolls(false, reason !== "auth");
    },
    () => {
      pollIdentityVersion.current += 1;
      pollRequestVersion.current += 1;
      pollLoadLock.current = false;
      pollRefreshPending.current = true;

      setPollsData(null);
      setSelectedPollOptions({});
      setMessage("");
      setError("");
      setPollsLoading(false);

      setParticipationAuth("checking");
    }
  );

  return () => {
    pollTabActive.current = false;
    pollRequestVersion.current += 1;
    pollIdentityVersion.current += 1;
    pollLoadLock.current = false;
    pollRefreshPending.current = false;

    unsubscribe();
  };
}, [activeTab, participationIdentityVersion]);


/*
 * ============================================================
 * LOAD CONTINUOUS QUIZZES WHEN TRIVIA TAB OPENS
 * ============================================================
 */

useEffect(() => {
  if (activeTab !== "trivia") return;

  let cancelled = false;

  async function fetchQuizzes() {
    if (
      participationAuthRef.current !== "authenticated" &&
      participationAuthRef.current !== "guest"
    ) {
      return;
    }

    const requestEpoch =
      participationAuthEpoch.current;

    setTriviaQuizzesLoading(true);

    try {
      const response = await apiFetch("/api/trivia/quizzes", {
        cache: "no-store",
      });

      const result = await response.json();

      if (
        cancelled ||
        requestEpoch !== participationAuthEpoch.current
      ) {
        return;
      }

      if (
        !validateTriviaResponseIdentity(
          result,
          requestEpoch
        )
      ) {
        return;
      }

      if (!response.ok) {
        throw new Error(
          result.error || "Unable to load Trivia quizzes."
        );
      }

      if (
        !cancelled &&
        requestEpoch === participationAuthEpoch.current
      ) {
        const data = result as TriviaQuizzesResponse;
        recoverQuizSessions(data);
        setTriviaQuizzes(data.quizzes);
      }
    } catch (err) {
      if (
        !cancelled &&
        requestEpoch === participationAuthEpoch.current
      ) {
        setError(
          err instanceof Error
            ? err.message
            : "Unable to load Trivia quizzes."
        );
      }
    } finally {
      if (
        !cancelled &&
        requestEpoch === participationAuthEpoch.current
      ) {
        setTriviaQuizzesLoading(false);
      }
    }
  }

  void fetchQuizzes();

  return () => {
    cancelled = true;
  };
}, [
  activeTab,
  participationAuth,
  participationIdentityVersion
]);

/*
 * ============================================================
 * LOAD AND REFRESH TRIVIA WHILE TAB IS OPEN
 * ============================================================
 */

useEffect(() => {
  if (activeTab !== "trivia") return;

  let cancelled = false;
  let isFirstLoad = true;
  let requestInProgress = false;

  async function fetchTrivia() {
    if (
      participationAuthRef.current !== "authenticated" &&
      participationAuthRef.current !== "guest"
    ) {
      return;
    }

    const requestEpoch =
      participationAuthEpoch.current;

    if (
      requestInProgress ||
      cancelled ||
      triviaRevealLock.current ||
      triviaQuizOpenLock.current ||
      triviaStartLock.current ||
      triviaSubmitLock.current
    ) {
      return;
    }

    const requestRevision =
      triviaDataRevision.current;

    requestInProgress = true;

    if (isFirstLoad) {
      setTriviaLoading(true);
      isFirstLoad = false;
    }

    try {
      const response = await apiFetch("/api/trivia?presentation=card", {
        cache: "no-store",
      });

      const result = await response.json();

      if (
        cancelled ||
        requestEpoch !== participationAuthEpoch.current ||
        requestRevision !== triviaDataRevision.current
      ) {
        return;
      }

      if (
        !validateTriviaResponseIdentity(
          result,
          requestEpoch
        )
      ) {
        return;
      }

      if (!response.ok) {
        throw new Error(
          result.error || "Failed to load Trivia."
        );
      }

      if (
        !cancelled &&
        requestEpoch === participationAuthEpoch.current &&
        requestRevision === triviaDataRevision.current
      ) {
        const incoming = result as TriviaResponse;

        recoverSingleSessions(incoming);

        setTriviaData((current) => {

          if (!current) return incoming;

          const incomingIds = new Set(
            incoming.questions.map((question) => question.id)
          );

          const preservedQuestions = current.questions.filter(
            (question) =>
              triviaResultsRef.current[getTriviaQuestionKey(question.id)] &&
              !incomingIds.has(question.id)
          );

          return {
            ...incoming,
            questions: [
              ...preservedQuestions,
              ...incoming.questions,
            ],
          };
        });

        // Background refresh must not clear interaction errors.
      }
    } catch (err) {
      if (
        !cancelled &&
        requestEpoch === participationAuthEpoch.current &&
        requestRevision === triviaDataRevision.current
      ) {
        setError(
          err instanceof Error
            ? err.message
            : "Failed to load Trivia."
        );
      }
    } finally {
      requestInProgress = false;

      if (
        !cancelled &&
        !isFirstLoad &&
        requestEpoch === participationAuthEpoch.current
      ) {
        setTriviaLoading(false);
      }
    }
  }

  void fetchTrivia();

  const refreshInterval = window.setInterval(() => {
    void fetchTrivia();
  }, 15_000);

  return () => {
    cancelled = true;
    window.clearInterval(refreshInterval);
  };
}, [
  activeTab,
  participationAuth,
  participationIdentityVersion
]);

/*
 * ============================================================
 * SUBMIT POLL VOTE
 * ============================================================
 */


   async function handleVote(
     pollId: number,
     optionId: number
   ) {
     if (
       pollVoteLock.current ||
       pollLoadLock.current ||
       pollsLoading ||
       !pollTabActive.current ||
       votingPollId !== null ||
       (
         participationAuthRef.current !== "guest" &&
         participationAuthRef.current !== "authenticated"
       )
     ) {
       return;
     }

     const poll = pollsData?.polls.find(
       item => item.id === pollId
     );

     if (
       !poll ||
       !poll.isOpen ||
       poll.myVote !== null ||
       !poll.options.some(
         option => option.id === optionId
       )
     ) {
       return;
     }

     if (poll.endsAt) {
       const deadline = Date.parse(poll.endsAt);

       if (
         !Number.isFinite(deadline) ||
         deadline <= Date.now()
       ) {
         return;
       }
     }

     pollVoteLock.current = true;

     try {
       await submitExistingPollVote(pollId, optionId);
     } finally {
       pollVoteLock.current = false;

       if (pollRefreshPending.current) {
         void loadPolls(false, true);
       }
     }
   }

async function submitExistingPollVote(
  pollId: number,
  optionId: number
) {
  const identity = pollIdentityVersion.current;
  const authEpoch = participationAuthEpoch.current;

  const isCurrent = () =>
    pollTabActive.current &&
    identity === pollIdentityVersion.current &&
    authEpoch === participationAuthEpoch.current;

  try {
    setVotingPollId(pollId);
    setError("");
    setMessage("");

    const response = await apiFetch("/api/polls/vote", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ pollId, optionId }),
    });

    const result = await response.json();

    if (response.ok && result.success === true) {
      notifyPollVoteChanged();
    }

    if (!isCurrent()) return;

    if (!response.ok || result.success !== true) {
      if (response.status === 409) {
        await loadPolls(true, true);
      }

      throw new Error(
        result.error || "Unable to submit your vote."
      );
    }

    const registered =
      participationAuthRef.current === "authenticated" &&
      result.isGuestVote !== true &&
      typeof result.balance === "number" &&
      Number.isFinite(result.balance);

    setMessage(
      registered
        ? `Your vote has been recorded successfully! You earned ${formatPoints(
            result.pointsEarned ?? 0
          )} Fan Points.`
        : "Your vote has been recorded successfully!"
    );

    setPollsData(previous => {
      if (!previous) return previous;

      return {
        ...previous,
        balance: registered ? result.balance : null,
        totalPoints: registered
          ? result.totalPoints ?? previous.totalPoints
          : null,
        polls: previous.polls.map(item =>
          item.id === pollId
            ? { ...item, myVote: { optionId } }
            : item
        ),
      };
    });

    setSelectedPollOptions(previous => {
      const next = { ...previous };
      delete next[pollId];
      return next;
    });

    await loadPolls(true, true);
  } catch (err) {
    if (isCurrent()) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to submit your vote."
      );
    }
  } finally {
    setVotingPollId(null);
  }
}


  /*
 * ============================================================
 * SUBMIT TRIVIA ANSWER
 * ============================================================
 */

async function recoverRecordedTriviaAnswer(
  questionId: number,
  requestEpoch: number,
  participationMode: TriviaParticipationMode =
    "STANDARD",
  quizId?: number
): Promise<TriviaAnswerResponse | null> {
  if (
    requestEpoch !== participationAuthEpoch.current ||
    participationAuthRef.current !== "authenticated"
  ) {
    return null;
  }

  const params = new URLSearchParams({
    questionId: String(questionId),
    participationMode,
  });

  if (participationMode === "PERSONALISED") {
    if (quizId === undefined) {
      throw new Error(
        "Personalised Trivia requires a quiz identifier."
      );
    }

    params.set("quizId", String(quizId));
  }

  const response = await apiFetch(
    `/api/trivia/answer?${params.toString()}`,
    {
      cache: "no-store",
      headers: {
        "X-Trivia-Viewer": String(
          participationUserIdRef.current
        ),
      },
    }
  );

  const result = await response.json();

  if (
    requestEpoch !== participationAuthEpoch.current ||
    !validateTriviaResponseIdentity(result, requestEpoch)
  ) {
    return null;
  }

  if (response.status === 401) {
    setParticipationAuth("guest");
    setParticipationPrompt("trivia");
    return null;
  }

  if (
    response.status === 404 &&
    (
      result.code === "TRIVIA_ATTEMPT_NOT_FOUND" ||
      result.code === "TRIVIA_ANSWER_NOT_FOUND"
    )
  ) {
    return null;
  }

  if (!response.ok) {
    throw new Error(
      result.error ||
      "Unable to confirm your recorded answer."
    );
  }

  if (
    result.success !== true ||
    result.questionId !== questionId ||
    result.recovered !== true ||
    (result.participationMode ?? "STANDARD") !==
      participationMode ||
    !Number.isSafeInteger(result.attemptId) ||
    result.attemptId <= 0
  ) {
    throw new Error(
      "Unable to verify your recovered Trivia answer."
    );
  }

  return result as TriviaAnswerResponse;
}


async function handleTriviaAnswer(
  questionId: number,
  quizContext: TriviaQuizDetailsResponse | null = null
) {
  const participationMode =
    quizContext?.quiz.participationMode ?? "STANDARD";

  const recoveryQuizId =
    quizContext?.quiz.id ?? null;

  const answerKey = getTriviaQuestionKey(
    questionId,
    participationMode,
    recoveryQuizId ?? undefined
  );
  if (participationAuthRef.current === "checking") {
    setError("Checking your sign-in status. Please try again.");
    return;
  }

  if (participationAuthRef.current === "guest") {
    setParticipationPrompt("trivia");
    return;
  }

  if (participationAuthRef.current === "error") {
    setError(
      "Unable to verify your sign-in status. Please try again."
    );
    return;
  }

  if (
    triviaSubmitLock.current ||
    triviaStartLock.current ||
    triviaQuizOpenLock.current ||
    triviaRevealLock.current
  ) {
    return;
  }

  if (
    participationAuthRef.current !== "authenticated" ||
    triviaResultsRef.current[answerKey]
  ) {
    return;
  }

  const activityKey = getTriviaActivityKey(
    questionId,
    quizContext
  );

  const activity =
    localTriviaSessionsRef.current[activityKey];

  if (
    !canSubmitTriviaAnswer(
      activity?.sessionStatus ?? null,
      activity?.clock ?? null,
      performance.now()
    )
  ) {
    setError(
      activity?.sessionStatus === "NOT_STARTED"
        ? "Start this Trivia activity first."
        : "This Trivia activity is not accepting answers. Check your countdown."
    );
    return;
  }

  const selectedOption = triviaAnswers[answerKey];

  if (!selectedOption) {
    setError("Please select an answer first.");
    return;
  }

  triviaSubmitLock.current = true;
  triviaDataRevision.current += 1;

  const requestEpoch =
    participationAuthEpoch.current;

  try {
    setTriviaSubmittingId(answerKey);
    setError("");
    setMessage("");

    let response: Response | undefined;
    let result: any;

    try {
      response = await apiFetch("/api/trivia/answer", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Trivia-Viewer": String(
            participationUserIdRef.current
          ),
        },
        body: JSON.stringify({
          questionId,
          selectedOption,
          participationMode,
          ...(participationMode === "PERSONALISED"
            ? { quizId: recoveryQuizId }
            : {}),
        }),
      });

      result = await response.json();
    } catch {
      // The POST may have committed before its response
      // was lost. Never automatically submit it again.
      response = undefined;
    }

    if (
      requestEpoch !== participationAuthEpoch.current
    ) {
      return;
    }

    if (
      !response ||
      response.status >= 500 ||
      result?.code === "ALREADY_ATTEMPTED" ||
      result?.code === "TRIVIA_SESSION_COMPLETED" ||
      result?.code === "TRIVIA_SESSION_EXPIRED" ||
      result?.code === "TRIVIA_QUESTION_OUT_OF_SEQUENCE"
    ) {
      const recovered = await recoverRecordedTriviaAnswer(
        questionId,
        requestEpoch,
        participationMode,
        recoveryQuizId ?? undefined
      );

      if (
        requestEpoch !== participationAuthEpoch.current ||
        participationAuthRef.current !== "authenticated"
      ) {
        return;
      }

      if (recovered) {
        result = recovered;
        response = new Response(null, { status: 200 });
      } else if (!response || response.status >= 500) {
        throw new Error(
          "Your answer could not be confirmed. " +
          "Please check your connection and countdown."
        );
      }
    }

    if (!response) {
      throw new Error(
        "Unable to confirm your Trivia submission."
      );
    }

    if (
      requestEpoch !== participationAuthEpoch.current
    ) {
      return;
    }

    if (
      !validateTriviaResponseIdentity(
        result,
        requestEpoch
      )
    ) {
      return;
    }

    if (!response.ok) {
      if (response.status === 401) {
        setParticipationAuth("guest");
        setParticipationPrompt("trivia");
        return;
      }

      const terminalStatuses: Record<string, TriviaSessionStatus> = {
        TRIVIA_SESSION_EXPIRED: "EXPIRED",
        TRIVIA_SESSION_COMPLETED: "COMPLETED",
        TRIVIA_ACTIVITY_CLOSED: "CLOSED",
        QUESTION_DEADLINE_PASSED: "CLOSED",
        QUIZ_DEADLINE_PASSED: "CLOSED",
      };

      const terminalStatus =
        terminalStatuses[result.code];

      const current =
        localTriviaSessionsRef.current[activityKey];

      if (terminalStatus && current) {
        const updated = {
          ...localTriviaSessionsRef.current,
          [activityKey]: {
            ...current,
            sessionStatus: terminalStatus,
          },
        };

        localTriviaSessionsRef.current = updated;
        setLocalTriviaSessions(updated);
      }

      throw new Error(
        result.error || "Unable to submit your answer."
      );
    }

    const answerResult =
      result as TriviaAnswerResponse;

    if (
      answerResult.success !== true ||
      answerResult.questionId !== questionId ||
      (answerResult.participationMode ?? "STANDARD") !==
        participationMode ||
      !Number.isSafeInteger(answerResult.attemptId) ||
      answerResult.attemptId <= 0
    ) {
      throw new Error(
        "Unable to verify your Trivia answer result."
      );
    }

    const currentActivity =
      localTriviaSessionsRef.current[activityKey];

    if (
      currentActivity &&
      answerResult.sessionCompleted
    ) {
      const updated: Record<string, LocalTriviaSession> = {
        ...localTriviaSessionsRef.current,
        [activityKey]: {
          ...currentActivity,
          sessionStatus: "COMPLETED",
        },
      };

      localTriviaSessionsRef.current = updated;
      setLocalTriviaSessions(updated);
    }

    setTriviaData((current) =>
      current
        ? {
            ...current,
            balance: answerResult.balance,
            totalPoints: answerResult.totalPoints,
          }
        : current
    );

    const updatedResults = {
      ...triviaResultsRef.current,
      [answerKey]: answerResult,
    };

    triviaResultsRef.current = updatedResults;
    setTriviaResults(updatedResults);

    // Update continuous quiz progress only after a successful
    // backend submission. Independent Trivia is unaffected.
    setSelectedTriviaQuiz((current) => {
      if (
        !current ||
        recoveryQuizId === null ||
        current.quiz.id !== recoveryQuizId ||
        (current.quiz.participationMode ?? "STANDARD") !==
          participationMode
      ) {
        return current;
      }

      const question = current.questions.find(
        (item) => item.id === questionId
      );

      if (!question || question.attempted) {
        return current;
      }

      const questions = current.questions.map((item) =>
        item.id === questionId
          ? {
              ...item,
              attempted: true,
              resolved: true,
              timedOut: false,
              earnedPoints: answerResult.pointsAwarded,
            }
          : item
      );

      const completedCount = questions.filter(
        (item) => item.attempted || item.resolved
      ).length;

      const earnedPoints = questions.reduce(
        (total, item) => total + (item.earnedPoints ?? 0),
        0
      );

      const nextQuestion = questions.find(
        (item) => !item.attempted && !item.resolved
      );

      return {
        ...current,
        questions,
        progress: {
          ...current.progress,
          completedCount,
          earnedPoints,
          resolvedCount: completedCount,
          ...(participationMode === "PERSONALISED"
            ? {
                nextQuestionId: nextQuestion?.id ?? null,
                nextQuestionPosition:
                  nextQuestion?.questionOrder ?? null,
              }
            : {}),
          answeredCount: questions.filter(
            (item) => item.attempted
          ).length,
          correctAnswers:
            (current.progress?.correctAnswers ?? 0) +
            (answerResult.isCorrect ? 1 : 0),
          incorrectAnswers:
            (current.progress?.incorrectAnswers ?? 0) +
            (answerResult.isCorrect ? 0 : 1),
          timedOutCount: questions.filter(
            (item) => item.timedOut
          ).length,
          totalQuestions: questions.length,
          isCompleted:
            completedCount === questions.length &&
            questions.length > 0,
        },
      };
    });
    if (
      recoveryQuizId !== null &&
      (
        participationMode === "PERSONALISED" ||
        answerResult.recovered
      )
    ) {
      try {
        const recoveredQuiz = await fetchTriviaQuizDetails(
          recoveryQuizId,
          requestEpoch
        );

        if (
          recoveredQuiz &&
          requestEpoch === participationAuthEpoch.current &&
          participationAuthRef.current === "authenticated"
        ) {
          setSelectedTriviaQuiz((current) =>
            current?.quiz.id === recoveryQuizId &&
            (current.quiz.participationMode ?? "STANDARD") ===
              participationMode &&
            (recoveredQuiz.quiz.participationMode ?? "STANDARD") ===
              participationMode
              ? recoveredQuiz
              : current
          );
        }
      } catch {
        if (
          requestEpoch === participationAuthEpoch.current
        ) {
          setMessage(
            "Your answer has been recorded. " +
            "Continue to refresh your quiz progress."
          );
        }
      }
    }
  } catch (err) {
    if (
      requestEpoch !== participationAuthEpoch.current
    ) {
      return;
    }

    setError(
      err instanceof Error
        ? err.message
        : "Unable to submit your answer."
    );
  } finally {
    if (
      requestEpoch === participationAuthEpoch.current
    ) {
      triviaSubmitLock.current = false;
      triviaDataRevision.current += 1;
      setTriviaSubmittingId(null);
    }
  }
}

  /*
   * ============================================================
   * LOAD PREDICTIONS WHEN TAB OPENS
   * ============================================================
   */

  useEffect(() => {
  if (activeTab !== "predictions") return;

  let cancelled = false;

  async function fetchPredictions() {
    try {
      const responsePromise = apiFetch("/api/predictions", {
        cache: "no-store",
      });

      await Promise.resolve();

      if (cancelled) return;

      setPredictionsLoading(true);
      setError("");

      const response = await responsePromise;
      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.error || "Failed to load predictions"
        );
      }

      if (cancelled) return;

      setPredictionsData(result);

      const initialScores: Record<
        number,
        {
          homeScore: string;
          awayScore: string;
        }
      > = {};

      for (const match of result.matches ?? []) {
        initialScores[match.id] = match.prediction
          ? {
              homeScore: String(match.prediction.homeScore),
              awayScore: String(match.prediction.awayScore),
            }
          : {
              homeScore: "",
              awayScore: "",
            };
      }

      setPredictionScores(initialScores);
    } catch (err) {
      if (!cancelled) {
        setError(
          err instanceof Error
            ? err.message
            : "Failed to load predictions"
        );
      }
    } finally {
      if (!cancelled) {
        setPredictionsLoading(false);
      }
    }
  }

  void fetchPredictions();

  return () => {
    cancelled = true;
  };
  }, [activeTab]);

  /*
   * ============================================================
   * SUBMIT PREDICTION
   * ============================================================
   */

  async function handleSubmitPrediction(
    matchId: number
  ) {
    if (participationAuth === "checking") {
      setError(
        "Checking your sign-in status. Please try again."
      );
      return;
    }

    if (participationAuth === "guest") {
      setParticipationPrompt("prediction");
      return;
    }

    if (participationAuth !== "authenticated") {
      setError(
        "Unable to verify your account. Please try again."
      );
      return;
    }

    const match = predictionsData?.matches.find(
      (item) => item.id === matchId
    );

    const maxScore = match?.maxScore ?? 20;

    const scores = predictionScores[matchId];

    if (!scores) {
      setError("Please enter your prediction.");
      return;
    }

    const homeScore = Number(scores.homeScore);
    const awayScore = Number(scores.awayScore);

    if (
      scores.homeScore.trim() === "" ||
      scores.awayScore.trim() === "" ||
      !Number.isInteger(homeScore) ||
      !Number.isInteger(awayScore) ||
      homeScore < 0 ||
      awayScore < 0 ||
      homeScore > maxScore ||
      awayScore > maxScore
    ) {
      setError(
        `Please enter valid scores between 0 and ${maxScore}.`
      );
      return;
    }

    try {
      setPredictionSubmittingId(matchId);
      setError("");
      setMessage("");

      const response = await apiFetch(
        "/api/predictions",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            matchId,
            homeScore,
            awayScore,
          }),
        }
      );

      const responseText = await response.text();

      let result: {
        error?: string;
        message?: string;
        success?: boolean;
      };

     try {
       result = responseText
       ? JSON.parse(responseText)
        : {};
     } catch {
       throw new Error(
       `The prediction API returned an invalid response (HTTP ${response.status}). Please check the server logs.`
     );
    }

    if (!responseText) {
       throw new Error(
       `The prediction API returned an empty response (HTTP ${response.status}). Please check the server logs.`
     );
    }

      if (!response.ok) {
        throw new Error(
          result.error ||
            "Unable to submit prediction"
        );
      }

      setMessage(
        result.message ||
          "Prediction submitted successfully."
      );

      // Refresh predictions after a successful submission.
      await loadPredictions();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to submit prediction"
      );
    } finally {
      setPredictionSubmittingId(null);
    }
  }

  /*
   * ============================================================
   * PARTICIPATE FAN POINTS BALANCE
   * ============================================================
   */

  const participateFanPoints =
    participationAuth === "authenticated"
      ? triviaData?.balance ??
        pollsData?.balance ??
        predictionsData?.balance ??
        null
      : null;

  /*
   * ============================================================
   * PAGE
   * ============================================================
   */

  return (
    <div className="page">
      <section className="sf-arena-hero" aria-label="SportyFanz Arena">
        <div className="sf-arena-brand">
          <span>
            <span className="sf-arena-trophy">🏆</span>
            SPORTYFANZ ARENA
          </span>
          <span className="sf-arena-sparkle">✧</span>
        </div>

        <h1>Your Game. Your Glory.</h1>

        <p>Predict. Vote. Play.</p>

        <div className="sf-arena-actions" role="group" aria-label="Participation activities">
          {([
            ["predictions", "◎", "Predict"],
            ["polls", "☑", "Vote"],
            ["trivia", "♧", "Trivia"],
          ] as const).map(([tab, symbol, label]) => (
            <button
              key={tab}
              type="button"
              className={activeTab === tab ? "sf-arena-action active" : "sf-arena-action"}
              aria-pressed={activeTab === tab}
              onClick={() => {
                setActiveTab(tab);
                setMessage("");
                setError("");
              }}
            >
              <span className={`sf-arena-action-icon sf-arena-icon-${tab}`}>
                {symbol}
              </span>
              <strong>{label}</strong>
            </button>
          ))}
        </div>
      </section>

      <div className="participate-grid">
        <div className="white-panel prediction-card">
          {/* =====================================================
              TABS
          ====================================================== */}

          {/* =====================================================
              SUCCESS MESSAGE
          ====================================================== */}

          {message && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                padding: "12px 16px",
                marginBottom: "20px",
                borderRadius: "10px",
              }}
            >
              <CheckCircle2 size={18} />

              <span>{message}</span>
            </div>
          )}

          {/* =====================================================
              ERROR MESSAGE
          ====================================================== */}

          {error && (
            <div
              style={{
                padding: "12px 16px",
                marginBottom: "20px",
                borderRadius: "10px",
              }}
            >
              {error}
            </div>
          )}

          {/* =====================================================
              PREDICTIONS
          ====================================================== */}

          {activeTab === "predictions" && (
            <>
              <div className="question-block sf-participation-intro">
                <span className="question-label">
                  MATCH PREDICTIONS
                </span>

                <h2>
                  {participationAuth === "authenticated"
                    ? "Predict the score and earn 5 Fan Points."
                    : "Predict the score."}
                </h2>
              </div>

              {predictionsLoading ? (
                <div
                  style={{
                    display: "flex",
                    justifyContent: "center",
                    alignItems: "center",
                    padding: "50px",
                    gap: "10px",
                  }}
                >
                  <Loader2
                    size={24}
                    className="animate-spin"
                  />

                  <span>
                    Loading upcoming matches...
                  </span>
                </div>
              ) : !predictionsData ||
                predictionsData.matches.length ===
                  0 ? (
                <div className="question-block">
                  <Target size={28} />

                  <h2>
                    No upcoming matches
                  </h2>

                  <p>
                    There are no matches available
                    for predictions right now.
                    Check back soon.
                  </p>
                </div>
              ) : (
                predictionsData.matches.map(
                  (match) => {
                    const prediction =
                      match.prediction;

                    const scores =
                      predictionScores[
                        match.id
                      ] ?? {
                        homeScore: "",
                        awayScore: "",
                      };

                    const submitting =
                      predictionSubmittingId ===
                      match.id;

                    const submitted =
                      prediction !== null;

                    return (
                      <div
                        className="question-block sf-hybrid-prediction-card"
                        key={match.id}
                      >
                        <span className="question-label">
                          {match.competition ||
                            match.sport?.name ||
                            "MATCH"}
                        </span>



                        {match.imageUrl && (
                          <img
                            src={match.imageUrl}
                            alt={`Image for ${match.homeTeam.name} vs ${match.awayTeam.name}`}
                            loading="lazy"
                            style={{
                              display: "block",
                              width: "100%",
                              maxHeight: 120,
                              objectFit: "contain",
                              borderRadius: 12,
                              marginTop: 8,
                              marginBottom: 8,
                            }}
                          />
                        )}

                        <p>
                          {match.venue
                            ? `${match.venue} • `
                            : ""}
                          {formatMatchDate(
                            match.scheduledAt
                          )}{" "}
                          •{" "}
                          {formatMatchTime(
                            match.scheduledAt
                          )}
                        </p>

                        {/* ===============================
                            SCORE INPUTS
                        ================================ */}

                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns:
                              "1fr auto 1fr",
                            alignItems: "center",
                            gap: "8px",
                            marginTop: "12px",
                          }}
                        >
                          <div
                            style={{
                              textAlign: "center",
                            }}
                          >
                            <strong
                              style={{
                                display: "block",
                                marginBottom: "6px",
                              }}
                            >
                              {match.homeTeam.logoUrl && (
                                <img
                                  className="sf-prediction-team-logo"
                                  src={match.homeTeam.logoUrl}
                                  alt=""
                                  loading="lazy"
                                />
                              )}
                              {match.homeTeam.name}
                            </strong>

                            <input
                              type="number"
                              min="0"
                              max={match.maxScore ?? 20}
                              value={
                                scores.homeScore
                              }
                              disabled={submitted}
                              onChange={(event) => {
                                setPredictionScores(
                                  (current) => ({
                                    ...current,
                                    [match.id]: {
                                      ...(
                                        current[
                                          match.id
                                        ] ?? {
                                          homeScore:
                                            "",
                                          awayScore:
                                            "",
                                        }
                                      ),
                                      homeScore:
                                        event.target
                                          .value,
                                    },
                                  })
                                );
                              }}
                              aria-label={`${match.homeTeam.name} predicted score`}
                              style={{
                                width:
                                  (match.maxScore ?? 20) >= 100
                                    ? "54px"
                                    : "44px",
                                height: "38px",
                                textAlign: "center",
                                fontSize: "16px",
                                fontWeight: 700,
                                borderRadius: "10px",
                                border:
                                  "1px solid rgba(0,0,0,0.12)",
                              }}
                            />
                          </div>

                          <strong
                            style={{
                              fontSize: "20px",
                            }}
                          >
                            —
                          </strong>

                          <div
                            style={{
                              textAlign: "center",
                            }}
                          >
                            <strong
                              style={{
                                display: "block",
                                marginBottom: "6px",
                              }}
                            >
                              {match.awayTeam.logoUrl && (
                                <img
                                  className="sf-prediction-team-logo"
                                  src={match.awayTeam.logoUrl}
                                  alt=""
                                  loading="lazy"
                                />
                              )}
                              {match.awayTeam.name}
                            </strong>

                            <input
                              type="number"
                              min="0"
                              max={match.maxScore ?? 20}
                              value={
                                scores.awayScore
                              }
                              disabled={submitted}
                              onChange={(event) => {
                                setPredictionScores(
                                  (current) => ({
                                    ...current,
                                    [match.id]: {
                                      ...(
                                        current[
                                          match.id
                                        ] ?? {
                                          homeScore:
                                            "",
                                          awayScore:
                                            "",
                                        }
                                      ),
                                      awayScore:
                                        event.target
                                          .value,
                                    },
                                  })
                                );
                              }}
                              aria-label={`${match.awayTeam.name} predicted score`}
                              style={{
                                width:
                                  (match.maxScore ?? 20) >= 100
                                    ? "54px"
                                    : "44px",
                                height: "38px",
                                textAlign: "center",
                                fontSize: "16px",
                                fontWeight: 700,
                                borderRadius: "10px",
                                border:
                                  "1px solid rgba(0,0,0,0.12)",
                              }}
                            />
                          </div>
                        </div>

                        {match.sport?.name.toLowerCase() === "football" && (
                          <PredictionInsights
                            key={match.id}
                            matchId={match.id}
                            homeName={match.homeTeam.shortName || match.homeTeam.name}
                            awayName={match.awayTeam.shortName || match.awayTeam.name}
                          />
                        )}

                        {/* ===============================
                            SUBMITTED PREDICTION
                        ================================ */}

                        {submitted && (
                          <div
                            style={{
                              marginTop: "10px",
                              display: "flex",
                              alignItems:
                                "center",
                              gap: "8px",
                            }}
                          >
                            <CheckCircle2
                              size={18}
                            />

                            <span>
                              Prediction submitted:{" "}
                              <strong>
                                {
                                  prediction.homeScore
                                }{" "}
                                -{" "}
                                {
                                  prediction.awayScore
                                }
                              </strong>
                            </span>
                          </div>
                        )}

                        {/* ===============================
                            SUBMIT BUTTON
                        ================================ */}

                        <button
                          type="button"
                          className="green-button"
                          disabled={
                            submitting ||
                            submitted
                          }
                          onClick={() => {
                            void handleSubmitPrediction(match.id);
                          }}
                          style={{
                            marginTop: "12px",
                          }}
                        >
                          {submitting ? (
                            <>
                              <Loader2
                                size={15}
                                className="animate-spin"
                              />

                              Submitting...
                            </>
                          ) : submitted ? (
                            <>
                              <CheckCircle2
                                size={15}
                              />

                              Prediction Submitted
                            </>
                          ) : (
                            <>
                              Submit Prediction

                              {participationAuth === "authenticated" && (
                                <span>
                                  +5 Fan Points
                                </span>
                              )}
                            </>
                          )}
                        </button>
                      </div>
                    );
                  }
                )
              )}
            </>
          )}

          {/* =====================================================
              POLLS
          ====================================================== */}


            {activeTab === "polls" && (
              <>
             <div className="question-block sf-participation-intro">
               <span className="question-label">
                 FAN POLLS
               </span>

               <h2>Cast your vote and make it count.</h2>
            </div>

            {pollsLoading && !pollsData ? (
           <div
             style={{
             display: "flex",
             justifyContent: "center",
             alignItems: "center",
             gap: "10px",
             padding: "50px",
            }}
           >
          <Loader2
            size={24}
            className="animate-spin"
          />
           <span>Loading fan polls...</span>
          </div>
          ) : !pollsData ||
           pollsData.polls.length === 0 ? (
          <div className="question-block">
            <Target size={28} />

           <p>No active polls. Check back soon.</p>
        </div>
        ) : (
           pollsData.polls.map((poll) => (
             <PollCard
               key={poll.id}
               poll={poll}
               selectedOptionId={
                 selectedPollOptions[poll.id] ?? null
               }
               submitting={votingPollId === poll.id}
               isGuest={participationAuth !== "authenticated"}
               disabled={
                 votingPollId !== null ||
                 pollsLoading ||
                 (
                   participationAuth !== "authenticated" &&
                   participationAuth !== "guest"
                 )
               }
               onSelect={(optionId) => {
                 setSelectedPollOptions(previous => ({
                   ...previous,
                   [poll.id]: optionId,
                 }));
               }}
               onSubmit={async () => {
                 const optionId =
                   selectedPollOptions[poll.id];

                 if (optionId === undefined) {
                   return;
                 }

                 await handleVote(poll.id, optionId);
               }}
             />
           ))
         )}
        </>
       )}

          {/* =====================================================
              TRIVIA
          ====================================================== */}

          {activeTab === "trivia" && (
  <>
    <section className="question-block sf-participation-intro">
      <div className="sf-trivia-arena-header">
        <span className="question-label">
          TRIVIA ARENA
        </span>

        {participationAuth === "authenticated" &&
          triviaData?.balance != null && (
            <span className="sf-trivia-balance">
              Balance: {formatPoints(triviaData.balance)} Fan Points
            </span>
          )}
      </div>



      {selectedTriviaQuiz ? null : triviaQuizzesLoading ? (
        <p>Loading available quizzes...</p>
      ) : triviaQuizzes.length > 0 ? (
        <div className="sf-trivia-quiz-grid">
          {triviaQuizzes.map((quiz) => (
            <article
              className="sf-trivia-quiz-card sf-trivia-tappable-card"
              key={quiz.id}
              onClick={(event) => {
                if (
                  event.target instanceof Element &&
                  event.target.closest(
                    "button, a, input, label, select, textarea"
                  )
                ) {
                  return;
                }

                const action =
                  event.currentTarget.querySelector<HTMLButtonElement>(
                    ".sf-trivia-quiz-button"
                  );

                if (action && !action.disabled) {
                  action.click();
                }
              }}
            >
              <div className="sf-trivia-quiz-cover">
                {quiz.coverImageUrl ? (
                  <img
                    src={quiz.coverImageUrl}
                    alt=""
                    loading="lazy"
                  />
                ) : (
                  <div className="sf-trivia-cover-placeholder">
                    <span aria-hidden="true">🏆</span>
                    <strong>SPORTYFANZ TRIVIA</strong>
                  </div>
                )}
              </div>

              {quiz.coverImageUrl && (
                <TriviaImageCredit
                  attribution={quiz.coverImageAttribution}
                />
              )}

              <div className="sf-trivia-quiz-content">
                <span className="question-label">
                  MULTIPLE QUESTIONS
                </span>

                <div className="sf-trivia-quiz-heading">
                  <h3>{quiz.title}</h3>

                  <span
                    className={
                      quiz.isCompleted
                        ? "sf-trivia-status completed"
                        : "sf-trivia-status available"
                    }
                  >
                    {quiz.isCompleted ||
                    getQuizCatalogueStatus(quiz) === "COMPLETED"
                      ? "Completed"
                      : getQuizCatalogueStatus(quiz) === "EXPIRED"
                        ? "Expired"
                        : getQuizCatalogueStatus(quiz) === "ACTIVE"
                          ? "In Progress"
                          : getQuizCatalogueStatus(quiz) === "CLOSED"
                            ? "Closed"
                            : "Available"}
                  </span>
                </div>

                {quiz.description && (
                  <p className="sf-trivia-quiz-description">
                    {quiz.description}
                  </p>
                )}

                <p className="sf-trivia-quiz-meta">
                  {quiz.questionCount} questions
                  {participationAuth === "authenticated" &&
                    quiz.maxPoints !== null && (
                    <>
                      <span aria-hidden="true"> · </span>
                      {formatPoints(quiz.maxPoints)} Points
                    </>
                  )}
                  {quiz.timingMode === "INDIVIDUAL_QUESTION" ? (
                    <>
                      <span aria-hidden="true"> · </span>
                      {quiz.questionDurationSeconds ?? 30}
                      {" seconds per question"}
                    </>
                  ) : quiz.durationSeconds !== null && (
                    <>
                      <span aria-hidden="true"> · </span>
                      {formatTriviaDuration(quiz.durationSeconds)}
                    </>
                  )}
                </p>

                {quiz.completedCount !== null && (
                  <p className="sf-trivia-quiz-progress">
                    {quiz.completedCount} of {quiz.questionCount} questions completed
                  </p>
                )}

                <button
                  type="button"
                  className="sf-trivia-quiz-button"
                  disabled={
                    selectedTriviaQuizLoading ||
                    startingTriviaKey !== null ||
                    triviaSubmittingId !== null ||
                    (
                      participationAuth !== "authenticated" &&
                      participationAuth !== "guest"
                    ) ||
                    Boolean(quiz.isCompleted) ||
                    ["COMPLETED", "EXPIRED", "CLOSED"].includes(
                      getQuizCatalogueStatus(quiz) ?? ""
                    )
                  }
                  onClick={() =>
                    void openTriviaQuiz(quiz.id, true)
                  }
                >
                  {selectedTriviaQuizLoading &&
                    openingTriviaQuizId === quiz.id
                    ? "Opening..."
                    : quiz.isCompleted ||
                      getQuizCatalogueStatus(quiz) === "COMPLETED"
                      ? "Completed"
                      : getQuizCatalogueStatus(quiz) === "EXPIRED"
                        ? "Time's Up"
                        : getQuizCatalogueStatus(quiz) === "CLOSED"
                          ? "Closed"
                        : getQuizCatalogueStatus(quiz) === "ACTIVE" ||
                          quiz.completedCount
                          ? "Resume Quiz"
                          : participationAuth === "authenticated"
                            ? "Tap to Start Challenge"
                            : "Tap to Explore Quiz"}
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        null
      )}

    </section>

    {selectedTriviaQuiz && (
      <section className="question-block sf-trivia-compact-card" style={{ marginTop: 12 }}>
        <button
          type="button"
          className="sf-trivia-back-button"
          disabled={
            triviaSubmittingId !== null ||
            startingTriviaKey !== null ||
            selectedTriviaQuizLoading
          }
          onClick={() => {
            setSelectedTriviaQuiz(null);
            setQuizQuestionIndex(0);
            setMessage("");
            void loadTriviaQuizzes();
          }}
        >
          Back to Quizzes
        </button>

        <div className="sf-trivia-card-header">
          <span className="question-label">
            MULTIPLE QUESTIONS
          </span>

          {selectedTriviaQuiz.quiz.timingMode ===
            "INDIVIDUAL_QUESTION" ? (
              quizQuestionIndex <
                selectedTriviaQuiz.questions.length &&
              renderTriviaCountdown(
                "QUESTION",
                selectedTriviaQuiz.questions[
                  quizQuestionIndex
                ].id,
                selectedTriviaQuiz.questions[
                  quizQuestionIndex
                ],
                Boolean(
                  selectedTriviaQuiz.questions[
                    quizQuestionIndex
                  ].attempted
                ),
                selectedTriviaQuiz.quiz
                  .participationMode ?? "STANDARD",
                selectedTriviaQuiz.quiz.id
              )
            ) : (
              renderTriviaCountdown(
                "QUIZ",
                selectedTriviaQuiz.quiz.id,
                selectedTriviaQuiz.quiz,
                Boolean(
                  selectedTriviaQuiz.progress?.isCompleted
                )
              )
            )}
        </div>

        <div className="sf-trivia-active-heading">
          <h2>{selectedTriviaQuiz.quiz.title}</h2>
          {selectedTriviaQuiz.quiz.description && (
            <p>{selectedTriviaQuiz.quiz.description}</p>
          )}
        </div>

        {quizQuestionIndex >= selectedTriviaQuiz.questions.length ? (
          (() => {
            const progress = selectedTriviaQuiz.progress;

            const total =
              progress?.totalQuestions ??
              selectedTriviaQuiz.quiz.questionCount;

            const correct =
              progress?.correctAnswers ?? 0;

            const incorrect =
              progress?.incorrectAnswers ?? 0;

            const timedOut =
              progress?.timedOutCount ?? 0;

            const percentage =
              total > 0
                ? Math.round((correct / total) * 100)
                : 0;

            const completed =
              participationAuth === "authenticated" &&
              Boolean(progress?.isCompleted);

            const hasScore =
              completed &&
              typeof progress?.correctAnswers === "number" &&
              typeof progress?.incorrectAnswers === "number";

            const headline =
              percentage === 100
                ? "Perfect Score, Champion!"
                : percentage >= 80
                  ? "Well Done, Champion!"
                  : percentage >= 50
                    ? "Great Effort, Fan!"
                    : "Keep Going, Champion!";

            return (
              <div className="sf-trivia-final-score">
                <div
                  className="sf-trivia-final-trophy"
                  aria-hidden="true"
                >
                  {completed ? "🏆" : "🏁"}
                </div>

                <h2>
                  {hasScore
                    ? headline
                    : completed
                      ? "Quiz Complete!"
                      : "Quiz Questions"}
                </h2>

                <p className="sf-trivia-final-description">
                  {completed
                    ? "You've completed the challenge."
                    : "You have reached the end of the available questions."}
                </p>

                {hasScore && (
                  <>
                    <div
                      className="sf-trivia-score-ring"
                      style={{
                        background: `conic-gradient(
                          #91d981 ${percentage}%,
                          #354153 0
                        )`,
                      }}
                      role="img"
                      aria-label={`${percentage}% score`}
                    >
                      <div className="sf-trivia-score-ring-inner">
                        <strong>{correct}/{total}</strong>
                        <span>{percentage}% SCORE</span>
                      </div>
                    </div>

                    <div className="sf-trivia-final-stats">
                      <div className="is-correct">
                        <strong>{correct}</strong>
                        <span>Correct</span>
                      </div>

                      <div className="is-incorrect">
                        <strong>{incorrect}</strong>
                        <span>Incorrect</span>
                      </div>

                      <div className="is-timeout">
                        <strong>{timedOut}</strong>
                        <span>Timed out</span>
                      </div>
                    </div>
                  </>
                )}

                {completed && progress && (
                  <div className="sf-trivia-final-reward">
                    <span>Fan Points earned</span>
                    <strong>
                      +{formatPoints(progress.earnedPoints)}
                      {" Fan Points"}
                    </strong>
                  </div>
                )}

                <button
                  type="button"
                  className="sf-trivia-submit-button"
                  disabled={
                    selectedTriviaQuizLoading ||
                    triviaSubmittingId !== null ||
                    startingTriviaKey !== null
                  }
                  onClick={() => {
                    setSelectedTriviaQuiz(null);
                    setQuizQuestionIndex(0);
                    setMessage("");
                    setError("");
                    void loadTriviaQuizzes();
                  }}
                >
                  Back to Trivia Arena
                </button>
              </div>
            );
          })()
        ) : (
          (() => {
            const question =
              selectedTriviaQuiz.questions[quizQuestionIndex];

            const individualMode =
              participationAuth === "authenticated" &&
              selectedTriviaQuiz.quiz.timingMode ===
                "INDIVIDUAL_QUESTION";

            const activityKey =
              getTriviaActivityKey(
                question.id,
                selectedTriviaQuiz
              );

            const answerKey = getTriviaQuestionKey(
              question.id,
              selectedTriviaQuiz.quiz.participationMode ??
                "STANDARD",
              selectedTriviaQuiz.quiz.id
            );

            const questionStatus =
              getTriviaActivity(
                activityKey,
                question
              ).sessionStatus;

            const questionExpired =
              individualMode &&
              !question.attempted &&
              !triviaResults[answerKey] &&
              (
                question.timedOut ||
                questionStatus === "EXPIRED"
              );

            const awaitingActivation =
              individualMode &&
              !questionExpired &&
              !question.attempted &&
              question.contentRevealed === false;

            return (
              <div className="sf-trivia-quiz-question">

                {question.imageUrl &&
                  !questionExpired &&
                  !awaitingActivation && (
                  <img
                    src={question.imageUrl}
                    alt=""
                    loading="lazy"
                    style={{
                      width: "100%",
                      maxHeight: 300,
                      objectFit: "contain",
                      borderRadius: 12,
                      marginTop: 16,
                    }}
                  />
                )}

                {question.imageUrl &&
                  !questionExpired &&
                  !awaitingActivation && (
                  <TriviaImageCredit
                    attribution={question.imageAttribution}
                  />
                )}

                <div className="sf-trivia-question-meta">
                  <span className="question-label">
                    QUESTION {quizQuestionIndex + 1} OF{" "}
                    {selectedTriviaQuiz.questions.length}
                  </span>

                  {participationAuth === "authenticated" &&
                    selectedTriviaQuiz.quiz.maxPoints !== null &&
                    (
                      selectedTriviaQuiz.quiz.rewardMode ===
                        "PROPORTIONAL" ||
                      question.pointsReward !== null
                    ) && (
                    <div className="sf-trivia-reward-chip">
                      {selectedTriviaQuiz.quiz.rewardMode === "PROPORTIONAL"
                        ? `${formatPoints(selectedTriviaQuiz.quiz.maxPoints)} Points`
                        : `${formatPoints(question.pointsReward ?? 0)} Points`}
                    </div>
                  )}
                </div>

                <h3>
                  {!questionExpired &&
                    !awaitingActivation
                    ? question.question
                    : ""}
                </h3>

                <div style={{ display: "grid", gap: 10, marginTop: 16 }}>
                  {(!questionExpired && !awaitingActivation
                    ? question.options
                    : []
                  ).map((option) => (
                    <label
                      className={`sf-trivia-answer-option ${
                        triviaAnswers[answerKey] === option.value
                          ? "is-selected"
                          : ""
                      }`}
                      key={option.value}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        padding: 14,
                        border: "1px solid #e5e7eb",
                        borderRadius: 10,
                      }}
                    >
                      <input
                        type="radio"
                        name={`quiz-${question.id}`}
                        checked={
                          triviaAnswers[answerKey] === option.value
                        }
                        disabled={
                          question.attempted ||
                          Boolean(triviaResults[answerKey]) ||
                          triviaSubmittingId !== null ||
                          isTriviaSubmissionBlocked(activityKey)
                        }
                        onChange={() =>
                          setTriviaAnswers((current) => ({
                            ...current,
                            [answerKey]: option.value,
                          }))
                        }
                      />
                      <span>
                        <strong>{option.value}.</strong>{" "}
                        {option.label}
                      </span>
                    </label>
                  ))}
                </div>

                {triviaResults[answerKey] ? (
                  <div
                    role="status"
                    className={`sf-trivia-feedback ${
                      triviaResults[answerKey].isCorrect
                        ? "is-correct"
                        : "is-incorrect"
                    }`}
                  >
                    <strong>
                      {triviaResults[answerKey].isCorrect
                        ? "Spot on, Champion!"
                        : "Incorrect — keep going!"}
                    </strong>

                    {!triviaResults[answerKey].isCorrect && (
                      <p className="sf-trivia-correct-answer">
                        Correct answer:{" "}
                        <strong>
                          {triviaResults[answerKey].feedbackAvailable === false
                          ? "Original answer details unavailable"
                          : triviaResults[answerKey].correctAnswer}
                        </strong>
                      </p>
                    )}

                    <p>
                      {triviaResults[answerKey]
                        .quizRewardSummary ? (
                        <>
                          Quiz Fan Points earned:{" "}
                          {formatPoints(
                            triviaResults[answerKey]
                              .quizRewardSummary!.earnedReward
                          )}{" "}
                          /{" "}
                          {formatPoints(
                            triviaResults[answerKey]
                              .quizRewardSummary!.maximumReward
                          )}
                        </>
                      ) : (
                        <>
                          Points earned:{" "}
                          {formatPoints(
                            triviaResults[answerKey].pointsAwarded
                          )}
                        </>
                      )}
                    </p>

                    {triviaResults[answerKey].explanation && (
                      <p style={{ marginTop: 10 }}>
                        {triviaResults[answerKey].explanation}
                      </p>
                    )}
                  </div>
                ) : questionExpired ? (
                  <div
                    role="status"
                    className="sf-trivia-feedback is-incorrect"
                  >
                    <strong>Time is up!</strong>
                    <p>
                      Keep going, Champion!
                      Your next question will open automatically.
                    </p>
                  </div>
                ) : awaitingActivation ? (
                  <button
                    type="button"
                    className="sf-trivia-submit-button"
                    disabled={
                      selectedTriviaQuizLoading ||
                      startingTriviaKey !== null ||
                      triviaSubmittingId !== null
                    }
                    onClick={() =>
                      void continueIndividualQuiz(
                        selectedTriviaQuiz.quiz.id
                      )
                    }
                  >
                    {selectedTriviaQuizLoading
                      ? "Opening question..."
                      : "Next"}
                  </button>
                ) : question.attempted ? (
                  <p style={{ marginTop: 16 }}>
                    You have already answered this question.
                  </p>
                ) : (
                  <button
                    type="button" className="sf-trivia-submit-button"
                    disabled={
                      !triviaAnswers[answerKey] ||
                      triviaSubmittingId !== null ||
                      isTriviaSubmissionBlocked(activityKey)
                    }
                    onClick={() =>
                      void handleTriviaAnswer(question.id, selectedTriviaQuiz)
                    }
                    style={{ marginTop: 16 }}
                  >
                    {triviaSubmittingId === answerKey
                      ? "Submitting..."
                      : "Submit Answer"}
                  </button>
                )}

                {(question.attempted ||
                  triviaResults[answerKey] ||
                  questionExpired) && (
                  <div
                    role="status"
                    style={{
                      marginTop: 16,
                      textAlign: "center",
                      fontSize: 13,
                      fontWeight: 600,
                    }}
                  >
                    {selectedTriviaQuizLoading
                      ? null
                      : autoAdvanceReady &&
                        !quizReviewFinished
                        ? null
                        : (
                          <button
                            type="button"
                            className="sf-trivia-submit-button"
                            disabled={
                              selectedTriviaQuizLoading ||
                              startingTriviaKey !== null ||
                              triviaSubmittingId !== null
                            }
                            onClick={() =>
                              void openTriviaQuiz(
                                selectedTriviaQuiz.quiz.id,
                                true
                              )
                            }
                          >
                            Continue Challenge
                          </button>
                        )}
                  </div>
                )}
              </div>
            );
          })()
        )}
      </section>
    )}

    {selectedTriviaQuiz ? null : triviaLoading ? (
      <div
        style={{
          display: "flex",
          justifyContent: "center",
          padding: "40px",
        }}
      >
        <Loader2 size={24} className="animate-spin" />
      </div>
    ) : triviaData?.questions.length ? (
      <div className="sf-trivia-single-grid">
      {triviaData.questions.map((question) => (
        <div
          className={`question-block sf-trivia-compact-card${
            (
              participationAuth === "guest"
                ? !guestTriviaReveals[question.id]
                : question.contentRevealed === false
            ) && !triviaResults[getTriviaQuestionKey(question.id)]
              ? " sf-trivia-tappable-card"
              : ""
          }`}
          key={question.id}
          style={{ marginTop: "20px" }}
          onClick={(event) => {
            if (
              event.target instanceof Element &&
              event.target.closest(
                "button, a, input, label, select, textarea"
              )
            ) {
              return;
            }

            const action =
              event.currentTarget.querySelector<HTMLButtonElement>(
                ".sf-trivia-reveal-card"
              );

            if (action && !action.disabled) {
              action.click();
            }
          }}
        >
          <div className="sf-trivia-card-header">
            <span className="question-label">
              SINGLE QUESTION
            </span>

            {renderTriviaCountdown(
              "QUESTION",
              question.id,
              question,
              Boolean(triviaResults[getTriviaQuestionKey(question.id)])
            )}
          </div>

          {question.imageUrl &&
            (
              Boolean(triviaResults[getTriviaQuestionKey(question.id)]) ||
              (
                participationAuth === "guest"
                  ? Boolean(guestTriviaReveals[question.id])
                  : participationAuth === "authenticated" &&
                    question.contentRevealed !== false &&
                    ["ACTIVE", "UNTIMED"].includes(
                      getTriviaActivity(
                        `QUESTION:${question.id}`,
                        question
                      ).sessionStatus ?? ""
                    )
              )
            ) && (
            <img
              src={question.imageUrl}
              alt="Sports Trivia challenge"
              loading="lazy"
              style={{
                display: "block",
                width: "100%",
                maxHeight: 300,
                objectFit: "contain",
                borderRadius: 12,
                marginTop: 14,
                marginBottom: 16,
              }}
            />
          )}

          {question.imageUrl &&
            (
              Boolean(triviaResults[getTriviaQuestionKey(question.id)]) ||
              (
                participationAuth === "guest"
                  ? Boolean(guestTriviaReveals[question.id])
                  : participationAuth === "authenticated" &&
                    question.contentRevealed !== false &&
                    ["ACTIVE", "UNTIMED"].includes(
                      getTriviaActivity(
                        `QUESTION:${question.id}`,
                        question
                      ).sessionStatus ?? ""
                    )
              )
            ) && (
            <TriviaImageCredit
              attribution={question.imageAttribution}
            />
          )}

          <div className="sf-trivia-question-meta">
            <span className="question-label">
              QUICK TRIVIA
            </span>

            {participationAuth === "authenticated" &&
              question.pointsReward !== null && (
              <div className="sf-trivia-reward-chip">
                ★ {formatPoints(question.pointsReward)} Points
              </div>
            )}
          </div>

          {(
            participationAuth === "guest"
              ? !guestTriviaReveals[question.id]
              : participationAuth !== "authenticated" ||
                question.contentRevealed === false ||
                !["ACTIVE", "UNTIMED"].includes(
                  getTriviaActivity(
                    `QUESTION:${question.id}`,
                    question
                  ).sessionStatus ?? ""
                )
          ) && !triviaResults[getTriviaQuestionKey(question.id)] ? (
            <>
            <button
              type="button"
              className="sf-trivia-reveal-card"
              disabled={
                startingTriviaKey !== null ||
                triviaSubmittingId !== null ||
                selectedTriviaQuizLoading ||
                (
                  participationAuth !== "authenticated" &&
                  participationAuth !== "guest"
                ) ||
                ["EXPIRED", "COMPLETED", "CLOSED"].includes(
                  getTriviaActivity(
                    `QUESTION:${question.id}`,
                    question
                  ).sessionStatus ?? ""
                )
              }
              onClick={() =>
                void revealSingleTrivia(question.id)
              }
            >
              <img
                src={
                  question.previewImageUrl &&
                  !failedTriviaPreviewImages[
                    question.previewImageUrl
                  ]
                    ? question.previewImageUrl
                    : "/images/trivia/quick-trivia.svg"
                }
                alt="Quick Sports Trivia challenge preview"
                onError={() => {
                  const failedUrl =
                    question.previewImageUrl;

                  if (failedUrl) {
                    setFailedTriviaPreviewImages(
                      current =>
                        current[failedUrl]
                          ? current
                          : {
                              ...current,
                              [failedUrl]: true,
                            }
                    );
                  }
                }}
                width={1200}
                height={675}
                loading="lazy"
                decoding="async"
                style={{
                  display: "block",
                  width: "100%",
                  height: "auto",
                  aspectRatio: "16 / 9",
                  objectFit: "contain",
                  borderRadius: 12,
                  marginBottom: 12,
                }}
              />

              <strong>
                {question.previewTitle || "Quick Sports Trivia"}
              </strong>

              <span>
                1 question
                {question.durationSeconds
                  ? ` · ${question.durationSeconds} seconds`
                  : ""}
              </span>

              <span className="sf-trivia-reveal-action">
                {startingTriviaKey === `QUESTION:${question.id}`
                  ? "Opening..."
                  : getTriviaActivity(
                      `QUESTION:${question.id}`,
                      question
                    ).sessionStatus === "EXPIRED"
                    ? "Time's Up"
                    : getTriviaActivity(
                        `QUESTION:${question.id}`,
                        question
                      ).sessionStatus === "COMPLETED"
                      ? "Completed"
                      : getTriviaActivity(
                          `QUESTION:${question.id}`,
                          question
                        ).sessionStatus === "CLOSED"
                        ? "Closed"
                        : "Tap to Reveal Question"}
              </span>
            </button>

            {question.previewImageUrl &&
              !failedTriviaPreviewImages[
                question.previewImageUrl
              ] &&
              question.previewImageAttribution && (
                <TriviaImageCredit
                  attribution={
                    question.previewImageAttribution
                  }
                />
              )}
            </>
          ) : (
          <>
          <h2>{question.question}</h2>

          <div
            style={{
              display: "grid",
              gap: "10px",
              marginTop: "16px",
            }}
          >
            {question.options.map((option) => (
              <label
                      className={`sf-trivia-answer-option ${
                        triviaAnswers[getTriviaQuestionKey(question.id)] === option.value
                          ? "is-selected"
                          : ""
                      }`}
                      key={option.value}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                  padding: "12px 14px",
                  border: "1px solid #e5e7eb",
                  borderRadius: "10px",
                  cursor: triviaSubmittingId === getTriviaQuestionKey(question.id)
                    ? "not-allowed"
                    : "pointer",
                }}
              >
                <input
                  type="radio"
                  name={`trivia-${question.id}`}
                  value={option.value}
                  checked={
                    triviaAnswers[getTriviaQuestionKey(question.id)] ===
                    option.value
                  }
                  disabled={
                    triviaSubmittingId !== null ||
                    Boolean(triviaResults[getTriviaQuestionKey(question.id)]) ||
                    isTriviaSubmissionBlocked(
                      `QUESTION:${question.id}`
                    )
                  }
                  onChange={() =>
                    setTriviaAnswers((current) => ({
                      ...current,
                      [getTriviaQuestionKey(question.id)]: option.value,
                    }))
                  }
                />

                <span>
                  <strong>{option.value}.</strong>{" "}
                  {option.label}
                </span>
              </label>
            ))}
          </div>

          {triviaResults[getTriviaQuestionKey(question.id)] ? (
            <div
              role="status"
              className={`sf-trivia-feedback ${
                triviaResults[getTriviaQuestionKey(question.id)].isCorrect
                  ? "is-correct"
                  : "is-incorrect"
              }`}
            >
              <strong>
                {triviaResults[getTriviaQuestionKey(question.id)].isCorrect
                  ? `Correct! +${formatPoints(
                      triviaResults[getTriviaQuestionKey(question.id)].pointsAwarded
                    )} Fan Points`
                  : "Incorrect — keep going!"}
              </strong>

              {!triviaResults[getTriviaQuestionKey(question.id)].isCorrect && (
                <p className="sf-trivia-correct-answer">
                  Correct answer:{" "}
                  <strong>
                    {triviaResults[getTriviaQuestionKey(question.id)].feedbackAvailable === false
                          ? "Original answer details unavailable"
                          : triviaResults[getTriviaQuestionKey(question.id)].correctAnswer}
                  </strong>
                </p>
              )}

              {triviaResults[getTriviaQuestionKey(question.id)].explanation && (
                <p className="sf-trivia-explanation">
                  {triviaResults[getTriviaQuestionKey(question.id)].explanation}
                </p>
              )}

              <button
                type="button"
                className="sf-trivia-submit-button"
                style={{ marginTop: 12 }}
                onClick={() => {
                  const next = {
                    ...triviaResultsRef.current,
                  };

                  delete next[getTriviaQuestionKey(question.id)];

                  triviaResultsRef.current = next;
                  setTriviaResults(next);

                  setTriviaData((current) =>
                    current
                      ? {
                          ...current,
                          questions: current.questions.filter(
                            (item) => item.id !== question.id
                          ),
                        }
                      : current
                  );

                  void loadTrivia();
                }}
              >
                Continue
              </button>
            </div>
          ) : (
            <button
              type="button" className="sf-trivia-submit-button"
              disabled={
                !triviaAnswers[getTriviaQuestionKey(question.id)] ||
                triviaSubmittingId !== null ||
                isTriviaSubmissionBlocked(
                  `QUESTION:${question.id}`
                )
              }
              onClick={() =>
                handleTriviaAnswer(question.id)
              }
              style={{ marginTop: "16px" }}
            >
              {triviaSubmittingId === getTriviaQuestionKey(question.id)
                ? "Submitting..."
                : "Submit Answer"}
            </button>
          )}
          </>
          )}
        </div>
      ))}
      </div>
    ) : (
      !triviaQuizzesLoading &&
      triviaQuizzes.length === 0 &&
      !selectedTriviaQuiz ? (
        <div className="question-block sf-trivia-empty">
          <h2>You’re all caught up!</h2>
          <p>No available Trivia questions or quizzes.
            Check back soon.</p>
        </div>
      ) : null
    )}
   </>
 )}

        </div>

        {/* =======================================================
            RIGHT SIDEBAR
        ======================================================== */}

        <aside className="participate-side">
          <div className="participate-banner">
            <Sparkles size={27} />

            <h3>
              {participationAuth === "authenticated"
                ? "Earn while you watch."
                : "Get closer to the action."}
            </h3>

            <p>
              Make predictions, vote in polls and answer
              Trivia questions to enjoy SportyFanz.
              {participationAuth === "authenticated" &&
                " Registered fans can earn Fan Points."}
            </p>
          </div>

        </aside>
      </div>

      {participationPrompt && (
        <div
          role="presentation"
          onClick={() => setParticipationPrompt(null)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1000,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 20,
            background: "rgba(0, 20, 35, 0.65)",
          }}
        >
          <div
            ref={participationDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="participation-auth-title"
            onClick={(event) => event.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: 420,
              padding: 28,
              borderRadius: 16,
              background: "#ffffff",
              color: "#062f49",
              position: "relative",
              boxShadow: "0 20px 60px rgba(0,0,0,0.25)",
            }}
          >
            <button
              type="button"
              aria-label="Close participation dialog"
              onClick={() => setParticipationPrompt(null)}
              style={{
                position: "absolute",
                top: 10,
                right: 10,
                width: 36,
                height: 36,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                border: "none",
                borderRadius: 8,
                background: "transparent",
                color: "#062f49",
                fontSize: 28,
                lineHeight: 1,
                cursor: "pointer",
              }}
            >
              ×
            </button>

            <h2
              id="participation-auth-title"
              style={{
                marginBottom: 12,
                paddingTop: 10,
                paddingRight: 28,
              }}
            >
              Join the Action!
            </h2>

            <p style={{ lineHeight: 1.6, marginBottom: 22 }}>
              {participationPrompt === "prediction"
                ? "Join SportyFanz to submit your prediction."
                : "Join SportyFanz to submit your Trivia answer."}
            </p>

            <Link
              href="/onboarding"
              style={{
                display: "block",
                width: "100%",
                boxSizing: "border-box",
                padding: "12px 20px",
                borderRadius: 8,
                background: "#062f49",
                color: "#ffffff",
                textDecoration: "none",
                textAlign: "center",
                fontWeight: 600,
              }}
            >
              Join
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
