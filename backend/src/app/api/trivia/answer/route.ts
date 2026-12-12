import { getQuizPublicationDeadline } from "@/lib/trivia/quiz-publication-deadline";
import { NextResponse } from "next/server";
import { db } from "@/lib/prisma";

import {
  personalisedParticipation,
} from "@/lib/trivia/personalised-participation-service";
import {
  assertStandardQuizParticipation,
} from "@/lib/trivia/standard-participation-guard";

import {
  calculateTriviaQuizReward,
} from "@/lib/trivia/ai/reward-calculator";
import {
  isTriviaQuizFullyAvailable,
} from "@/lib/trivia/quiz-availability";
import { lockFanProfile } from "@/lib/accounting/lock-fan-profile";
import { getCurrentUserId } from "@/lib/auth";
import {
  getTriviaSessionStatus,
  type TriviaActivityTiming,
} from "@/lib/trivia/session-timing";

import {
  getQuizQuestionDurationSeconds,
} from "@/lib/trivia/question-timing-policy";
import {
  getQuizQuestionProgression,
} from "@/lib/trivia/quiz-question-progression";

function isValidTriviaId(
  value: unknown
): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= 2147483647
  );
}

async function respondToPersonalisedAnswer(
  userId: number,
  quizId: number,
  questionId: number,
  action: "ANSWER" | "RECOVER",
  selectedOption?: string
) {
  const respond = (
    body: Record<string, unknown>,
    status = 200
  ) =>
    NextResponse.json(body, {
      status,
      headers: {
        "Cache-Control": "private, no-store",
      },
    });

  try {
    const result = await personalisedParticipation({
      userId,
      quizId,
      questionId,
      action,
      selectedOption,
    });

    if (!("isCorrect" in result)) {
      throw new Error(
        "INVALID_PERSONALISED_ANSWER_RESPONSE"
      );
    }

    const profile = await db.orm.public.FanProfile
      .where({ userId })
      .first();

    if (!profile) {
      throw new Error("PROFILE_NOT_FOUND");
    }

    return respond({
      ...result,

      success: true,
      viewerUserId: userId,
      participationMode: "PERSONALISED",
      recovered: action === "RECOVER",
      feedbackAvailable: true,

      message: result.isCorrect
        ? `Correct answer! You earned ${result.pointsAwarded} Fan Points.`
        : "Not quite! No points were awarded.",

      balance: profile.currentPoints,
      totalPoints: profile.totalPoints,

      questionId,
      attemptId: questionId,

      individualQuizQuestion: true,
      sessionCompleted: true,
      sessionStatus: "COMPLETED",
      sessionExpiresAt: null,
      serverNow: new Date().toISOString(),
    });

  } catch (error) {
    const code =
      error instanceof Error
        ? error.message
        : "TRIVIA_ANSWER_FAILED";

    const errors: Record<
      string,
      { message: string; status: number }
    > = {
      USER_NOT_ACTIVE: {
        message: "Your account is not active.",
        status: 403,
      },
      PROFILE_NOT_FOUND: {
        message: "Fan profile not found.",
        status: 404,
      },
      QUIZ_NOT_AVAILABLE: {
        message: "Trivia quiz unavailable.",
        status: 404,
      },
      QUESTION_NOT_AVAILABLE: {
        message: "Trivia question unavailable.",
        status: 404,
      },
      INVALID_TRIVIA_TARGET: {
        message: "Invalid Trivia question.",
        status: 400,
      },
      INVALID_TRIVIA_OPTION: {
        message: "Select a valid answer.",
        status: 400,
      },
      TRIVIA_ANSWER_NOT_FOUND: {
        message: "No recorded answer was found.",
        status: 404,
      },
      ALREADY_ATTEMPTED: {
        message: "You have already answered this question.",
        status: 409,
      },
      TRIVIA_ACTIVITY_CLOSED: {
        message: "This Trivia quiz has closed.",
        status: 409,
      },
      TRIVIA_SESSION_REQUIRED: {
        message: "Start the question before answering.",
        status: 409,
      },
      TRIVIA_SESSION_EXPIRED: {
        message: "Your answering time has expired.",
        status: 409,
      },
      TRIVIA_QUESTION_OUT_OF_SEQUENCE: {
        message: "Continue with the next available question.",
        status: 409,
      },
      TRIVIA_SESSION_CHANGED: {
        message: "Your Trivia session has changed.",
        status: 409,
      },
    };

    const mapped = errors[code];

    if (mapped) {
      return respond({
        success: false,
        code,
        error: mapped.message,
      }, mapped.status);
    }

    console.error(
      "Personalised Trivia answer failed:",
      error
    );

    return respond({
      success: false,
      code: "TRIVIA_ANSWER_FAILED",
      error:
        "Unable to process your Trivia answer.",
    }, 500);
  }
}

const VALID_OPTIONS = ["A", "B", "C", "D"] as const;
type TriviaOption = (typeof VALID_OPTIONS)[number];

/*
 * Recover a previously recorded Trivia answer.
 *
 * This endpoint is read-only. It must never create attempts,
 * award points, modify balances or extend Trivia sessions.
 */
export async function GET(request: Request) {
  const respond = (
    body: Record<string, unknown>,
    status = 200
  ) =>
    NextResponse.json(body, {
      status,
      headers: {
        "Cache-Control": "private, no-store",
      },
    });

  try {
    const userId = await getCurrentUserId();

    if (!userId) {
      return respond({
        error: "Please log in to recover your Trivia answer.",
        code: "AUTH_REQUIRED",
      }, 401);
    }

    const expectedViewer =
      request.headers.get("X-Trivia-Viewer");

    if (
      expectedViewer !== null &&
      expectedViewer !== String(userId)
    ) {
      return respond({
        error: "Your signed-in account has changed.",
        code: "TRIVIA_IDENTITY_CHANGED",
      }, 409);
    }

    const params =
      new URL(request.url).searchParams;

    const participationMode =
      params.get("participationMode") ?? "STANDARD";

    if (
      participationMode !== "STANDARD" &&
      participationMode !== "PERSONALISED"
    ) {
      return respond({
        code: "INVALID_PARTICIPATION_MODE",
        error: "Invalid Trivia participation mode.",
      }, 400);
    }

    const rawQuestionId =
      params.get("questionId");

    const questionId = Number(rawQuestionId);

    if (
      !rawQuestionId ||
      !/^[0-9]+$/.test(rawQuestionId) ||
      !Number.isSafeInteger(questionId) ||
      questionId <= 0 ||
      questionId > 2147483647
    ) {
      return respond({
        error: "Invalid Trivia question.",
        code: "INVALID_QUESTION_ID",
      }, 400);
    }

    if (participationMode === "PERSONALISED") {
      const rawQuizId = params.get("quizId");
      const quizId = Number(rawQuizId);

      if (
        !rawQuizId ||
        !/^[0-9]+$/.test(rawQuizId) ||
        !isValidTriviaId(quizId)
      ) {
        return respond({
          code: "INVALID_QUIZ_ID",
          error: "Invalid Trivia quiz.",
        }, 400);
      }

      return respondToPersonalisedAnswer(
        userId,
        quizId,
        questionId,
        "RECOVER"
      );
    }

    const user = await db.orm.public.User
      .where({ id: userId })
      .first();

    if (!user || user.status !== "ACTIVE") {
      return respond({
        error: "Your account is not active.",
        code: "USER_NOT_ACTIVE",
      }, 403);
    }

    // Never reveal answer information unless this fan
    // has an existing recorded attempt.
    const attempt = await db.orm.public.TriviaAttempt
      .where({ questionId, userId })
      .first();

    if (!attempt) {
      return respond({
        error: "No recorded answer was found.",
        code: "TRIVIA_ATTEMPT_NOT_FOUND",
      }, 404);
    }

    // Recovery remains available if the activity has
    // subsequently closed or its countdown has expired.
    const question = await db.orm.public.TriviaQuestion
      .where({ id: questionId })
      .first();

    if (!question) {
      return respond({
        error: "The recorded question is unavailable.",
        code: "TRIVIA_QUESTION_NOT_FOUND",
      }, 404);
    }

    const profile = await db.orm.public.FanProfile
      .where({ userId })
      .first();

    if (!profile) {
      return respond({
        error: "Fan profile not found.",
        code: "PROFILE_NOT_FOUND",
      }, 404);
    }

    const legacySession =
      question.quizId !== null
        ? await db.orm.public.TriviaSession
            .where({
              userId,
              questionId: null,
              quizId: question.quizId,
            })
            .first()
        : null;

    const individualQuizQuestion =
      question.quizId !== null && !legacySession;

    const session =
      legacySession ??
      await db.orm.public.TriviaSession
        .where({
          userId,
          questionId,
          quizId: null,
        })
        .first();

    const correctAnswers: Record<string, string> = {
      A: question.optionA,
      B: question.optionB,
      C: question.optionC,
      D: question.optionD,
    };

    // Recorded correctness and awarded points are authoritative.
    // Suppress current answer details if they contradict the
    // original recorded correctness.
    const feedbackConsistent =
      (
        question.correctOption === attempt.selectedOption
      ) === attempt.isCorrect;

    const sessionCompleted =
      question.quizId === null ||
      individualQuizQuestion ||
      Boolean(session?.completedAt);

    return respond({
      success: true,
      recovered: true,
      viewerUserId: userId,
      message: attempt.isCorrect
        ? `Correct answer! You earned ${attempt.pointsAwarded} Fan Points.`
        : "Not quite! No points were awarded.",
      isCorrect: attempt.isCorrect,
      selectedOption: attempt.selectedOption,
      correctOption: feedbackConsistent
        ? question.correctOption
        : "",
      correctAnswer: feedbackConsistent
        ? correctAnswers[question.correctOption] ?? ""
        : "",
      explanation: feedbackConsistent
        ? question.explanation
        : null,
      feedbackAvailable: feedbackConsistent,
      pointsAwarded: attempt.pointsAwarded,
      quizRewardSummary: null,
      balance: profile.currentPoints,
      totalPoints: profile.totalPoints,
      questionId: attempt.questionId,
      attemptId: attempt.id,
      sessionCompleted,
      individualQuizQuestion,
      sessionStatus: sessionCompleted
        ? "COMPLETED"
        : undefined,
      sessionExpiresAt: session?.expiresAt ?? null,
      serverNow: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Trivia answer recovery failed:", error);

    return respond({
      error: "Unable to recover your recorded Trivia answer.",
      code: "TRIVIA_RECOVERY_FAILED",
    }, 500);
  }
}

export async function POST(request: Request) {
  try {
    const userId = await getCurrentUserId();

    if (!userId) {
      return NextResponse.json(
        { error: "Please log in to answer Trivia." },
        { status: 401 }
      );
    }

    const expectedViewer =
      request.headers.get("X-Trivia-Viewer");

    if (
      expectedViewer !== null &&
      expectedViewer !== String(userId)
    ) {
      return NextResponse.json(
        {
          error: "Your signed-in account has changed.",
          code: "TRIVIA_IDENTITY_CHANGED",
        },
        {
          status: 409,
          headers: {
            "Cache-Control": "private, no-store",
          },
        }
      );
    }

    let body: unknown;

    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid request body." },
        { status: 400 }
      );
    }

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body)
    ) {
      return NextResponse.json(
        { error: "Invalid request body." },
        { status: 400 }
      );
    }

    const input = body as Record<string, unknown>;

    const questionId = input.questionId;
    const selectedOption = input.selectedOption;

    if (
      typeof questionId !== "number" ||
      !Number.isSafeInteger(questionId) ||
      questionId <= 0 ||
      questionId > 2147483647 ||
      typeof selectedOption !== "string" ||
      !VALID_OPTIONS.includes(
        selectedOption as TriviaOption
      )
    ) {
      return NextResponse.json(
        { error: "Select a valid answer." },
        { status: 400 }
      );
    }

    const participationMode =
      input.participationMode ?? "STANDARD";

    if (
      participationMode !== "STANDARD" &&
      participationMode !== "PERSONALISED"
    ) {
      return NextResponse.json(
        {
          code: "INVALID_PARTICIPATION_MODE",
          error: "Invalid Trivia participation mode.",
        },
        {
          status: 400,
          headers: {
            "Cache-Control": "private, no-store",
          },
        }
      );
    }

    if (participationMode === "PERSONALISED") {
      const quizId = input.quizId;

      if (!isValidTriviaId(quizId)) {
        return NextResponse.json(
          {
            code: "INVALID_QUIZ_ID",
            error: "Invalid Trivia quiz.",
          },
          {
            status: 400,
            headers: {
              "Cache-Control": "private, no-store",
            },
          }
        );
      }

      return respondToPersonalisedAnswer(
        userId,
        quizId,
        questionId,
        "ANSWER",
        selectedOption
      );
    }

    const result = await db.transaction(async (tx) => {
      const user = await tx.orm.public.User
        .where({ id: userId })
        .first();

      if (!user || user.status !== "ACTIVE") {
        throw new Error("USER_NOT_ACTIVE");
      }

      const profile = await lockFanProfile(tx, userId);

      if (!profile) {
        throw new Error("PROFILE_NOT_FOUND");
      }

      // Coordinate answer submission with administrator Close.
      // The conditional UPDATE is intended to hold the question row
      // lock until the transaction commits or rolls back.
      const question = await tx.orm.public.TriviaQuestion
        .where({
          id: questionId,
          status: "ACTIVE",
        })
        .update({ status: "ACTIVE" });

        
        if (!question || question.status !== "ACTIVE") {
          throw new Error("QUESTION_NOT_AVAILABLE");
        }

        const now = Date.now();

       if (
         question.startsAt &&
         new Date(question.startsAt).getTime() > now
       ) {
        throw new Error("QUESTION_NOT_STARTED");
       }

      if (
        question.endsAt &&
        new Date(question.endsAt).getTime() <= now
      ) {
        throw new Error("QUESTION_DEADLINE_PASSED");
      }


      // Quiz questions must also satisfy their parent quiz schedule.
      // Independent Trivia questions have quizId === null.
      if (question.quizId !== null) {
        const quizLockPlan = db.raw.sql`
          SELECT "id"
          FROM "public"."trivia_quizzes"
          WHERE "id" = ${question.quizId}
          FOR UPDATE
        `
          .returnsRow({
            id: "pg/int4@1",
          })
          .build();

        let quizLocked = false;

        for await (const row of tx.query(quizLockPlan)) {
          if (row.id === question.quizId) {
            quizLocked = true;
          }
        }

        if (!quizLocked) {
          throw new Error("QUIZ_NOT_AVAILABLE");
        }

        const quiz = await tx.orm.public.TriviaQuiz
          .where({ id: question.quizId })
          .first();

        if (!quiz || quiz.status !== "ACTIVE") {
          throw new Error("QUIZ_NOT_AVAILABLE");
        }
      }

      if (question.quizId !== null) {
        await assertStandardQuizParticipation(
          tx,
          userId,
          question.quizId
        );
      }

      let activity: TriviaActivityTiming = question;

      // Recheck all deadlines after acquiring the required locks.
      const submissionTime = Date.now();

      if (
        question.endsAt &&
        new Date(question.endsAt).getTime() <= submissionTime
      ) {
        throw new Error("QUESTION_DEADLINE_PASSED");
      }

      if (question.quizId !== null) {
        const quiz = await tx.orm.public.TriviaQuiz
          .where({ id: question.quizId })
          .first();

        if (!quiz || quiz.status !== "ACTIVE") {
          throw new Error("QUIZ_NOT_AVAILABLE");
        }

        activity = quiz;

        if (
          quiz.startsAt &&
          new Date(quiz.startsAt).getTime() > submissionTime
        ) {
          throw new Error("QUIZ_NOT_STARTED");
        }

        if (
          quiz.endsAt &&
          new Date(quiz.endsAt).getTime() <= submissionTime
        ) {
          throw new Error("QUIZ_DEADLINE_PASSED");
        }
      }

      const existingAttempt = await tx.orm.public.TriviaAttempt
        .where({ questionId, userId })
        .first();

      if (existingAttempt) {
        throw new Error("ALREADY_ATTEMPTED");
      }

      const legacyQuizSession =
        question.quizId !== null
          ? await tx.orm.public.TriviaSession
              .where({
                userId,
                questionId: null,
                quizId: question.quizId,
              })
              .first()
          : null;

      const individualQuizQuestion =
        question.quizId !== null &&
        !legacyQuizSession;

      if (individualQuizQuestion) {
        const publicationDeadline =
          getQuizPublicationDeadline(
            activity.endsAt,
            question.endsAt
          );

        activity = {
          ...question,
          durationSeconds:
            getQuizQuestionDurationSeconds(),
          endsAt: publicationDeadline,
        };
      }

      const sessionTarget =
        question.quizId === null ||
        individualQuizQuestion
          ? {
              questionId: question.id,
              quizId: null,
            }
          : {
              questionId: null,
              quizId: question.quizId,
            };

      const session = await tx.orm.public.TriviaSession
        .where({
          userId,
          ...sessionTarget,
        })
        .first();

      // Acquire the session row lock after the profile and
      // activity locks, preserving the existing lock order.
      if (session) {
        const sessionLockPlan = db.raw.sql`
          SELECT "id"
          FROM "public"."trivia_sessions"
          WHERE "id" = ${session.id}
            AND "userId" = ${userId}
          FOR UPDATE
        `.returnsRow({
          id: "pg/int4@1",
        }).build();

        let sessionLocked = false;

        for await (
          const row of tx.query(sessionLockPlan)
        ) {
          if (row.id === session.id) {
            sessionLocked = true;
          }
        }

        if (!sessionLocked) {
          throw new Error("TRIVIA_SESSION_REQUIRED");
        }
      }

      const currentSession = session
        ? await tx.orm.public.TriviaSession
            .where({
              id: session.id,
              userId,
              ...sessionTarget,
            })
            .first()
        : null;

      if (session && !currentSession) {
        throw new Error("TRIVIA_SESSION_REQUIRED");
      }

      const quizQuestions =
        question.quizId !== null
          ? await tx.orm.public.TriviaQuestion
              .where({ quizId: question.quizId })
              .all()
          : [];

      const progressionAttempts =
        individualQuizQuestion
          ? await tx.orm.public.TriviaAttempt
              .where({ userId })
              .all()
          : [];

      const progressionSessions =
        individualQuizQuestion
          ? await tx.orm.public.TriviaSession
              .where({
                userId,
                quizId: null,
              })
              .all()
          : [];

      // Capture acceptance time after all required
      // session and quiz availability reads.
      // Never trust a client-provided timestamp.
      const acceptedAt = Date.now();

      if (
        question.startsAt &&
        new Date(question.startsAt).getTime() > acceptedAt
      ) {
        throw new Error("QUESTION_NOT_STARTED");
      }

      if (
        question.endsAt &&
        new Date(question.endsAt).getTime() <= acceptedAt
      ) {
        throw new Error("QUESTION_DEADLINE_PASSED");
      }

      if (
        question.quizId !== null &&
        !isTriviaQuizFullyAvailable(
          quizQuestions,
          acceptedAt
        )
      ) {
        throw new Error("TRIVIA_ACTIVITY_CLOSED");
      }

      if (individualQuizQuestion) {
        if (!currentSession) {
          throw new Error("TRIVIA_SESSION_REQUIRED");
        }

        const progression =
          getQuizQuestionProgression(
            quizQuestions,
            progressionAttempts,
            progressionSessions,
            acceptedAt
          );

        const target = progression.questions.find(
          (item) => item.questionId === question.id
        );

        if (target?.timedOut) {
          throw new Error("TRIVIA_SESSION_EXPIRED");
        }

        if (
          progression.nextQuestionId !== question.id
        ) {
          throw new Error(
            "TRIVIA_QUESTION_OUT_OF_SEQUENCE"
          );
        }
      }

      const sessionStatus = getTriviaSessionStatus(
        activity,
        currentSession ?? null,
        acceptedAt
      );

      if (sessionStatus === "NOT_STARTED") {
        throw new Error("TRIVIA_SESSION_REQUIRED");
      }

      if (sessionStatus === "EXPIRED") {
        throw new Error("TRIVIA_SESSION_EXPIRED");
      }

      if (sessionStatus === "COMPLETED") {
        throw new Error("TRIVIA_SESSION_COMPLETED");
      }

      if (sessionStatus === "CLOSED") {
        throw new Error("TRIVIA_ACTIVITY_CLOSED");
      }

      if (
        sessionStatus !== "ACTIVE" &&
        sessionStatus !== "UNTIMED"
      ) {
        throw new Error("TRIVIA_SESSION_REQUIRED");
      }

      const isCorrect =
        question.correctOption === selectedOption;

      let pointsAwarded = isCorrect
        ? question.pointsReward
        : 0;

      let quizRewardSummary: {
        maximumReward: number;
        earnedReward: number;
        correctAnswers: number;
        totalQuestions: number;
      } | null = null;

      if (question.quizId !== null) {
        const automationRewardPlan = db.raw.sql`
          SELECT
            j."settingsSnapshot",
            p."questionCount"
          FROM "public"."trivia_automation_publications" p
          INNER JOIN "public"."trivia_generation_jobs" j
            ON j."id" = p."jobId"
          WHERE p."quizId" = ${question.quizId}
            AND p."format" = 'MULTIPLE'
        `.returnsRow({
          settingsSnapshot: "pg/text@1",
          questionCount: "pg/int4@1",
        }).build();

        let automationReward: {
          settingsSnapshot: string;
          questionCount: number;
        } | null = null;

        for await (
          const row of tx.query(automationRewardPlan)
        ) {
          automationReward = row;
        }

        if (automationReward) {
          const snapshot = JSON.parse(
            automationReward.settingsSnapshot
          );

          if (
            !snapshot ||
            !Number.isSafeInteger(
              snapshot.multipleQuizTotalReward
            ) ||
            snapshot.multipleQuizTotalReward < 0 ||
            snapshot.multipleQuizTotalReward > 100 ||
            automationReward.questionCount !==
              quizQuestions.length
          ) {
            throw new Error(
              "INVALID_AI_TRIVIA_REWARD_CONFIGURATION"
            );
          }

          const quizAttemptsPlan = db.raw.sql`
            SELECT
              a."isCorrect",
              a."pointsAwarded"
            FROM "public"."trivia_attempts" a
            INNER JOIN "public"."trivia_questions" q
              ON q."id" = a."questionId"
            WHERE a."userId" = ${userId}
              AND q."quizId" = ${question.quizId}
          `.returnsRow({
            isCorrect: "pg/bool@1",
            pointsAwarded: "pg/int4@1",
          }).build();

          let previousCorrectAnswers = 0;
          let previouslyAwarded = 0;

          for await (
            const row of tx.query(quizAttemptsPlan)
          ) {
            if (row.isCorrect) {
              previousCorrectAnswers += 1;
            }

            previouslyAwarded += row.pointsAwarded;
          }

          const expectedPreviousReward = Math.floor(
          previousCorrectAnswers *
          snapshot.multipleQuizTotalReward /
          automationReward.questionCount
        );

        if (
          previouslyAwarded !== expectedPreviousReward
        ) {
          throw new Error(
            "INVALID_AI_TRIVIA_REWARD_HISTORY"
          );
        }

        const reward = calculateTriviaQuizReward({
            totalQuestions: automationReward.questionCount,
            correctAnswers:
              previousCorrectAnswers +
              (isCorrect ? 1 : 0),
            maximumReward:
              snapshot.multipleQuizTotalReward,
            previouslyAwarded,
          });

          pointsAwarded = reward.additionalReward;

          quizRewardSummary = {
            maximumReward: reward.maximumReward,
            earnedReward: reward.earnedReward,
            correctAnswers: reward.correctAnswers,
            totalQuestions: reward.totalQuestions,
          };
        }
      }

      const balance =
        profile.currentPoints + pointsAwarded;

      const totalPoints =
        profile.totalPoints + pointsAwarded;

      const attempt = await tx.orm.public.TriviaAttempt.create({
        questionId,
        userId,
        selectedOption,
        isCorrect,
        pointsAwarded,
      });

      if (isCorrect && pointsAwarded > 0) {
        await tx.orm.public.PointTransaction.create({
          userId,
          type: "PARTICIPATION",
          points: pointsAwarded,
          description: `Correct Trivia answer: ${question.question}`,
          referenceId: String(attempt.id),
          referenceType: "TRIVIA_ATTEMPT",
          balanceAfter: balance,
        });
      }

      if (pointsAwarded > 0) {
        await tx.orm.public.FanProfile
          .where({ userId })
          .update({
            currentPoints: balance,
            totalPoints,
          });
      }

      let sessionCompleted = false;

      if (currentSession) {
        if (
          question.quizId === null ||
          individualQuizQuestion
        ) {
          // Standalone and individually timed quiz
          // question sessions finish after one answer.
          sessionCompleted = true;
        } else {
          const quizQuestions =
            await tx.orm.public.TriviaQuestion
              .where({
                quizId: question.quizId,
              })
              .all();

          const userAttempts =
            await tx.orm.public.TriviaAttempt
              .where({ userId })
              .all();

          const attemptedIds = new Set(
            userAttempts.map(
              (item) => item.questionId
            )
          );

          sessionCompleted =
            quizQuestions.length > 0 &&
            quizQuestions.every(
              (item) => attemptedIds.has(item.id)
            );
        }

        if (sessionCompleted) {
          const completedSession =
            await tx.orm.public.TriviaSession
              .where({
                id: currentSession.id,
                userId,
                completedAt: null,
              })
              .update({
                completedAt:
                  new Date(acceptedAt).toISOString(),
              });

          if (!completedSession) {
            throw new Error(
              "TRIVIA_SESSION_CHANGED"
            );
          }
        }
      }

      const correctAnswers: Record<string, string> = {
        A: question.optionA,
        B: question.optionB,
        C: question.optionC,
        D: question.optionD,
      };

      return {
        isCorrect,
        selectedOption,
        correctOption: question.correctOption,
        correctAnswer:
          correctAnswers[question.correctOption] ?? "",
        explanation: question.explanation,
        pointsAwarded,
        quizRewardSummary,
        balance,
        totalPoints,
        questionId: question.id,
        attemptId: attempt.id,
        sessionCompleted,
        individualQuizQuestion,
        sessionStatus: sessionCompleted
          ? "COMPLETED"
          : sessionStatus,
        sessionExpiresAt:
          currentSession?.expiresAt ?? null,
        serverNow: new Date().toISOString(),
      };
    });

    return NextResponse.json({
      success: true,
      viewerUserId: userId ?? null,
      message: result.isCorrect
        ? result.quizRewardSummary
          ? `Correct answer! Quiz reward: ${result.quizRewardSummary.earnedReward} of ${result.quizRewardSummary.maximumReward} Fan Points earned.`
          : `Correct answer! You earned ${result.pointsAwarded} Fan Points.`
        : "Not quite! No points were awarded.",
      ...result,
    }, {
      headers: {
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof Error) {
      const errors: Record<
        string,
        { message: string; status: number }
      > = {
        PERSONALISED_TRIVIA_REQUIRED: {
          message: "Continue with your personalised Trivia quiz.",
          status: 409,
        },
        USER_NOT_ACTIVE: {
          message: "Your account is not active.",
          status: 403,
        },
        PROFILE_NOT_FOUND: {
          message: "Fan profile not found.",
          status: 404,
        },
        QUESTION_NOT_AVAILABLE: {
          message: "This Trivia question is not available.",
          status: 404,
        },
        QUIZ_NOT_AVAILABLE: {
          message: "This Trivia quiz is not available.",
          status: 404,
        },
        QUIZ_NOT_STARTED: {
          message: "This Trivia quiz has not started yet.",
          status: 409,
        },
        QUIZ_DEADLINE_PASSED: {
          message: "This Trivia quiz has closed.",
          status: 409,
        },
        TRIVIA_SESSION_REQUIRED: {
          message: "Start this Trivia activity before submitting an answer.",
          status: 409,
        },
        TRIVIA_QUESTION_OUT_OF_SEQUENCE: {
          message: "Continue with your next available question.",
          status: 409,
        },
        TRIVIA_SESSION_EXPIRED: {
          message: "Time is up! Your Trivia countdown has expired.",
          status: 409,
        },
        TRIVIA_SESSION_COMPLETED: {
          message: "You have already completed this Trivia activity.",
          status: 409,
        },
        TRIVIA_ACTIVITY_CLOSED: {
          message: "This Trivia activity is now closed.",
          status: 409,
        },
        TRIVIA_SESSION_CHANGED: {
          message: "Your Trivia session changed. Refresh and try again.",
          status: 409,
        },
        ALREADY_ATTEMPTED: {
          message: "You have already answered this question.",
          status: 409,
        },
        QUESTION_NOT_STARTED: {
          message: "This Trivia question is not available yet.",
          status: 409,
        },
        QUESTION_DEADLINE_PASSED: {
          message: "The deadline has passed. This Trivia question is now closed.",
        status: 409,
        },
      };

      const knownError = errors[error.message];

      if (knownError) {
        return NextResponse.json(
          {
            error: knownError.message,
            code: error.message,
          },
          { status: knownError.status }
        );
      }
    }

    console.error("POST /api/trivia/answer error:", error);

    return NextResponse.json(
      { error: "Failed to submit your Trivia answer." },
      { status: 500 }
    );
  }
}