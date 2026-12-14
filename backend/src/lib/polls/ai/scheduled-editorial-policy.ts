export const POLL_SCHEDULED_TOPICS = [
  "TRENDING_NEWS",
  "PLAYERS_CLUBS_RIVALRIES",
  "FAN_EXPERIENCE",
  "FUN_DEBATE",
] as const;

export type PollScheduledTopic =
  typeof POLL_SCHEDULED_TOPICS[number];

export interface PollScheduledEditorialAssignment {
  slot: number;
  topic: PollScheduledTopic;
  requiresNewsEvidence: boolean;
  instruction: string;
}

export const POLL_SCHEDULED_EDITORIAL_POLICY_VERSION = 1;

export const POLL_SCHEDULED_EDITORIAL_ASSIGNMENTS:
  readonly PollScheduledEditorialAssignment[] = [
    {
      slot: 1,
      topic: "TRENDING_NEWS",
      requiresNewsEvidence: true,
      instruction:
        "Create an engaging fan opinion poll about " +
        "a verified recent sports news story. " +
        "Identify the actual news subject.",
    },
    {
      slot: 2,
      topic: "PLAYERS_CLUBS_RIVALRIES",
      requiresNewsEvidence: false,
      instruction:
        "Create a friendly debate about real athletes, " +
        "teams, clubs, sporting rivalries or legends. " +
        "Avoid unsupported factual claims.",
    },
    {
      slot: 3,
      topic: "FAN_EXPERIENCE",
      requiresNewsEvidence: false,
      instruction:
        "Ask about supporter experiences, traditions, " +
        "loyalty, preferences or sporting culture. " +
        "Make the question relatable to everyday fans.",
    },
    {
      slot: 4,
      topic: "TRENDING_NEWS",
      requiresNewsEvidence: true,
      instruction:
        "Create a balanced fan debate about a verified " +
        "recent sports development or controversy. " +
        "Do not invent incidents or allegations.",
    },
    {
      slot: 5,
      topic: "FUN_DEBATE",
      requiresNewsEvidence: false,
      instruction:
        "Create an entertaining and lighthearted " +
        "sports debate that encourages fans to vote. " +
        "Avoid insults, trivia and outcome predictions.",
    },
  ];

export function getScheduledPollEditorialAssignment(
  slot: number
): PollScheduledEditorialAssignment {
  const assignment =
    POLL_SCHEDULED_EDITORIAL_ASSIGNMENTS.find(
      item => item.slot === slot
    );

  if (!assignment) {
    throw new Error(
      "INVALID_SCHEDULED_EDITORIAL_SLOT"
    );
  }

  return assignment;
}
