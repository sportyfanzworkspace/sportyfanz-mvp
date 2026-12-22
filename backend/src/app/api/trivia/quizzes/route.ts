import { NextResponse } from "next/server";
import {
  getTriviaImageAttributions,
} from "@/lib/trivia/ai/image-attribution-service";
import { db } from "@/lib/prisma";

import {
  getPersonalisedProgression,
} from "@/lib/trivia/personalised-progression";
import {
  getAIQuizRewards,
} from "@/lib/trivia/ai/quiz-reward-service";
import {
  isTriviaQuizFullyAvailable,
} from "@/lib/trivia/quiz-availability";
import { getCurrentUserId } from "@/lib/auth";
import { buildTriviaSessionResponse } from "@/lib/trivia/session-response";
import {
  getQuizQuestionProgression,
} from "@/lib/trivia/quiz-question-progression";
import {
  getQuizQuestionDurationSeconds,
  getQuizMaximumAnsweringSeconds,
} from "@/lib/trivia/question-timing-policy";

async function getAssignedQuizProgress(
  userId: number,
  availableQuizIds: Set<number>
) {
  const assignments = (
    await db.orm.public.TriviaQuizAssignment
      .where({ userId })
      .all()
  ).filter(
    item => availableQuizIds.has(item.quizId)
  );

  const assignmentIds = new Set(
    assignments.map(item => item.id)
  );

  const questionsByAssignment = new Map<
    number,
    Awaited<
      ReturnType<typeof loadAssignedQuestions>
    >
  >();

  async function loadAssignedQuestions(
    assignmentId: number
  ) {
    return db.orm.public.TriviaQuizAssignmentQuestion
      .where({ assignmentId })
      .all();
  }

  for (const assignmentId of assignmentIds) {
    questionsByAssignment.set(
      assignmentId,
      await loadAssignedQuestions(assignmentId)
    );
  }

  const now = Date.now();

  return new Map(
    assignments.map(assignment => {
      const questions =
        questionsByAssignment.get(assignment.id) ?? [];

      if (
        questions.length !== assignment.questionCount
      ) {
        throw new Error(
          "INVALID_TRIVIA_ASSIGNMENT"
        );
      }

      const progression =
        getPersonalisedProgression(
          questions,
          now
        );

      return [
        assignment.quizId,
        {
          participationMode: "PERSONALISED" as const,
          timingMode: "INDIVIDUAL_QUESTION" as const,

          questionCount: assignment.questionCount,
          maxPoints: assignment.maximumReward,
          rewardMode: "PROPORTIONAL" as const,

          questionDurationSeconds:
            assignment.questionDurationSeconds,

          maximumAnsweringSeconds:
            assignment.questionCount *
            assignment.questionDurationSeconds,

          completedCount:
            progression.resolvedCount,

          earnedPoints:
            progression.earnedPoints,

          isCompleted:
            progression.isCompleted,

          hasStarted: questions.some(
            item => item.startedAt !== null
          ),
        },
      ] as const;
    })
  );
}

export async function GET() {
  try {
    const userId = await getCurrentUserId();
    if (userId) {
      const user = await db.orm.public.User
        .where({ id: userId })
        .first();

      if (!user || user.status !== "ACTIVE") {
        return NextResponse.json(
          { error: "Your account is not active." },
          { status: 403 }
        );
      }
    }

    const now = Date.now();

    const activeQuizzes = await db.orm.public.TriviaQuiz
      .where({ status: "ACTIVE" })
      .all();

    const availableQuizzes = activeQuizzes.filter((quiz) => {
      const hasStarted =
        !quiz.startsAt ||
        new Date(quiz.startsAt).getTime() <= now;

      const hasNotEnded =
        !quiz.endsAt ||
        new Date(quiz.endsAt).getTime() > now;

      return hasStarted && hasNotEnded;
    });

    const quizIds = new Set(
      availableQuizzes.map((quiz) => quiz.id)
    );

    const aiRewards = await getAIQuizRewards(
      [...quizIds]
    );

    const questions = quizIds.size
      ? await db.orm.public.TriviaQuestion
          .all()
      : [];

    const availableQuestions = questions.filter(
      (question) =>
        question.quizId !== null &&
        quizIds.has(question.quizId)
    );

    const attempts = userId
      ? await db.orm.public.TriviaAttempt
          .where({ userId })
          .all()
      : [];

    const sessions = userId
      ? await db.orm.public.TriviaSession
          .where({ userId, questionId: null })
          .all()
      : [];

    const sessionsByQuiz = new Map(
      sessions.map((session) => [
        session.quizId,
        session,
      ])
    );

    const individualSessions = userId && quizIds.size
      ? await db.orm.public.TriviaSession
          .where({ userId, quizId: null })
          .all()
      : [];

    const individualSessionsByQuestion = new Map(
      individualSessions.map((session) => [
        session.questionId,
        session,
      ])
    );

    const attemptedQuestionIds = new Set(
      attempts.map((attempt) => attempt.questionId)
    );

    const suppressedCoverIds = new Set<number>();

    const coverCredits =
      await getTriviaImageAttributions(
        availableQuizzes.map(quiz => ({
          id: quiz.id,
          imageUrl: quiz.coverImageUrl,
        })),
        "QUIZ_COVER",
        undefined,
        suppressedCoverIds
      );

    const assignedProgress = userId
      ? await getAssignedQuizProgress(
          userId,
          new Set(
            availableQuizzes.map(quiz => quiz.id)
          )
        )
      : null;

    const responseTime = Date.now();

    const items = availableQuizzes
      .filter((quiz) =>
        (!quiz.endsAt ||
          Date.parse(quiz.endsAt) > responseTime) &&
        isTriviaQuizFullyAvailable(
          availableQuestions.filter(
            (question) => question.quizId === quiz.id
          ),
          responseTime
        )
      )
      .map((quiz) => {
        const quizQuestions = availableQuestions.filter(
          (question) => question.quizId === quiz.id
        );

        const personalised =
          assignedProgress?.get(quiz.id);

        if (personalised) {
          return {
            id: quiz.id,
            title: quiz.title,
            description: quiz.description,
            coverImageUrl: suppressedCoverIds.has(quiz.id)
              ? null
              : quiz.coverImageUrl,
            coverImageAttribution:
              coverCredits.get(quiz.id) ?? null,

            startsAt: quiz.startsAt,
            endsAt: quiz.endsAt,

            participationMode:
              personalised.participationMode,

            timingMode:
              personalised.timingMode,

            questionCount:
              personalised.questionCount,

            rewardMode:
              personalised.rewardMode,

            maxPoints:
              personalised.maxPoints,

            completedCount:
              personalised.completedCount,

            earnedPoints:
              personalised.earnedPoints,

            isCompleted:
              personalised.isCompleted,

            durationSeconds:
              personalised.questionDurationSeconds,

            questionDurationSeconds:
              personalised.questionDurationSeconds,

            maximumAnsweringSeconds:
              personalised.maximumAnsweringSeconds,

            sessionStatus:
              personalised.isCompleted
                ? "COMPLETED"
                : personalised.hasStarted
                  ? "ACTIVE"
                  : "NOT_STARTED",

            session: null,
            remainingSeconds: null,
          };
        }

        const completedQuestions = quizQuestions.filter(
          (question) => attemptedQuestionIds.has(question.id)
        );

        const earnedPoints = attempts
          .filter((attempt) =>
            quizQuestions.some(
              (question) => question.id === attempt.questionId
            )
          )
          .reduce(
            (sum, attempt) => sum + attempt.pointsAwarded,
            0
          );

        const legacySession =
          sessionsByQuiz.get(quiz.id) ?? null;

        const individualMode = !legacySession;

        const quizQuestionIds = new Set(
          quizQuestions.map((question) => question.id)
        );

        const quizAttempts = attempts.filter(
          (attempt) =>
            quizQuestionIds.has(attempt.questionId)
        );

        const quizIndividualSessions =
          quizQuestions.flatMap((question) => {
            const session =
              individualSessionsByQuestion.get(question.id);

            return session ? [session] : [];
          });

        const progression =
          userId && individualMode
            ? getQuizQuestionProgression(
                quizQuestions,
                quizAttempts,
                quizIndividualSessions,
                responseTime
              )
            : null;

        const completedCount =
          progression?.resolvedCount ??
          completedQuestions.length;

        const isCompleted =
          progression?.isCompleted ??
          (
            quizQuestions.length > 0 &&
            completedQuestions.length === quizQuestions.length
          );

        const hasStarted =
          quizIndividualSessions.length > 0 ||
          completedCount > 0;

        const timing = buildTriviaSessionResponse(
          quiz,
          legacySession,
          responseTime,
          Boolean(userId),
          isCompleted
        );

        const aiReward = aiRewards.get(quiz.id);

        if (
          aiReward &&
          aiReward.questionCount !== quizQuestions.length
        ) {
          throw new Error(
            "INVALID_AI_TRIVIA_QUESTION_COUNT"
          );
        }

        return {
          id: quiz.id,
          title: quiz.title,
          description: quiz.description,
          coverImageUrl: suppressedCoverIds.has(quiz.id)
              ? null
              : quiz.coverImageUrl,
          coverImageAttribution:
            coverCredits.get(quiz.id) ?? null,
          startsAt: quiz.startsAt,
          endsAt: quiz.endsAt,
          questionCount: quizQuestions.length,
          rewardMode: aiReward
            ? "PROPORTIONAL"
            : "PER_QUESTION",
          maxPoints: userId
            ? (
                aiReward?.maximumReward ??
                quizQuestions.reduce(
                  (sum, question) =>
                    sum + question.pointsReward,
                  0
                )
              )
            : null,
          completedCount: userId
            ? completedCount
            : null,
          earnedPoints: userId ? earnedPoints : null,
          ...timing,
          ...(individualMode
            ? {
                durationSeconds:
                  getQuizQuestionDurationSeconds(),
                sessionStatus: userId
                  ? isCompleted
                    ? "COMPLETED"
                    : hasStarted
                      ? "ACTIVE"
                      : "NOT_STARTED"
                  : null,
                session: null,
                remainingSeconds: null,
              }
            : {}),
          timingMode: individualMode
            ? "INDIVIDUAL_QUESTION"
            : "LEGACY_SHARED",
          questionDurationSeconds: individualMode
            ? getQuizQuestionDurationSeconds()
            : null,
          maximumAnsweringSeconds: individualMode
            ? getQuizMaximumAnsweringSeconds(
                quizQuestions.length
              )
            : legacySession.durationSeconds,
          isCompleted: userId
            ? isCompleted
            : null,
        };
      })
      .filter((quiz) => quiz.questionCount > 0)
      .sort(
        (a, b) =>
          new Date(a.endsAt ?? 0).getTime() -
          new Date(b.endsAt ?? 0).getTime()
      );

    return NextResponse.json({
      success: true,
      viewerUserId: userId ?? null,
      serverNow: new Date(responseTime).toISOString(),
      quizzes: items,
    }, {
      headers: {
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("GET /api/trivia/quizzes error:", error);

    return NextResponse.json(
      { error: "Unable to load Trivia quizzes." },
      { status: 500 }
    );
  }
}
