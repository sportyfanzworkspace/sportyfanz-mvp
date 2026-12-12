import "server-only";

import type { PoolClient } from "pg";

export type PollResultOption = {
  id: number;
  label: string;
  votes: number;
  percentage: number;
};

export type PollResults = {
  totalVotes: number;
  myVote: {
    optionId: number;
  } | null;
  options: PollResultOption[];
};

type ResultRow = {
  pollId: number;
  optionId: number;
  label: string;
  votes: string;
  selected: boolean;
};

export async function getPollResults(
  client: PoolClient,
  pollIds: number[],
  userId: number | null,
  guestTokenHash: string | null
): Promise<Map<number, PollResults>> {
  const results = new Map<number, PollResults>();

  if (pollIds.length === 0) {
    return results;
  }

  // Aggregate only votes belonging to requested polls.
  // Never return individual voter identities.
  const query = await client.query<ResultRow>(`
    WITH combined_votes AS (
      SELECT
        "pollId",
        "optionId",
        COUNT(*) AS votes,
        BOOL_OR(
          $2::integer IS NOT NULL
          AND "userId" = $2::integer
        ) AS selected
      FROM public.poll_votes
      WHERE "pollId" = ANY($1::integer[])
      GROUP BY "pollId", "optionId"

      UNION ALL

      SELECT
        "pollId",
        "optionId",
        COUNT(*) AS votes,
        BOOL_OR(
          $3::text IS NOT NULL
          AND g."guestTokenHash" = $3::text
          AND NOT EXISTS (
            SELECT 1
            FROM public.poll_votes registered
            WHERE registered."pollId" = g."pollId"
              AND registered."userId" = $2::integer
          )
        ) AS selected
      FROM public.guest_poll_votes g
      WHERE g."pollId" = ANY($1::integer[])
      GROUP BY g."pollId", g."optionId"
    ),
    totals AS (
      SELECT
        "pollId",
        "optionId",
        SUM(votes) AS votes,
        BOOL_OR(selected) AS selected
      FROM combined_votes
      GROUP BY "pollId", "optionId"
    )
    SELECT
      o."pollId",
      o."id" AS "optionId",
      o."label",
      COALESCE(t.votes, 0)::text AS votes,
      COALESCE(t.selected, false) AS selected
    FROM public.poll_options o
    LEFT JOIN totals t
      ON t."pollId" = o."pollId"
      AND t."optionId" = o."id"
    WHERE o."pollId" = ANY($1::integer[])
    ORDER BY o."pollId", o."id"
  `, [
    pollIds,
    userId,
    guestTokenHash,
  ]);

  for (const row of query.rows) {
    let result = results.get(row.pollId);

    if (!result) {
      result = {
        totalVotes: 0,
        myVote: null,
        options: [],
      };

      results.set(row.pollId, result);
    }

    const votes = Number(row.votes);

    if (
      !Number.isSafeInteger(votes) ||
      votes < 0 ||
      !Number.isSafeInteger(
        result.totalVotes + votes
      )
    ) {
      throw new Error("INVALID_POLL_VOTE_COUNT");
    }

    result.totalVotes += votes;

    result.options.push({
      id: row.optionId,
      label: row.label,
      votes,
      percentage: 0,
    });

    if (row.selected) {
      result.myVote = {
        optionId: row.optionId,
      };
    }
  }

  for (const result of results.values()) {
    for (const option of result.options) {
      option.percentage =
        result.totalVotes > 0
          ? Math.round(
              option.votes /
              result.totalVotes * 100
            )
          : 0;
    }
  }

  return results;
}
