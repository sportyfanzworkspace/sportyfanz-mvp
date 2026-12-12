import "server-only";

import { db } from "@/lib/prisma";

import {
  lockFanProfile,
  type DbTransaction,
} from "@/lib/accounting/lock-fan-profile";

import {
  getPersonalisedProgression,
} from "./personalised-progression";

type ParticipationAction =
  | "READ"
  | "ACTIVATE"
  | "ANSWER"
  | "RECOVER";

type ParticipationInput = {
  userId: number;
  quizId: number;
  questionId?: number;
  selectedOption?: string;
  action: ParticipationAction;
};

async function lockQuiz(
  tx: DbTransaction,
  quizId: number
) {
  const plan = db.raw.sql`
    SELECT "id"
    FROM public.trivia_quizzes
    WHERE "id" = ${quizId}
    FOR UPDATE
  `.returnsRow({
    id: "pg/int4@1",
  }).build();

  let found = false;

  for await (const row of tx.query(plan)) {
    if (row.id === quizId) {
      found = true;
    }
  }

  if (!found) {
    throw new Error("QUIZ_NOT_AVAILABLE");
  }
}

export async function personalisedParticipation(
  input: ParticipationInput
) {
  const {
    userId,
    quizId,
    questionId,
    selectedOption,
    action,
  } = input;

  for (const id of [userId, quizId]) {
    if (
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      id > 2147483647
    ) {
      throw new Error("INVALID_TRIVIA_TARGET");
    }
  }

  if (
    action !== "READ" &&
    (
      typeof questionId !== "number" ||
      !Number.isSafeInteger(questionId) ||
      questionId <= 0 ||
      questionId > 2147483647
    )
  ) {
    throw new Error("INVALID_TRIVIA_TARGET");
  }

  if (
    action === "ANSWER" &&
    !["A", "B", "C", "D"].includes(
      selectedOption ?? ""
    )
  ) {
    throw new Error("INVALID_TRIVIA_OPTION");
  }

  return db.transaction(async tx => {
    const user = await tx.orm.public.User
      .where({ id: userId })
      .first();

    if (!user || user.status !== "ACTIVE") {
      throw new Error("USER_NOT_ACTIVE");
    }

    const profile = await lockFanProfile(
      tx,
      userId
    );

    if (!profile) {
      throw new Error("PROFILE_NOT_FOUND");
    }

    await lockQuiz(tx, quizId);

    const quiz = await tx.orm.public.TriviaQuiz
      .where({ id: quizId })
      .first();

    const assignment =
      await tx.orm.public.TriviaQuizAssignment
        .where({ userId, quizId })
        .first();

    if (!quiz || !assignment) {
      throw new Error("QUIZ_NOT_AVAILABLE");
    }

    let questions =
      await tx.orm.public.TriviaQuizAssignmentQuestion
        .where({
          assignmentId: assignment.id,
        })
        .all();

    questions = [...questions].sort(
      (a, b) => a.position - b.position
    );

    if (
      questions.length !== assignment.questionCount ||
      questions.some(
        (question, index) =>
          question.position !== index + 1
      )
    ) {
      throw new Error(
        "INVALID_TRIVIA_ASSIGNMENT"
      );
    }

    const target = questions.find(
      question => question.id === questionId
    );

    if (action !== "READ" && !target) {
      throw new Error("QUESTION_NOT_AVAILABLE");
    }

    const now = Date.now();

    let progression =
      getPersonalisedProgression(
        questions,
        now
      );

    const expectedReward = Math.floor(
      progression.correctAnswers *
      assignment.maximumReward /
      assignment.questionCount
    );

    if (
      progression.earnedPoints !== expectedReward
    ) {
      throw new Error(
        "INVALID_AI_TRIVIA_REWARD_HISTORY"
      );
    }

    const quizDeadline = quiz.endsAt
      ? new Date(quiz.endsAt).getTime()
      : NaN;

    const available =
      quiz.status === "ACTIVE" &&
      Number.isFinite(quizDeadline) &&
      quizDeadline > now &&
      (
        !quiz.startsAt ||
        new Date(quiz.startsAt).getTime() <= now
      );

    let balance = profile.currentPoints;

    function feedback(
      question: typeof questions[number]
    ) {
      if (!question.answeredAt) {
        throw new Error(
          "TRIVIA_ANSWER_NOT_FOUND"
        );
      }

      const options: Record<string, string> = {
        A: question.optionA,
        B: question.optionB,
        C: question.optionC,
        D: question.optionD,
      };

      return {
        success: true,
        questionId: question.id,
        selectedOption: question.selectedOption,
        correctOption: question.correctOption,
        correctAnswer:
          options[question.correctOption],
        explanation: question.explanation,
        isCorrect: question.isCorrect,
        pointsAwarded: question.pointsAwarded,
        balance,
        sessionCompleted: true,
        quizRewardSummary: {
          maximumReward: assignment.maximumReward,
          earnedReward: progression.earnedPoints,
          correctAnswers: progression.correctAnswers,
          totalQuestions: assignment.questionCount,
        },
      };
    }

    // Recover a committed answer without awarding
    // additional points or requiring an open quiz.
    if (action === "RECOVER" && target) {
      return {
        ...feedback(target),
        recovered: true,
      };
    }

    if (
      action === "ANSWER" &&
      target?.answeredAt
    ) {
      throw new Error("ALREADY_ATTEMPTED");
    }

    if (
      action === "ACTIVATE" ||
      action === "ANSWER"
    ) {
      if (!available) {
        throw new Error("TRIVIA_ACTIVITY_CLOSED");
      }

      if (!target) {
        throw new Error("QUESTION_NOT_AVAILABLE");
      }

      const targetProgress =
        progression.questions.find(
          question =>
            question.questionId === target.id
        );

      if (targetProgress?.timedOut) {
        throw new Error("TRIVIA_SESSION_EXPIRED");
      }

      if (
        progression.nextQuestionId !== target.id
      ) {
        throw new Error(
          "TRIVIA_QUESTION_OUT_OF_SEQUENCE"
        );
      }
    }

    if (action === "ACTIVATE" && target) {
      if (!target.startedAt) {
        const startedAt = Date.now();

        const expiresAt = Math.min(
          startedAt + 30000,
          quizDeadline
        );

        if (expiresAt <= startedAt) {
          throw new Error("TRIVIA_ACTIVITY_CLOSED");
        }

        const updated =
          await tx.orm.public.TriviaQuizAssignmentQuestion
            .where({
              id: target.id,
              assignmentId: assignment.id,
              startedAt: null,
            })
            .update({
              startedAt:
                new Date(startedAt).toISOString(),
              expiresAt:
                new Date(expiresAt).toISOString(),
            });

        if (!updated) {
          throw new Error("TRIVIA_SESSION_CHANGED");
        }

        questions = questions.map(
          question =>
            question.id === updated.id
              ? updated
              : question
        );
      }
    }

    if (action === "ANSWER" && target) {
      const acceptedAt = Date.now();

      if (
        !target.startedAt ||
        !target.expiresAt
      ) {
        throw new Error("TRIVIA_SESSION_REQUIRED");
      }

      if (
        acceptedAt >=
          new Date(target.expiresAt).getTime() ||
        acceptedAt >= quizDeadline
      ) {
        throw new Error("TRIVIA_SESSION_EXPIRED");
      }

      const isCorrect =
        target.correctOption === selectedOption;

      const correctAnswers =
        progression.correctAnswers +
        (isCorrect ? 1 : 0);

      const earnedReward = Math.floor(
        correctAnswers *
        assignment.maximumReward /
        assignment.questionCount
      );

      const pointsAwarded =
        earnedReward - progression.earnedPoints;

      if (
        pointsAwarded < 0 ||
        earnedReward > assignment.maximumReward ||
        (!isCorrect && pointsAwarded !== 0)
      ) {
        throw new Error(
          "INVALID_AI_TRIVIA_REWARD_CONFIGURATION"
        );
      }

      const updated =
        await tx.orm.public.TriviaQuizAssignmentQuestion
          .where({
            id: target.id,
            assignmentId: assignment.id,
            answeredAt: null,
          })
          .update({
            answeredAt:
              new Date(acceptedAt).toISOString(),
            selectedOption: selectedOption!,
            isCorrect,
            pointsAwarded,
          });

      if (!updated) {
        throw new Error("ALREADY_ATTEMPTED");
      }

      balance += pointsAwarded;

      if (pointsAwarded > 0) {
        await tx.orm.public.PointTransaction.create({
          userId,
          type: "PARTICIPATION",
          points: pointsAwarded,
          description:
            `Correct Trivia answer: ${target.questionText}`,
          referenceId:
            `assigned:${target.id}`,
          referenceType: "TRIVIA_ATTEMPT",
          balanceAfter: balance,
        });

        await tx.orm.public.FanProfile
          .where({ userId })
          .update({
            currentPoints: balance,
            totalPoints:
              profile.totalPoints + pointsAwarded,
          });
      }

      questions = questions.map(
        question =>
          question.id === updated.id
            ? updated
            : question
      );

      progression = getPersonalisedProgression(
        questions,
        Date.now()
      );

      return {
        ...feedback(updated),
        recovered: false,
      };
    }

    const serverNow = Date.now();

    progression = getPersonalisedProgression(
      questions,
      serverNow
    );

    return {
      success: true,
      personalised: true,
      viewerUserId: userId,
      quizId,
      assignmentId: assignment.id,
      maximumReward: assignment.maximumReward,
      questionDurationSeconds: 30,
      available,
      serverNow: new Date(serverNow).toISOString(),
      progress: progression,

      questions: questions.map(question => {
        const revealed =
          question.answeredAt !== null ||
          (
            available &&
            progression.nextQuestionId === question.id &&
            question.startedAt !== null &&
            question.expiresAt !== null &&
            new Date(question.expiresAt).getTime() >
              serverNow
          );

        return {
          id: question.id,
          questionOrder: question.position,
          revealed,
          question: revealed
            ? question.questionText
            : null,
          optionA: revealed
            ? question.optionA
            : null,
          optionB: revealed
            ? question.optionB
            : null,
          optionC: revealed
            ? question.optionC
            : null,
          optionD: revealed
            ? question.optionD
            : null,
          imageUrl: revealed
            ? question.imageUrl
            : null,
          startedAt: question.startedAt,
          expiresAt: question.expiresAt,
          answeredAt: question.answeredAt,
          attempted: question.answeredAt !== null,
          pointsAwarded: question.pointsAwarded,
        };
      }),
    };
  });
}
