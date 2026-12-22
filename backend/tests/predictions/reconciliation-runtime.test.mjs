import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID, randomInt } from "node:crypto";
import pg from "pg";

import {
  testDatabaseUrl,
} from "./internal-bootstrap.mjs";

const root =
  "../../.prediction-internal-test-build/";

const { db } = await import(
  root + "lib/prisma.js"
);

const { createAutomaticFixture } = await import(
  root + "lib/predictions/fixture-writer.js"
);

const {
  acquirePredictionLease,
  releasePredictionLease,
  renewPredictionLease,
} = await import(
  root + "lib/predictions/automation-lease.js"
);

const { lockFanProfile } = await import(
  root + "lib/accounting/lock-fan-profile.js"
);

const { getDiscoveryPool } = await import(
  root + "lib/discovery/sync/database.js"
);

const client = new pg.Client({
  connectionString: testDatabaseUrl,
  connectionTimeoutMillis: 10000,
  statement_timeout: 20000,
});

const marker = "prediction-test-" + randomUUID();
const provider = "API_SPORTS_FOOTBALL";

const records = {
  teams: [],
  matches: [],
  users: [],
  competitions: [],
  seasons: [],
};

async function query(sql, values = []) {
  return client.query(sql, values);
}

async function createTeam(sportId, suffix) {
  const providerTeamId =
    String(randomInt(1500000000, 2100000000));

  const result = await query(
    `INSERT INTO public.teams
       ("sportId", name, slug,
        "providerName", "providerTeamId",
        "dataSource", "publicationStatus",
        "updatedAt")
     VALUES ($1,$2,$2,$3,$4,
             'PROVIDER','PUBLISHED',NOW())
     RETURNING id`,
    [
      sportId,
      marker + "-" + suffix,
      provider,
      providerTeamId,
    ]
  );

  const id = result.rows[0].id;

  records.teams.push(id);

  return {
    id,
    providerTeamId,
    name: marker + "-" + suffix,
    logoUrl: null,
  };
}

async function cleanup() {
  await query("BEGIN");

  try {
    await query(
      `DELETE FROM public.predictions
       WHERE "userId" = ANY($1::int[])`,
      [records.users]
    );

    await query(
      `DELETE FROM public.point_transactions
       WHERE "userId" = ANY($1::int[])`,
      [records.users]
    );

    await query(
      `DELETE FROM public.fan_profiles
       WHERE "userId" = ANY($1::int[])`,
      [records.users]
    );

    await query(
      `DELETE FROM public.users
       WHERE id = ANY($1::int[])`,
      [records.users]
    );

    await query(
      `DELETE FROM public.matches
       WHERE id = ANY($1::int[])
         AND competition = $2`,
      [records.matches, marker]
    );

    await query(
      `DELETE FROM public.competition_seasons
       WHERE id = ANY($1::int[])`,
      [records.seasons]
    );

    await query(
      `DELETE FROM public.competitions
       WHERE id = ANY($1::int[])
         AND name = $2`,
      [records.competitions, marker]
    );

    await query(
      `DELETE FROM public.teams
       WHERE id = ANY($1::int[])`,
      [records.teams]
    );

    await query("COMMIT");

    console.log(
      "PASS: Temporary reconciliation records removed."
    );
  } catch (error) {
    await query("ROLLBACK");
    throw error;
  }
}

test(
  "Final reconciliation and transaction safeguards",
  { timeout: 180000 },
  async t => {
    await client.connect();

    let lease;

    try {
      lease = await acquirePredictionLease();

      assert.ok(
        lease,
        "Automation lease unavailable"
      );

      const sport = await query(
        `SELECT id FROM public.sports
         WHERE slug = 'football'
           AND "isActive" = true`
      );

      assert.equal(sport.rowCount, 1);

      const sportId = sport.rows[0].id;

      const home = await createTeam(
        sportId, "home"
      );

      const away = await createTeam(
        sportId, "away"
      );

      const leagueId = String(
        randomInt(1500000000, 2100000000)
      );

      const competition = await query(
        `INSERT INTO public.competitions
           ("sportId", name, slug,
            "providerName", "providerLeagueId",
            "dataSource", "publicationStatus",
            "updatedAt")
         VALUES ($1,$2,$2,$3,$4,
                 'PROVIDER','PUBLISHED',NOW())
         RETURNING id`,
        [sportId, marker, provider, leagueId]
      );

      const competitionId =
        competition.rows[0].id;

      records.competitions.push(
        competitionId
      );

      const season = await query(
        `INSERT INTO public.competition_seasons
           ("competitionId", name,
            "providerSeason", "isCurrent",
            "updatedAt")
         VALUES ($1,$2,'2026',true,NOW())
         RETURNING id`,
        [competitionId, marker]
      );

      const seasonId = season.rows[0].id;

      records.seasons.push(seasonId);

      const fixtureId = randomInt(
        1500000000, 2100000000
      );

      const kickoff = new Date(
        Date.now() + 86400000
      ).toISOString();

      const deadline = new Date(
        Date.now() + 43200000
      ).toISOString();

      const pending = await query(
        `INSERT INTO public.matches
           ("sportId", "homeTeamId",
            "awayTeamId", competition,
            "scheduledAt", "predictionClosesAt",
            "apiFootballFixtureId",
            "matchDataSource", "updatedAt")
         VALUES ($1,$2,$3,$4,$5,$6,$7,
                 'API_FOOTBALL_IMPORT_PENDING',NOW())
         RETURNING id`,
        [
          sportId, home.id, away.id,
          marker, kickoff, deadline, fixtureId,
        ]
      );

      const matchId = pending.rows[0].id;

      records.matches.push(matchId);

      const fixture = {
        sportSlug: "football",
        providerName: provider,
        providerFixtureId: String(fixtureId),
        providerCompetitionId: leagueId,
        providerSeason: "2026",
        competitionName: marker,
        homeTeam: home,
        awayTeam: away,
        scheduledAt: kickoff,
        venue: "Temporary Test Stadium",
        status: "SCHEDULED",
        providerStatus: "NS",
        homeScore: null,
        awayScore: null,
      };

      async function readMatch() {
        const result = await query(
          `SELECT * FROM public.matches
           WHERE id = $1`,
          [matchId]
        );

        return result.rows[0];
      }

      async function reconcile(
        input = fixture,
        observedAt = new Date().toISOString()
      ) {
        await renewPredictionLease(lease);

        return createAutomaticFixture(
          input,
          lease,
          observedAt,
          matchId,
          "ADMIN_VERIFICATION"
        );
      }

      await t.test(
        "Expired provider observation is rejected",
        async () => {
          const before = await readMatch();

          const result = await reconcile(
            fixture,
            new Date(
              Date.now() - 120000
            ).toISOString()
          );

          assert.equal(result.status, "SKIPPED");

          assert.deepEqual(
            await readMatch(), before
          );
        }
      );

      await t.test(
        "Mismatched team identity is rejected",
        async () => {
          const before = await readMatch();

          const result = await reconcile({
            ...fixture,
            homeTeam: away,
            awayTeam: home,
          });

          assert.equal(result.status, "DEFERRED");

          assert.deepEqual(
            await readMatch(), before
          );
        }
      );

      const user = await query(
        `INSERT INTO public.users
           (email, "passwordHash",
            "emailVerified", "updatedAt")
         VALUES ($1,$2,true,NOW())
         RETURNING id`,
        [
          marker + "@example.invalid",
          "TEST_ACCOUNT_NO_PASSWORD_LOGIN",
        ]
      );

      const userId = user.rows[0].id;

      records.users.push(userId);

      await query(
        `INSERT INTO public.fan_profiles
           ("userId", "currentPoints",
            "totalPoints", "updatedAt")
         VALUES ($1,100,100,NOW())`,
        [userId]
      );

      await t.test(
        "Existing participation prevents reconciliation",
        async () => {
          await query(
            `INSERT INTO public.predictions
               ("userId","matchId",
                "homeScore","awayScore",
                "pointsAwarded")
             VALUES ($1,$2,2,1,5)`,
            [userId, matchId]
          );

          try {
            const before = await readMatch();

            const result = await reconcile();

            assert.equal(
              result.status, "DEFERRED"
            );

            assert.equal(
              result.reason,
              "EXISTING_PREDICTIONS_REQUIRE_REVIEW"
            );

            assert.deepEqual(
              await readMatch(), before
            );
          } finally {
            await query(
              `DELETE FROM public.predictions
               WHERE "userId" = $1
                 AND "matchId" = $2`,
              [userId, matchId]
            );
          }
        }
      );

      await t.test(
        "Closed pending fixture cannot be reopened",
        async () => {
          await query(
            `UPDATE public.matches
             SET "predictionsClosedAt" = NOW()
             WHERE id = $1`,
            [matchId]
          );

          try {
            const before = await readMatch();

            const result = await reconcile();

            assert.equal(
              result.status, "SKIPPED"
            );

            assert.deepEqual(
              await readMatch(), before
            );
          } finally {
            await query(
              `UPDATE public.matches
               SET "predictionsClosedAt" = NULL
               WHERE id = $1`,
              [matchId]
            );
          }
        }
      );

      await t.test(
        "Verified pending fixture preserves ID and deadline",
        async () => {
          const result = await reconcile();

          assert.equal(
            result.status, "RECONCILED"
          );

          assert.equal(result.matchId, matchId);

          const match = await readMatch();

          assert.equal(
            match.matchDataSource,
            "API_FOOTBALL"
          );

          assert.equal(
            match.providerFixtureId,
            String(fixtureId)
          );

          assert.equal(
            match.competitionSeasonId,
            seasonId
          );

          assert.equal(
            new Date(
              match.predictionClosesAt
            ).toISOString(),
            deadline
          );

          const count = await query(
            `SELECT COUNT(*)::int AS count
             FROM public.matches
             WHERE "apiFootballFixtureId" = $1`,
            [fixtureId]
          );

          assert.equal(count.rows[0].count, 1);
        }
      );

      await t.test(
        "Repeated verification cannot duplicate fixture",
        async () => {
          const before = await readMatch();

          const result = await reconcile();

          assert.notEqual(
            result.status, "CREATED"
          );

          assert.notEqual(
            result.status, "RECONCILED"
          );

          assert.deepEqual(
            await readMatch(), before
          );
        }
      );

      await t.test(
        "Fan profile lock waits for concurrent transaction",
        async () => {
          await query("BEGIN");

          let pendingLock;

          try {
            await query(
              `UPDATE public.fan_profiles
               SET "currentPoints" = 107,
                   "totalPoints" = 107
               WHERE "userId" = $1`,
              [userId]
            );

            let completed = false;

            pendingLock = db.transaction(
              async tx => {
                const profile =
                  await lockFanProfile(
                    tx, userId
                  );

                assert.ok(profile);

                assert.equal(
                  profile.currentPoints, 107
                );

                assert.equal(
                  profile.totalPoints, 107
                );
              }
            );

            pendingLock.then(
              () => { completed = true; },
              () => { completed = true; }
            );

            await new Promise(
              resolve => setTimeout(resolve, 500)
            );

            assert.equal(
              completed,
              false,
              "Profile lock did not wait"
            );

            await query("COMMIT");

            await pendingLock;

          } finally {
            await query("ROLLBACK");

            if (pendingLock) {
              await pendingLock.catch(() => {});
            }
          }
        }
      );

    } finally {
      try {
        await cleanup();
      } finally {
        try {
          if (lease) {
            await releasePredictionLease(lease);
          }
        } finally {
          await client.end();
          await getDiscoveryPool().end();
        }
      }
    }
  }
);
