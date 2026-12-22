import { getQuizPublicationDeadline } from "@/lib/trivia/quiz-publication-deadline";
import { db } from "@/lib/prisma";
import {
  assertStandardQuizParticipation,
} from "@/lib/trivia/standard-participation-guard";

import { lockFanProfile } from "@/lib/accounting/lock-fan-profile";
import { isTriviaQuizFullyAvailable } from "./quiz-availability";
import { getQuizQuestionProgression } from "./quiz-question-progression";
import { getQuizQuestionDurationSeconds } from "./question-timing-policy";
import {
  calculateTriviaSessionWindow,
  getTriviaSessionStatus,
} from "./session-timing";

export async function activateQuizQuestion(
  userId: number,
  quizId: number,
  questionId: number
) {
  return db.transaction(async (tx) => {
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

    await assertStandardQuizParticipation(
      tx,
      userId,
      quizId
    );

    // Match the existing answer submission lock order.
    const questionLock = db.raw.sql`
      SELECT "id"
      FROM "public"."trivia_questions"
      WHERE "id" = ${questionId}
        AND "quizId" = ${quizId}
      FOR UPDATE
    `.returnsRow({
      id: "pg/int4@1",
    }).build();

    let questionLocked = false;

    for await (const row of tx.query(questionLock)) {
      if (row.id === questionId) {
        questionLocked = true;
      }
    }

    if (!questionLocked) {
      throw new Error("QUESTION_NOT_AVAILABLE");
    }

    const quizLock = db.raw.sql`
      SELECT "id"
      FROM "public"."trivia_quizzes"
      WHERE "id" = ${quizId}
      FOR UPDATE
    `.returnsRow({
      id: "pg/int4@1",
    }).build();

    let quizLocked = false;

    for await (const row of tx.query(quizLock)) {
      if (row.id === quizId) {
        quizLocked = true;
      }
    }

    if (!quizLocked) {
      throw new Error("QUIZ_NOT_AVAILABLE");
    }

    const quiz = await tx.orm.public.TriviaQuiz
      .where({ id: quizId })
      .first();

    if (!quiz || quiz.status !== "ACTIVE") {
      throw new Error("QUIZ_NOT_AVAILABLE");
    }

    const questions = await tx.orm.public.TriviaQuestion
      .where({ quizId })
      .all();

    const question = questions.find(
      (item) => item.id === questionId
    );

    if (!question) {
      throw new Error("QUESTION_NOT_AVAILABLE");
    }

    const attempts = await tx.orm.public.TriviaAttempt
      .where({ userId })
      .all();

    const sessions = await tx.orm.public.TriviaSession
      .where({
        userId,
        quizId: null,
      })
      .all();

    // Existing shared quiz sessions must not silently
    // receive a second timing allowance.
    const legacySession =
      await tx.orm.public.TriviaSession
        .where({
          userId,
          quizId,
          questionId: null,
        })
        .first();

    if (legacySession) {
      throw new Error("LEGACY_QUIZ_SESSION");
    }

    const now = Date.now();

    if (
      getTriviaSessionStatus(quiz, null, now) === "CLOSED" ||
      !isTriviaQuizFullyAvailable(questions, now)
    ) {
      throw new Error("TRIVIA_ACTIVITY_CLOSED");
    }

    const progression = getQuizQuestionProgression(
      questions,
      attempts,
      sessions,
      now
    );

    if (progression.isCompleted) {
      throw new Error("TRIVIA_SESSION_COMPLETED");
    }

    if (progression.nextQuestionId !== questionId) {
      throw new Error("TRIVIA_QUESTION_OUT_OF_SEQUENCE");
    }

    const publicationDeadline =
      getQuizPublicationDeadline(
        question.endsAt,
        quiz.endsAt
      );

    if (
      publicationDeadline !== null &&
      Date.parse(publicationDeadline) <= now
    ) {
      throw new Error("TRIVIA_ACTIVITY_CLOSED");
    }

    const activity = {
      ...question,
      durationSeconds: getQuizQuestionDurationSeconds(),
      endsAt: publicationDeadline,
    };

    const deadline =
      publicationDeadline === null
        ? Number.POSITIVE_INFINITY
        : Date.parse(publicationDeadline);

    let session = sessions.find(
      (item) => item.questionId === questionId
    ) ?? null;

    const initialStatus = getTriviaSessionStatus(
      activity,
      session,
      now
    );

    if (!session && initialStatus === "NOT_STARTED") {
      const timing = calculateTriviaSessionWindow(
        activity,
        "QUESTION",
        now
      );

      session = await tx.orm.public.TriviaSession.create({
        userId,
        questionId,
        quizId: null,
        ...timing,
      });
    }

    const responseTime = Date.now();

    const status = getTriviaSessionStatus(
      activity,
      session,
      responseTime
    );

    if (status !== "ACTIVE" || !session) {
      throw new Error(
        status === "EXPIRED"
          ? "TRIVIA_SESSION_EXPIRED"
          : "TRIVIA_SESSION_REQUIRED"
      );
    }

    return {
      quizId,
      questionId,
      status,
      durationSeconds: activity.durationSeconds,
      session: {
        id: session.id,
        questionId: session.questionId,
        quizId: session.quizId,
        durationSeconds: session.durationSeconds,
        startedAt: session.startedAt,
        expiresAt: session.expiresAt,
        completedAt: session.completedAt,
      },
      remainingSeconds: Math.max(
        0,
        Math.ceil(
          (
            Math.min(
              Date.parse(session.expiresAt),
              deadline
            ) - responseTime
          ) / 1000
        )
      ),
      serverNow: new Date(responseTime).toISOString(),
    };
  });
}
