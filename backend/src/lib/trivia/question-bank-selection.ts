import { randomInt } from "node:crypto";

export type BankQuestionCandidate = {
  id: number;
  questionId: number;
  fingerprint: string;
  sport: string;
  difficulty: string;
  topic: string;
  question: string;
  optionA: string;
  optionB: string;
  optionC: string;
  optionD: string;
  correctOption: string;
  explanation: string | null;
  imageUrl: string | null;
  isActive: boolean;
  reusableUntil: string;
};

const OPTIONS = ["A", "B", "C", "D"] as const;

export function shuffleTriviaItems<T>(
  items: readonly T[]
): T[] {
  const result = [...items];

  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);

    [result[i], result[j]] = [
      result[j],
      result[i],
    ];
  }

  return result;
}

export function createAssignedQuestion(
  candidate: BankQuestionCandidate,
  position: number
) {
  if (
    !Number.isSafeInteger(position) ||
    position < 1 ||
    position > 20
  ) {
    throw new Error("INVALID_TRIVIA_ASSIGNMENT_POSITION");
  }

  const original = [
    { key: "A", text: candidate.optionA },
    { key: "B", text: candidate.optionB },
    { key: "C", text: candidate.optionC },
    { key: "D", text: candidate.optionD },
  ];

  const normalized = original.map(
    item => item.text.trim().toLowerCase()
  );

  if (
    normalized.some(item => !item) ||
    new Set(normalized).size !== 4
  ) {
    throw new Error("INVALID_TRIVIA_BANK_OPTIONS");
  }

  const shuffled = shuffleTriviaItems(original);

  const correctIndex = shuffled.findIndex(
    item => item.key === candidate.correctOption
  );

  if (correctIndex < 0) {
    throw new Error("INVALID_TRIVIA_BANK_CORRECT_OPTION");
  }

  return {
    bankQuestionId: candidate.id,
    questionId: candidate.questionId,
    position,
    questionText: candidate.question,
    optionA: shuffled[0].text,
    optionB: shuffled[1].text,
    optionC: shuffled[2].text,
    optionD: shuffled[3].text,
    correctOption: OPTIONS[correctIndex],
    explanation: candidate.explanation,
    imageUrl: candidate.imageUrl,
  };
}

export function selectPersonalisedTriviaQuestions(
  input: {
    candidates: BankQuestionCandidate[];
    questionCount: number;
    excludedQuestionIds: ReadonlySet<number>;
    excludedFingerprints: ReadonlySet<string>;
    allowedSports: readonly string[];
    allowedDifficulties: readonly string[];
    now: number;
  }
) {
  const {
    candidates,
    questionCount,
    excludedQuestionIds,
    excludedFingerprints,
    allowedSports,
    allowedDifficulties,
    now,
  } = input;

  if (
    !Number.isSafeInteger(questionCount) ||
    questionCount < 2 ||
    questionCount > 20 ||
    !Number.isFinite(now)
  ) {
    throw new Error("INVALID_TRIVIA_SELECTION_REQUEST");
  }

  const seenIds = new Set<number>();
  const seenFingerprints = new Set<string>();

  const eligible = shuffleTriviaItems(candidates)
    .filter(candidate => {
      const deadline = Date.parse(
        candidate.reusableUntil
      );

      if (
        !candidate.isActive ||
        !Number.isFinite(deadline) ||
        deadline <= now ||
        excludedQuestionIds.has(candidate.questionId) ||
        excludedFingerprints.has(candidate.fingerprint) ||
        seenIds.has(candidate.questionId) ||
        seenFingerprints.has(candidate.fingerprint) ||
        !allowedSports.includes(candidate.sport) ||
        !allowedDifficulties.includes(candidate.difficulty)
      ) {
        return false;
      }

      seenIds.add(candidate.questionId);
      seenFingerprints.add(candidate.fingerprint);

      return true;
    });

  if (eligible.length < questionCount) {
    throw new Error("INSUFFICIENT_FRESH_TRIVIA_QUESTIONS");
  }

  const football = eligible.filter(
    item => item.sport.toUpperCase() === "FOOTBALL"
  );

  const otherSports = eligible.filter(
    item => item.sport.toUpperCase() !== "FOOTBALL"
  );

  // Prefer football while retaining an opportunity
  // for other sports whenever both pools are available.
  const selected: BankQuestionCandidate[] = [];

  while (selected.length < questionCount) {
    const preferFootball =
      randomInt(2) === 0 ||
      selected.length === 0;

    const preferred = preferFootball
      ? football
      : otherSports;

    const fallback = preferFootball
      ? otherSports
      : football;

    const candidate =
      preferred.shift() ?? fallback.shift();

    if (!candidate) {
      throw new Error(
        "INSUFFICIENT_FRESH_TRIVIA_QUESTIONS"
      );
    }

    selected.push(candidate);
  }

  return shuffleTriviaItems(selected).map(
    (candidate, index) =>
      createAssignedQuestion(candidate, index + 1)
  );
}
