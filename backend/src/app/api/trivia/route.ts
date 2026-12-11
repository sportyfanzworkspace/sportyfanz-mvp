import { NextResponse } from "next/server";
import {
  getTriviaImageAttributions,
} from "@/lib/trivia/ai/image-attribution-service";
import { db } from "@/lib/prisma";
import { getCurrentUserId } from "@/lib/auth";
import { buildTriviaSessionResponse } from "@/lib/trivia/session-response";

export async function GET() {
  try {
    const userId = await getCurrentUserId();

    let profile = null;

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

      profile = await db.orm.public.FanProfile
        .where({ userId })
        .first();

      if (!profile) {
        return NextResponse.json(
          { error: "Fan profile not found." },
          { status: 404 }
        );
      }
    }

    const now = Date.now();

    // Independent Trivia questions only.
    // Continuous quiz questions are served through the quiz API.
    const activeQuestions = await db.orm.public.TriviaQuestion
      .where({ status: "ACTIVE", quizId: null })
      .all();

    // Close expired questions when the fan Trivia API is requested.
    for (const question of activeQuestions) {
      if (
        question.endsAt &&
        new Date(question.endsAt).getTime() <= now
      ) {
        await db.orm.public.TriviaQuestion
          .where({
            id: question.id,
            status: "ACTIVE",
            quizId: null,
            endsAt: question.endsAt,
          })
          .update({ status: "CLOSED" });
      }
    }

     // Only questions that have started and have not expired are available.
      const availableQuestions = activeQuestions
        .filter((question) => {
        const now = Date.now();

        const hasStarted =
          !question.startsAt ||
          new Date(question.startsAt).getTime() <= now;

        const deadlineNotPassed =
          !question.endsAt ||
          new Date(question.endsAt).getTime() > now;

        return (
          question.status === "ACTIVE" &&
          hasStarted &&
          deadlineNotPassed
        );
     })
     .sort(
       (a, b) =>
       new Date(b.createdAt).getTime() -
       new Date(a.createdAt).getTime()
     );
    const attempts = userId
      ? await db.orm.public.TriviaAttempt
          .where({ userId })
          .all()
      : [];

    const sessions = userId
      ? await db.orm.public.TriviaSession
          .where({ userId, quizId: null })
          .all()
      : [];

    const sessionsByQuestion = new Map(
      sessions.map((session) => [
        session.questionId,
        session,
      ])
    );

    const responseTime = Date.now();

    const attemptedQuestionIds = new Set(
      attempts.map((attempt) => attempt.questionId)
    );

    const unansweredQuestions = availableQuestions
      .filter((question) => !attemptedQuestionIds.has(question.id))
      .sort(
        (a, b) =>
        new Date(b.createdAt).getTime() -
        new Date(a.createdAt).getTime()
      );

    const imagePreviews = new Map<
      number,
      import("@/lib/trivia/ai/image-preview-policy")
        .TriviaImagePreview
    >();

    const suppressedImageIds =
      new Set<number>();

    const imageCredits =
      await getTriviaImageAttributions(
        unansweredQuestions,
        "QUESTION",
        {
          questions: new Map(
            unansweredQuestions.map(question => [
              question.id,
              question,
            ])
          ),
          previews: imagePreviews,
          suppressedImageIds,
        }
      );

    return NextResponse.json({
      success: true,
      viewerUserId: userId ?? null,
      balance: profile?.currentPoints ?? null,
      totalPoints: profile?.totalPoints ?? null,
      serverNow: new Date(responseTime).toISOString(),
      roundSize: unansweredQuestions.length,
      questions: unansweredQuestions.map((question) => {
        const timing = buildTriviaSessionResponse(
          question,
          sessionsByQuestion.get(question.id) ?? null,
          responseTime,
          Boolean(userId)
        );

        // Registered fans may only receive question
        // content while their activity accepts answers.
        // Public guest browsing remains available.
        const contentRevealed =
          !userId ||
          timing.sessionStatus === "ACTIVE" ||
          timing.sessionStatus === "UNTIMED";

        return {
        id: question.id,
        activityType: "SINGLE",
        questionCount: 1,
        previewTitle: "Quick Sports Trivia",

        previewImageUrl:
          imagePreviews.get(question.id)
            ?.previewImageUrl ?? null,

        previewImageAttribution:
          imagePreviews.get(question.id)
            ?.previewImageAttribution ?? null,

        contentRevealed,
        question: contentRevealed
          ? question.question
          : "",
        options: contentRevealed
          ? [
              { value: "A", label: question.optionA },
              { value: "B", label: question.optionB },
              { value: "C", label: question.optionC },
              { value: "D", label: question.optionD },
            ]
          : [],
        pointsReward: userId
          ? question.pointsReward
          : null,
        quizId: question.quizId,
        questionOrder: question.questionOrder,
        imageUrl:
          contentRevealed &&
          !suppressedImageIds.has(question.id)
            ? question.imageUrl
            : null,
        imageAttribution:
          contentRevealed &&
          !suppressedImageIds.has(question.id)
            ? imageCredits.get(question.id) ?? null
            : null,
        attempted: false,
        ...timing,
        };
      }),
      attemptedCount: attempts.length,
    }, {
      headers: {
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("GET /api/trivia error:", error);

    return NextResponse.json(
      { error: "Failed to load Trivia questions." },
      { status: 500 }
    );
  }
}