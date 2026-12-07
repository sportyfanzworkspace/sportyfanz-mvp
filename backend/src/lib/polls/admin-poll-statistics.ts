import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

type PollRow = {
  id: number;
  question: string;
  description: string | null;
  imageUrl: string | null;
  status: string;
  scheduleStatus: string;
  source: string;
  category: string;
  sport: string | null;
  fixtureId: string | null;
  fixtureProvider: string | null;
  competitionId: string | null;
  imageAttribution: string | null;
  pointsReward: number;
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
  publishedAt: string | null;
};

type OptionRow = {
  id: number;
  pollId: number;
  label: string;
  registeredVotes: number;
  guestVotes: number;
};

export async function getAdminPollStatistics() {
  const client =
    await getDiscoveryPool().connect();

  try {
    await client.query(
      "BEGIN ISOLATION LEVEL REPEATABLE READ"
    );

    await client.query(`
      UPDATE public.polls
      SET "status" = 'CLOSED'
      WHERE "status" = 'ACTIVE'
        AND "endsAt" IS NOT NULL
        AND "endsAt" <= transaction_timestamp()
    `);

    const polls = await client.query<PollRow>(`
      SELECT
        p."id",
        p."question",
        p."description",
        p."imageUrl",
        p."status",
        CASE
          WHEN p."status" = 'ACTIVE'
            AND p."startsAt" >
              transaction_timestamp()
          THEN 'SCHEDULED'
          ELSE p."status"
        END AS "scheduleStatus",
        p."source",
        p."category",
        p."sport",
        p."fixtureId",
        p."fixtureProvider",
        p."competitionId",
        p."imageAttribution",
        p."pointsReward",
        p."startsAt",
        p."endsAt",
        p."createdAt",
        p."publishedAt"
      FROM public.polls p
      ORDER BY p."createdAt" DESC, p."id" DESC
    `);

    const options =
      await client.query<OptionRow>(`
        WITH registered AS (
          SELECT
            "pollId",
            "optionId",
            COUNT(*)::integer AS votes
          FROM public.poll_votes
          GROUP BY "pollId", "optionId"
        ),
        guests AS (
          SELECT
            "pollId",
            "optionId",
            COUNT(*)::integer AS votes
          FROM public.guest_poll_votes
          GROUP BY "pollId", "optionId"
        )
        SELECT
          o."id",
          o."pollId",
          o."label",
          COALESCE(r.votes, 0)::integer
            AS "registeredVotes",
          COALESCE(g.votes, 0)::integer
            AS "guestVotes"
        FROM public.poll_options o
        LEFT JOIN registered r
          ON r."pollId" = o."pollId"
          AND r."optionId" = o."id"
        LEFT JOIN guests g
          ON g."pollId" = o."pollId"
          AND g."optionId" = o."id"
        ORDER BY o."pollId", o."id"
      `);

    const optionMap =
      new Map<number, OptionRow[]>();

    for (const option of options.rows) {
      const list =
        optionMap.get(option.pollId) ?? [];

      list.push(option);

      optionMap.set(option.pollId, list);
    }

    const items = polls.rows.map(poll => {
      const pollOptions =
        optionMap.get(poll.id) ?? [];

      const registeredVotes =
        pollOptions.reduce(
          (sum, option) =>
            sum + option.registeredVotes,
          0
        );

      const guestVotes =
        pollOptions.reduce(
          (sum, option) =>
            sum + option.guestVotes,
          0
        );

      const totalVotes =
        registeredVotes + guestVotes;

      return {
        ...poll,
        registeredVotes,
        guestVotes,
        totalVotes,
        options: pollOptions.map(option => {
          const votes =
            option.registeredVotes +
            option.guestVotes;

          return {
            id: option.id,
            label: option.label,
            registeredVotes:
              option.registeredVotes,
            guestVotes:
              option.guestVotes,
            votes,
            percentage:
              totalVotes > 0
                ? Math.round(
                    votes / totalVotes * 100
                  )
                : 0,
          };
        }),
      };
    });

    const registeredVotes =
      items.reduce(
        (sum, poll) =>
          sum + poll.registeredVotes,
        0
      );

    const guestVotes =
      items.reduce(
        (sum, poll) =>
          sum + poll.guestVotes,
        0
      );

    await client.query("COMMIT");

    return {
      polls: items,
      summary: {
        totalPolls: items.length,
        activePolls: items.filter(
          poll =>
            poll.scheduleStatus === "ACTIVE"
        ).length,
        scheduledPolls: items.filter(
          poll =>
            poll.scheduleStatus === "SCHEDULED"
        ).length,
        draftPolls: items.filter(
          poll => poll.status === "DRAFT"
        ).length,
        closedPolls: items.filter(
          poll => poll.status === "CLOSED"
        ).length,
        manualPolls: items.filter(
          poll => poll.source === "MANUAL"
        ).length,
        automaticPolls: items.filter(
          poll =>
            ["AI", "TEMPLATE"].includes(
              poll.source
            )
        ).length,
        registeredVotes,
        guestVotes,
        totalVotes:
          registeredVotes + guestVotes,
      },
    };

  } catch (error) {
    await client.query("ROLLBACK")
      .catch(() => {});

    throw error;

  } finally {
    client.release();
  }
}
