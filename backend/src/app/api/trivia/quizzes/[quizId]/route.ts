import { NextResponse } from "next/server";
import {
  getTriviaImageAttributions,
} from "@/lib/trivia/ai/image-attribution-service";
import { db } from "@/lib/prisma";

import {
  ensurePersonalisedTriviaAssignment,
} from "@/lib/trivia/personalised-assignment-service";

import {
  personalisedParticipation,
} from "@/lib/trivia/personalised-participation-service";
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

type RouteContext = {
  params: Promise<{ quizId: string }>;
};

export async function GET(
  _request: Request,
  context: RouteContext
) {
  try {
    const { quizId: rawQuizId } = await context.params;
    const quizId = Number(rawQuizId);

    if (
      !Number.isSafeInteger(quizId) ||
      quizId <= 0 ||
      quizId > 2147483647
    ) {
      return NextResponse.json(
        { error: "Invalid quiz ID." },
        { status: 400 }
      );
    }

    const quiz = await db.orm.public.TriviaQuiz
      .where({ id: quizId })
      .first();

    const now = Date.now();

    if (
      !quiz ||
      quiz.status !== "ACTIVE" ||
      (quiz.startsAt &&
        new Date(quiz.startsAt).getTime() > now) ||
      (quiz.endsAt &&
        new Date(quiz.endsAt).getTime() <= now)
    ) {
      return NextResponse.json(
        { error: "This Trivia quiz is not currently available." },
        { status: 404 }
      );
    }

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

    if (userId) {
      const assignmentResult =
        await ensurePersonalisedTriviaAssignment(
          userId,
          quizId
        );

      if (
        assignmentResult.mode === "INSUFFICIENT_BANK"
      ) {
        return NextResponse.json(
          {
            success: false,
            code: "INSUFFICIENT_FRESH_TRIVIA_QUESTIONS",
            error:
              "Fresh Trivia questions are temporarily unavailable. Please try again later.",
          },
          {
            status: 503,
            headers: {
              "Cache-Control": "private, no-store",
            },
          }
        );
      }

      if (
        assignmentResult.mode === "PERSONALISED"
      ) {
        const result =
          await personalisedParticipation({
            userId,
            quizId,
            action: "READ",
          });

        if (!("questions" in result)) {
          throw new Error(
            "INVALID_PERSONALISED_READ_RESPONSE"
          );
        }

        if (!result.available) {
          return NextResponse.json(
            {
              success: false,
              code: "TRIVIA_ACTIVITY_CLOSED",
              error: "This Trivia quiz has closed.",
            },
            {
              status: 404,
              headers: {
                "Cache-Control": "private, no-store",
              },
            }
          );
        }

        const assignedQuestions =
          await db.orm.public.TriviaQuizAssignmentQuestion
            .where({
              assignmentId: result.assignmentId,
            })
            .all();

        const sourceByAssignedId = new Map(
          assignedQuestions.map(item => [
            item.id,
            item.questionId,
          ])
        );

        const suppressedQuestionIds = new Set<number>();
        const suppressedCoverIds = new Set<number>();

        const [imageCredits, coverCredits] =
          await Promise.all([
            getTriviaImageAttributions(
              result.questions.flatMap(item => {
                const sourceId =
                  sourceByAssignedId.get(item.id);

                return item.revealed &&
                  item.imageUrl &&
                  sourceId !== undefined
                  ? [{
                      id: sourceId,
                      imageUrl: item.imageUrl,
                    }]
                  : [];
              }),
              "QUESTION",
              undefined,
              suppressedQuestionIds
            ),
            getTriviaImageAttributions(
              [{
                id: quiz.id,
                imageUrl: quiz.coverImageUrl,
              }],
              "QUIZ_COVER",
              undefined,
              suppressedCoverIds
            ),
          ]);

        const responseTime = Date.now();

        if (
          quiz.endsAt &&
          Date.parse(quiz.endsAt) <= responseTime
        ) {
          return NextResponse.json(
            {
              success: false,
              code: "TRIVIA_ACTIVITY_CLOSED",
              error: "This Trivia quiz has closed.",
            },
            {
              status: 404,
              headers: {
                "Cache-Control": "private, no-store",
              },
            }
          );
        }

        const progressByQuestion = new Map(
          result.progress.questions.map(item => [
            item.questionId,
            item,
          ])
        );

        return NextResponse.json(
          {
            success: true,
            viewerUserId: userId,
            participationMode: "PERSONALISED",
            serverNow:
              new Date(responseTime).toISOString(),

            quiz: {
              ...buildTriviaSessionResponse(
                quiz,
                null,
                responseTime,
                true,
                result.progress.isCompleted
              ),

              participationMode: "PERSONALISED",
              timingMode: "INDIVIDUAL_QUESTION",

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

              questionCount:
                result.progress.totalQuestions,

              rewardMode: "PROPORTIONAL",
              maxPoints: result.maximumReward,

              questionDurationSeconds:
                result.questionDurationSeconds,

              maximumAnsweringSeconds:
                result.progress.totalQuestions *
                result.questionDurationSeconds,
            },

            progress: {
              ...result.progress,
              completedCount:
                result.progress.resolvedCount,
            },

            questions: result.questions.map(item => {
              const progress =
                progressByQuestion.get(item.id);

              const sourceId =
                sourceByAssignedId.get(item.id);

              const session =
                item.startedAt && item.expiresAt
                  ? {
                      id: item.id,
                      questionId: item.id,
                      quizId: null,
                      durationSeconds:
                        result.questionDurationSeconds,
                      startedAt: item.startedAt,
                      expiresAt: item.expiresAt,
                      completedAt: item.answeredAt,
                    }
                  : null;

              const timing =
                buildTriviaSessionResponse(
                  {
                    ...quiz,
                    durationSeconds:
                      result.questionDurationSeconds,
                  },
                  session,
                  responseTime,
                  true,
                  item.attempted
                );

              const contentRevealed =
                item.revealed &&
                (
                  item.attempted ||
                  timing.sessionStatus === "ACTIVE"
                );

              const timedOut =
                !item.attempted &&
                item.expiresAt !== null &&
                Date.parse(item.expiresAt) <=
                  responseTime;

              return {
                ...timing,

                participationMode: "PERSONALISED",
                id: item.id,
                questionOrder: item.questionOrder,

                contentRevealed,
                resolved:
                  item.attempted || timedOut,
                timedOut,

                isNextQuestion:
                  !timedOut &&
                  result.progress.nextQuestionId ===
                    item.id,

                question: contentRevealed
                  ? item.question ?? ""
                  : "",

                imageUrl:
                  contentRevealed &&
                  sourceId !== undefined &&
                  !suppressedQuestionIds.has(sourceId)
                    ? item.imageUrl
                    : null,

                imageAttribution:
                  contentRevealed &&
                  sourceId !== undefined
                    ? imageCredits.get(sourceId) ?? null
                    : null,

                options: contentRevealed
                  ? [
                      {
                        value: "A",
                        label: item.optionA ?? "",
                      },
                      {
                        value: "B",
                        label: item.optionB ?? "",
                      },
                      {
                        value: "C",
                        label: item.optionC ?? "",
                      },
                      {
                        value: "D",
                        label: item.optionD ?? "",
                      },
                    ]
                  : [],

                pointsReward: null,
                attempted: item.attempted,

                earnedPoints: item.attempted
                  ? item.pointsAwarded
                  : null,
              };
            }),
          },
          {
            headers: {
              "Cache-Control": "private, no-store",
            },
          }
        );
      }
    }

    const questions = await db.orm.public.TriviaQuestion
      .where({ quizId })
      .all();

    if (
      !isTriviaQuizFullyAvailable(
        questions,
        Date.now()
      )
    ) {
      return NextResponse.json(
        {
          error: "This Trivia quiz is not currently available.",
        },
        {
          status: 404,
          headers: {
            "Cache-Control": "private, no-store",
          },
        }
      );
    }

    const availableQuestions = [...questions].sort(
      (a, b) =>
        a.questionOrder - b.questionOrder ||
        a.id - b.id
    );

    const attempts = userId
      ? await db.orm.public.TriviaAttempt
          .where({ userId })
          .all()
      : [];

    const quizQuestionIds = new Set(
      availableQuestions.map((question) => question.id)
    );

    const quizAttempts = attempts.filter(
      (attempt) => quizQuestionIds.has(attempt.questionId)
    );

    const attemptsByQuestion = new Map(
      quizAttempts.map((attempt) => [
        attempt.questionId,
        attempt,
      ])
    );

    const session = userId
      ? await db.orm.public.TriviaSession
          .where({
            userId,
            quizId,
            questionId: null,
          })
          .first()
      : null;

    const individualQuestionMode =
      Boolean(userId) && !session;

    const individualSessions =
      userId && individualQuestionMode
        ? (
            await db.orm.public.TriviaSession
              .where({
                userId,
                quizId: null,
              })
              .all()
          ).filter(
            (item) =>
              item.questionId !== null &&
              quizQuestionIds.has(item.questionId)
          )
        : [];

    const aiRewards = await getAIQuizRewards(
      [quizId]
    );

    const aiReward = aiRewards.get(quizId);

    if (
      aiReward &&
      aiReward.questionCount !== availableQuestions.length
    ) {
      throw new Error(
        "INVALID_AI_TRIVIA_QUESTION_COUNT"
      );
    }

    const suppressedQuestionIds = new Set<number>();
    const suppressedCoverIds = new Set<number>();

    const [imageCredits, coverCredits] =
      await Promise.all([
        getTriviaImageAttributions(
          availableQuestions,
          "QUESTION",
          undefined,
          suppressedQuestionIds
        ),
        getTriviaImageAttributions(
          [{
            id: quiz.id,
            imageUrl: quiz.coverImageUrl,
          }],
          "QUIZ_COVER",
          undefined,
          suppressedCoverIds
        ),
      ]);

    const responseTime = Date.now();

    if (
      (quiz.endsAt &&
        Date.parse(quiz.endsAt) <= responseTime) ||
      !isTriviaQuizFullyAvailable(
        availableQuestions,
        responseTime
      )
    ) {
      return NextResponse.json(
        {
          error: "This Trivia quiz is not currently available.",
        },
        {
          status: 404,
          headers: {
            "Cache-Control": "private, no-store",
          },
        }
      );
    }

    const progression = individualQuestionMode
      ? getQuizQuestionProgression(
          availableQuestions,
          quizAttempts,
          individualSessions,
          responseTime
        )
      : null;

    const individualSessionsByQuestion = new Map(
      individualSessions.map(
        (item) => [item.questionId, item]
      )
    );

    const progressionByQuestion = new Map(
      (progression?.questions ?? []).map(
        (item) => [item.questionId, item]
      )
    );

    const completedCount =
      progression?.resolvedCount ??
      quizAttempts.length;

    const earnedPoints =
      progression?.earnedPoints ??
      quizAttempts.reduce(
        (sum, attempt) =>
          sum + attempt.pointsAwarded,
        0
      );

    const isCompleted =
      progression?.isCompleted ??
      (
        availableQuestions.length > 0 &&
        completedCount === availableQuestions.length
      );

    return NextResponse.json({
      success: true,
      viewerUserId: userId ?? null,
      serverNow: new Date(responseTime).toISOString(),
      quiz: {
        ...buildTriviaSessionResponse(
          quiz,
          session ?? null,
          responseTime,
          Boolean(userId),
          isCompleted
        ),
        timingMode: session
          ? "LEGACY_SHARED"
          : "INDIVIDUAL_QUESTION",
        questionDurationSeconds: session
          ? null
          : getQuizQuestionDurationSeconds(),
        maximumAnsweringSeconds: session
          ? session.durationSeconds
          : getQuizMaximumAnsweringSeconds(
              availableQuestions.length
            ),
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
        questionCount: availableQuestions.length,
        rewardMode: aiReward
          ? "PROPORTIONAL"
          : "PER_QUESTION",
        maxPoints: userId
          ? (
              aiReward?.maximumReward ??
              availableQuestions.reduce(
                (sum, question) =>
                  sum + question.pointsReward,
                0
              )
            )
          : null,
      },
      progress: userId
        ? {
            completedCount,
            earnedPoints,
            isCompleted,
            answeredCount:
              progression?.answeredCount ??
              quizAttempts.length,
            correctAnswers:
              progression?.correctAnswers ??
              quizAttempts.filter(
                (attempt) => attempt.isCorrect
              ).length,
            incorrectAnswers:
              progression?.incorrectAnswers ??
              quizAttempts.filter(
                (attempt) => !attempt.isCorrect
              ).length,
            timedOutCount:
              progression?.timedOutCount ?? 0,
            resolvedCount: completedCount,
            totalQuestions:
              availableQuestions.length,
            nextQuestionId:
              progression?.nextQuestionId ?? null,
            nextQuestionPosition:
              progression?.nextQuestionPosition ?? null,
          }
        : null,
      questions: availableQuestions.map((question) => {
        const attempt = attemptsByQuestion.get(question.id);

        const questionProgress =
          progressionByQuestion.get(question.id);

        const individualSession =
          individualSessionsByQuestion.get(question.id) ??
          null;

        const individualTiming =
          individualQuestionMode
            ? buildTriviaSessionResponse(
                {
                  ...question,
                  durationSeconds:
                    getQuizQuestionDurationSeconds(),
                  endsAt: question.endsAt,
                },
                individualSession,
                responseTime,
                Boolean(userId),
                Boolean(attempt)
              )
            : {};

        const contentRevealed =
          !individualQuestionMode ||
          Boolean(attempt) ||
          (
            progression?.nextQuestionId === question.id &&
            individualSession !== null &&
            individualSession.completedAt === null &&
            Date.parse(individualSession.startedAt) <=
              responseTime &&
            Date.parse(individualSession.expiresAt) >
              responseTime
          );

        return {
          ...individualTiming,
          contentRevealed,
          resolved:
            questionProgress?.resolved ??
            Boolean(attempt),
          timedOut:
            questionProgress?.timedOut ?? false,
          isNextQuestion:
            progression?.nextQuestionId === question.id,
          id: question.id,
          questionOrder: question.questionOrder,
          question: contentRevealed
            ? question.question
            : "",
          imageUrl:
            contentRevealed &&
            !suppressedQuestionIds.has(question.id)
              ? question.imageUrl
              : null,
          imageAttribution: contentRevealed
            ? imageCredits.get(question.id) ?? null
            : null,
          pointsReward: userId
            ? question.pointsReward
            : null,
          options: contentRevealed
            ? [
                { value: "A", label: question.optionA },
                { value: "B", label: question.optionB },
                { value: "C", label: question.optionC },
                { value: "D", label: question.optionD },
              ]
            : [],
          attempted: Boolean(attempt),
          earnedPoints: attempt
            ? attempt.pointsAwarded
            : null,
        };
      }),
    }, {
      headers: {
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("GET Trivia quiz details failed:", error);

    return NextResponse.json(
      { error: "Unable to load this Trivia quiz." },
      { status: 500 }
    );
  }
}
