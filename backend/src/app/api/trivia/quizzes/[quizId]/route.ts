import { NextResponse } from "next/server";
import {
  getTriviaImageAttributions,
} from "@/lib/trivia/ai/image-attribution-service";
import { db } from "@/lib/prisma";
import {
  getAIQuizRewards,
} from "@/lib/trivia/ai/quiz-reward-service";
import {
  isTriviaQuizFullyAvailable,
} from "@/lib/trivia/quiz-availability";
import { getCurrentUserId } from "@/lib/auth";
import { buildTriviaSessionResponse } from "@/lib/trivia/session-response";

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
      quizId <= 0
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

    const responseTime = Date.now();

    const completedCount = quizAttempts.length;

    const earnedPoints = quizAttempts.reduce(
      (sum, attempt) => sum + attempt.pointsAwarded,
      0
    );

    const [imageCredits, coverCredits] =
      await Promise.all([
        getTriviaImageAttributions(
          availableQuestions,
          "QUESTION"
        ),
        getTriviaImageAttributions(
          [{
            id: quiz.id,
            imageUrl: quiz.coverImageUrl,
          }],
          "QUIZ_COVER"
        ),
      ]);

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
          availableQuestions.length > 0 &&
            completedCount === availableQuestions.length
        ),
        id: quiz.id,
        title: quiz.title,
        description: quiz.description,
        coverImageUrl: quiz.coverImageUrl,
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
            isCompleted:
              availableQuestions.length > 0 &&
              completedCount === availableQuestions.length,
          }
        : null,
      questions: availableQuestions.map((question) => {
        const attempt = attemptsByQuestion.get(question.id);

        return {
          id: question.id,
          questionOrder: question.questionOrder,
          question: question.question,
          imageUrl: question.imageUrl,
          imageAttribution:
            imageCredits.get(question.id) ?? null,
          pointsReward: userId
            ? question.pointsReward
            : null,
          options: [
            { value: "A", label: question.optionA },
            { value: "B", label: question.optionB },
            { value: "C", label: question.optionC },
            { value: "D", label: question.optionD },
          ],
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
