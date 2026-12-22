import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  POLL_AUTOMATION_SPORTS,
  POLL_AUTOMATION_CATEGORIES,
} from "./ai/config";

import {
  getPollResults,
} from "./poll-results-service";

const CATEGORIES = [
  "GENERAL",
  ...POLL_AUTOMATION_CATEGORIES,
] as const;

type PollCategory =
  (typeof CATEGORIES)[number];

type PollSource =
  | "MANUAL"
  | "AI"
  | "TEMPLATE";

export type PollQueryFilters = {
  sport: string | null;
  category: PollCategory | null;
  source: PollSource | null;
  fixtureId: string | null;
  fixtureProvider: string | null;
  featured: boolean;
  limit: number | null;
  beforeId: number | null;
};

export class PollQueryError extends Error {
  constructor(
    public readonly code: string
  ) {
    super(code);
    this.name = "PollQueryError";
  }
}

function invalid(code: string): never {
  throw new PollQueryError(code);
}

function optionalValue(
  params: URLSearchParams,
  name: string
): string | null {
  const values = params.getAll(name);

  if (values.length > 1) {
    invalid("DUPLICATE_QUERY_PARAMETER");
  }

  const value = values[0]?.trim();

  return value || null;
}

function parseInteger(
  value: string | null,
  maximum: number,
  code: string
): number | null {
  if (value === null) {
    return null;
  }

  if (!/^[1-9][0-9]*$/.test(value)) {
    invalid(code);
  }

  const number = Number(value);

  if (
    !Number.isSafeInteger(number) ||
    number > maximum
  ) {
    invalid(code);
  }

  return number;
}

export function parsePollQuery(
  params: URLSearchParams
): PollQueryFilters {
  const rawSport =
    optionalValue(params, "sport");

  const sport = rawSport
    ? POLL_AUTOMATION_SPORTS.find(
        item =>
          item.toLowerCase() ===
          rawSport.toLowerCase()
      ) ?? null
    : null;

  if (rawSport && !sport) {
    invalid("INVALID_POLL_SPORT");
  }

  const rawCategory =
    optionalValue(params, "category")
      ?.toUpperCase() ?? null;

  if (
    rawCategory &&
    !CATEGORIES.includes(
      rawCategory as PollCategory
    )
  ) {
    invalid("INVALID_POLL_CATEGORY");
  }

  const rawSource =
    optionalValue(params, "source")
      ?.toUpperCase() ?? null;

  if (
    rawSource &&
    !["MANUAL", "AI", "TEMPLATE"]
      .includes(rawSource)
  ) {
    invalid("INVALID_POLL_SOURCE");
  }

  const fixtureId =
    optionalValue(params, "fixtureId");

  const fixtureProvider =
    optionalValue(params, "fixtureProvider");

  if (
    fixtureId !== null ||
    fixtureProvider !== null
  ) {
    if (
      !sport ||
      !fixtureId ||
      !fixtureProvider ||
      !/^[a-zA-Z0-9_.:-]{1,100}$/
        .test(fixtureId) ||
      !/^[a-zA-Z0-9_.-]{1,100}$/
        .test(fixtureProvider)
    ) {
      invalid("INVALID_POLL_FIXTURE_FILTER");
    }
  }

  const featuredValue =
    optionalValue(params, "featured");

  if (
    featuredValue !== null &&
    featuredValue !== "true" &&
    featuredValue !== "false"
  ) {
    invalid("INVALID_FEATURED_FILTER");
  }

  const featured =
    featuredValue === "true";

  const limit = parseInteger(
    optionalValue(params, "limit"),
    100,
    "INVALID_POLL_LIMIT"
  );

  const beforeId = parseInteger(
    optionalValue(params, "beforeId"),
    2147483647,
    "INVALID_POLL_CURSOR"
  );

  // Featured ordering is not compatible with
  // a simple descending-ID pagination cursor.
  if (featured && beforeId !== null) {
    invalid("FEATURED_CURSOR_NOT_SUPPORTED");
  }

  return {
    sport,
    category: rawCategory as PollCategory | null,
    source: rawSource as PollSource | null,
    fixtureId,
    fixtureProvider,
    featured,
    limit:
      limit ??
      (featured ? 3 : beforeId ? 20 : null),
    beforeId,
  };
}

type PollRow = {
  id: number;
  question: string;
  description: string | null;
  imageUrl: string | null;
  imageAttribution: string | null;
  pointsReward: number;
  startsAt: string | null;
  endsAt: string | null;
  publishedAt: string | null;
  source: PollSource;
  category: PollCategory;
  sport: string | null;
  fixtureId: string | null;
  fixtureProvider: string | null;
  competitionId: string | null;
};

export async function queryOpenPolls(
  filters: PollQueryFilters,
  userId: number | null,
  guestTokenHash: string | null
) {
  const client =
    await getDiscoveryPool().connect();

  try {
    // Keep poll data and voting totals consistent
    // within the same read-only database snapshot.
    await client.query(
      "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"
    );

    const conditions = [
      `p."status" = 'ACTIVE'`,
      `(
        p."startsAt" IS NULL
        OR p."startsAt" <= transaction_timestamp()
      )`,
      `(
        p."endsAt" IS NULL
        OR p."endsAt" > transaction_timestamp()
      )`,
      `(
        SELECT COUNT(*)
        FROM public.poll_options o
        WHERE o."pollId" = p."id"
      ) >= 2`,
    ];

    const values: Array<string | number> = [];

    function addFilter(
      column: string,
      value: string | number | null,
      operator = "="
    ) {
      if (value === null) return;

      values.push(value);

      conditions.push(
        `p."${column}" ${operator} $${values.length}`
      );
    }

    addFilter("sport", filters.sport);
    addFilter("category", filters.category);
    addFilter("source", filters.source);
    addFilter("fixtureId", filters.fixtureId);
    addFilter(
      "fixtureProvider",
      filters.fixtureProvider
    );
    addFilter("id", filters.beforeId, "<");

    // Featured ranking is an initial deterministic
    // ordering, not a live match status guarantee.
    const ordering = filters.featured
      ? `
        CASE
          WHEN p."category" = 'LIVE_MATCH'
            AND p."sport" = 'Football' THEN 0
          WHEN p."category" = 'LIVE_MATCH' THEN 1
          WHEN p."category" = 'BREAKING_NEWS' THEN 2
          WHEN p."category" = 'PRE_MATCH' THEN 3
          WHEN p."category" = 'POST_MATCH' THEN 4
          ELSE 5
        END,
        p."id" DESC
      `
      : `p."id" DESC`;

    let limitClause = "";

    if (filters.limit !== null) {
      values.push(filters.limit + 1);

      limitClause = `LIMIT $${values.length}`;
    }

    const query = await client.query<PollRow>(`
      SELECT
        p."id",
        p."question",
        p."description",
        p."imageUrl",
        p."imageAttribution",
        p."pointsReward",
        p."startsAt"::text AS "startsAt",
        p."endsAt"::text AS "endsAt",
        p."publishedAt"::text AS "publishedAt",
        p."source",
        p."category",
        p."sport",
        p."fixtureId",
        p."fixtureProvider",
        p."competitionId"
      FROM public.polls p
      WHERE ${conditions.join(" AND ")}
      ORDER BY ${ordering}
      ${limitClause}
    `, values);

    const hasMore =
      filters.limit !== null &&
      query.rows.length > filters.limit;

    const rows = filters.limit === null
      ? query.rows
      : query.rows.slice(0, filters.limit);

    const results = await getPollResults(
      client,
      rows.map(row => row.id),
      userId,
      guestTokenHash
    );

    const polls = rows.map(row => {
      const result = results.get(row.id);

      if (!result || result.options.length < 2) {
        throw new Error("POLL_RESULTS_INCOMPLETE");
      }

      return {
        ...row,
        startsAt: row.startsAt
          ? new Date(row.startsAt).toISOString()
          : null,
        endsAt: row.endsAt
          ? new Date(row.endsAt).toISOString()
          : null,
        publishedAt: row.publishedAt
          ? new Date(row.publishedAt).toISOString()
          : null,
        isOpen: true,
        totalVotes: result.totalVotes,
        myVote: result.myVote,
        options: result.options,
      };
    });

    await client.query("COMMIT");

    return {
      polls,
      pagination: {
        limit: filters.limit,
        hasMore,
        nextBeforeId:
          !filters.featured &&
          hasMore &&
          polls.length > 0
            ? polls[polls.length - 1].id
            : null,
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
