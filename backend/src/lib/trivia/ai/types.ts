import type {
  AI_TRIVIA_SPORTS,
  AI_TRIVIA_DIFFICULTIES,
} from "./config";

export type AITriviaSport =
  (typeof AI_TRIVIA_SPORTS)[number];

export type AITriviaDifficulty =
  (typeof AI_TRIVIA_DIFFICULTIES)[number];

export type AITriviaFormat =
  | "SINGLE"
  | "MULTIPLE";

export type AITriviaOption =
  | "A"
  | "B"
  | "C"
  | "D";

export type GeneratedTriviaQuestion = {
  sport: AITriviaSport;
  difficulty: AITriviaDifficulty;
  topic: string;

  question: string;

  optionA: string;
  optionB: string;
  optionC: string;
  optionD: string;

  correctOption: AITriviaOption;

  explanation: string;

  // Proposed sources are untrusted until independently verified.
  sourceUrls: string[];

  imagePrompt: string;

  // AI-proposed subject, not yet independently verified.
  imageSubject?: {
    type:
      | "PLAYER"
      | "TEAM"
      | "STADIUM"
      | "COMPETITION"
      | "GENERAL_SPORT";
    name: string;
  };
};

export type GeneratedTriviaContent = {
  format: AITriviaFormat;
  title: string;
  description: string;
  coverImagePrompt: string | null;
  questions: GeneratedTriviaQuestion[];
};

export type TriviaGenerationRequest = {
  format: AITriviaFormat;
  sports: AITriviaSport[];
  difficulties: AITriviaDifficulty[];
  questionCount: number;
  excludedQuestions?: string[];
};

export type TriviaFactVerification = {
  verified: boolean;
  reason: string;
  sourceUrls: string[];
};

export type AITriviaJobStatus =
  | "PENDING"
  | "GENERATING"
  | "VALIDATING"
  | "VERIFYING"
  | "GENERATING_IMAGES"
  | "READY"
  | "PUBLISHED"
  | "FAILED"
  | "SKIPPED";
