import "server-only";

import { createHash } from "node:crypto";

import type {
  GeneratedTriviaQuestion,
} from "./types";

export type PreviewFingerprintQuestion = Pick<
  GeneratedTriviaQuestion,
  | "question"
  | "optionA"
  | "optionB"
  | "optionC"
  | "optionD"
> & {
  correctOption: string;
};

export function createTriviaPreviewFingerprint(
  question: PreviewFingerprintQuestion
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "SPORTYFANZ_TRIVIA_PREVIEW_V1",
        question.question,
        question.optionA,
        question.optionB,
        question.optionC,
        question.optionD,
        question.correctOption,
      ])
    )
    .digest("hex");
}
