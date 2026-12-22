import { NextResponse } from "next/server";
import { getCurrentUserId } from "@/lib/auth";

import {
  personalisedParticipation,
} from "@/lib/trivia/personalised-participation-service";
import {
  activateQuizQuestion,
} from "@/lib/trivia/quiz-question-session";

export const dynamic = "force-dynamic";

const RESPONSE_HEADERS = {
  "Cache-Control": "private, no-store",
};

function errorResponse(
  code: string,
  error: string,
  status: number
) {
  return NextResponse.json(
    {
      success: false,
      code,
      error,
    },
    {
      status,
      headers: RESPONSE_HEADERS,
    }
  );
}

function isValidId(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= 2147483647
  );
}

export async function POST(request: Request) {
  try {
    const userId = await getCurrentUserId();

    if (!userId) {
      return errorResponse(
        "AUTH_REQUIRED",
        "Please log in to participate in Trivia.",
        401
      );
    }

    const expectedViewer =
      request.headers.get("X-Trivia-Viewer");

    if (
      expectedViewer !== null &&
      expectedViewer !== String(userId)
    ) {
      return errorResponse(
        "TRIVIA_IDENTITY_CHANGED",
        "Your signed-in account has changed.",
        409
      );
    }

    let body: unknown;

    try {
      body = await request.json();
    } catch {
      return errorResponse(
        "INVALID_REQUEST",
        "Invalid request body.",
        400
      );
    }

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body)
    ) {
      return errorResponse(
        "INVALID_REQUEST",
        "Invalid request body.",
        400
      );
    }

    const input = body as Record<string, unknown>;

    const quizId = input.quizId;
    const questionId = input.questionId;

    if (
      !isValidId(quizId) ||
      !isValidId(questionId)
    ) {
      return errorResponse(
        "INVALID_TRIVIA_TARGET",
        "Select a valid quiz and question.",
        400
      );
    }

    const participationMode =
      input.participationMode ?? "STANDARD";

    if (
      participationMode !== "STANDARD" &&
      participationMode !== "PERSONALISED"
    ) {
      return errorResponse(
        "INVALID_PARTICIPATION_MODE",
        "Invalid Trivia participation mode.",
        400
      );
    }

    if (participationMode === "PERSONALISED") {
      const result = await personalisedParticipation({
        userId,
        quizId,
        questionId,
        action: "ACTIVATE",
      });

      if (!("questions" in result)) {
        throw new Error(
          "INVALID_PERSONALISED_ACTIVATION_RESPONSE"
        );
      }

      const question = result.questions.find(
        item => item.id === questionId
      );

      if (
        !question ||
        !question.revealed ||
        !question.startedAt ||
        !question.expiresAt ||
        question.answeredAt !== null
      ) {
        throw new Error("TRIVIA_SESSION_EXPIRED");
      }

      const remainingSeconds = Math.max(
        0,
        Math.ceil(
          (
            Date.parse(question.expiresAt) -
            Date.parse(result.serverNow)
          ) / 1000
        )
      );

      if (remainingSeconds <= 0) {
        throw new Error("TRIVIA_SESSION_EXPIRED");
      }

      return NextResponse.json(
        {
          success: true,
          viewerUserId: userId,
          participationMode: "PERSONALISED",
          quizId,
          questionId,
          status: "ACTIVE",
          durationSeconds:
            result.questionDurationSeconds,
          session: {
            id: question.id,
            questionId,
            quizId: null,
            durationSeconds:
              result.questionDurationSeconds,
            startedAt: question.startedAt,
            expiresAt: question.expiresAt,
            completedAt: null,
            status: "ACTIVE",
          },
          remainingSeconds,
          serverNow: result.serverNow,
        },
        {
          headers: RESPONSE_HEADERS,
        }
      );
    }

    const result = await activateQuizQuestion(
      userId,
      quizId,
      questionId
    );

    return NextResponse.json(
      {
        success: true,
        viewerUserId: userId,
        ...result,
      },
      {
        headers: RESPONSE_HEADERS,
      }
    );
  } catch (error) {
    const code =
      error instanceof Error
        ? error.message
        : "UNKNOWN_ERROR";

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
        message: "This question is unavailable.",
        status: 404,
      },
      QUIZ_NOT_AVAILABLE: {
        message: "This quiz is unavailable.",
        status: 404,
      },
      LEGACY_QUIZ_SESSION: {
        message: "Resume your existing quiz session.",
        status: 409,
      },
      TRIVIA_ACTIVITY_CLOSED: {
        message: "This Trivia activity has closed.",
        status: 409,
      },
      TRIVIA_SESSION_COMPLETED: {
        message: "You have completed this quiz.",
        status: 409,
      },
      TRIVIA_QUESTION_OUT_OF_SEQUENCE: {
        message: "Continue with your next available question.",
        status: 409,
      },
      TRIVIA_SESSION_EXPIRED: {
        message: "Time is up! Continue to the next question.",
        status: 409,
      },
      TRIVIA_SESSION_REQUIRED: {
        message: "Unable to activate this question.",
        status: 409,
      },
    };

    if (Object.prototype.hasOwnProperty.call(errors, code)) {
      const known = errors[code];

      return errorResponse(
        code,
        known.message,
        known.status
      );
    }

    console.error(
      "Quiz question session activation failed:",
      error
    );

    return errorResponse(
      "TRIVIA_ACTIVATION_FAILED",
      "Unable to open this Trivia question.",
      500
    );
  }
}
