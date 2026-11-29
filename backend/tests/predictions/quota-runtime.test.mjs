import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import pg from "pg";

import {
  testDatabaseUrl,
} from "./internal-bootstrap.mjs";

const root =
  "../../.prediction-internal-test-build/";

const {
  acquirePersistentQuota,
  acquireQuotaObservation,
  finishPersistentQuota,
} = await import(
  root + "lib/discovery/sync/quota.js"
);

const { API_SPORTS_PROVIDERS } = await import(
  root + "lib/discovery/providers/config.js"
);

const { getDiscoveryPool } = await import(
  root + "lib/discovery/sync/database.js"
);

const client = new pg.Client({
  connectionString: testDatabaseUrl,
  connectionTimeoutMillis: 10000,
  statement_timeout: 20000,
});

let quotaKey;
let ownsTestQuota = false;

const quota = {
  dailyLimit: 100,
  dailyRemaining: 100,
  minuteLimit: 20,
  minuteRemaining: 20,
  retryAfter: null,
};

async function quotaState() {
  const result = await client.query(
    `SELECT *
     FROM public.discovery_provider_quotas
     WHERE "quotaKey" = $1`,
    [quotaKey]
  );

  assert.equal(result.rowCount, 1);

  return result.rows[0];
}

test(
  "Persistent provider quota safeguards",
  { timeout: 180000 },
  async t => {
    await client.connect();

    let requestToken;

    try {
      const candidates = Object.values(
        API_SPORTS_PROVIDERS
      ).map(provider => provider.providerName);

      // Prefer an unused per-sport identity.
      // Never overwrite existing provider quota records.
      for (const candidate of candidates) {
        const inserted = await client.query(
          `INSERT INTO public.discovery_provider_quotas
             ("quotaKey", "updatedAt")
           VALUES (
             $1,
             NOW() - INTERVAL '61 seconds'
           )
           ON CONFLICT ("quotaKey") DO NOTHING
           RETURNING "quotaKey"`,
          [candidate]
        );

        if (inserted.rowCount === 1) {
          quotaKey = candidate;
          ownsTestQuota = true;
          break;
        }
      }

      assert.ok(
        ownsTestQuota,
        "No unused provider quota identity available"
      );

      console.log(
        "PASS: Reserved unused test quota identity:",
        quotaKey
      );

      await t.test(
        "Invalid quota identities are rejected",
        async () => {
          await assert.rejects(
            acquirePersistentQuota(
              "INVALID_TEST_" + randomUUID()
            ),
            /Invalid provider quota identity/
          );
        }
      );

      await t.test(
        "Unknown quota blocks provider requests",
        async () => {
          const result =
            await acquirePersistentQuota(quotaKey);

          assert.equal(result.allowed, false);
          assert.equal(result.reason, "UNKNOWN_QUOTA");
        }
      );

      await t.test(
        "Quota observation establishes valid limits",
        async () => {
          const token =
            await acquireQuotaObservation(quotaKey);

          assert.ok(token);

          assert.equal(
            await finishPersistentQuota(
              token, quota, undefined, quotaKey
            ),
            true
          );

          const state = await quotaState();

          assert.equal(state.dailyRemaining, 100);
          assert.equal(state.minuteRemaining, 20);
          assert.ok(state.observedAt);
        }
      );

      await t.test(
        "Concurrent requests receive exactly one quota lease",
        async () => {
          const results = await Promise.all(
            Array.from(
              { length: 6 },
              () => acquirePersistentQuota(
                quotaKey, "BACKGROUND"
              )
            )
          );

          const successful = results.filter(
            result => result.allowed
          );

          assert.equal(successful.length, 1);

          requestToken = successful[0].token;

          const state = await quotaState();

          assert.equal(state.dailyRemaining, 99);
          assert.equal(state.minuteRemaining, 19);
        }
      );

      await t.test(
        "Incorrect quota token cannot overwrite limits",
        async () => {
          const before = await quotaState();

          assert.equal(
            await finishPersistentQuota(
              randomUUID(),
              quota,
              undefined,
              quotaKey
            ),
            false
          );

          assert.deepEqual(
            await quotaState(),
            before
          );
        }
      );

      await t.test(
        "Background requests preserve interactive reserve",
        async () => {
          assert.equal(
            await finishPersistentQuota(
              requestToken,
              {
                ...quota,
                dailyRemaining: 50,
                minuteRemaining: 10,
              },
              undefined,
              quotaKey
            ),
            true
          );

          const background =
            await acquirePersistentQuota(
              quotaKey, "BACKGROUND"
            );

          assert.equal(background.allowed, false);

          assert.ok(
            ["DAILY_RESERVE", "MINUTE_RESERVE"]
              .includes(background.reason)
          );

          const interactive =
            await acquirePersistentQuota(
              quotaKey, "INTERACTIVE"
            );

          assert.equal(interactive.allowed, true);

          requestToken = interactive.token;
        }
      );

      await t.test(
        "Provider rate limit blocks further requests",
        async () => {
          assert.equal(
            await finishPersistentQuota(
              requestToken,
              {
                ...quota,
                dailyRemaining: 49,
                minuteRemaining: 9,
                retryAfter: "120",
              },
              "RATE_LIMIT",
              quotaKey
            ),
            true
          );

          const state = await quotaState();

          assert.ok(
            new Date(state.cooldownUntil).getTime() >
              Date.now()
          );

          const result =
            await acquirePersistentQuota(
              quotaKey, "INTERACTIVE"
            );

          assert.equal(result.allowed, false);
        }
      );

      await t.test(
        "Access restriction blocks all request priorities",
        async () => {
          // Reset only the synthetic test quota.
          await client.query(
            `UPDATE public.discovery_provider_quotas
             SET "cooldownUntil" = NULL,
                 "observedAt" = clock_timestamp(),
                 "dailyRemaining" = 100,
                 "minuteRemaining" = 20
             WHERE "quotaKey" = $1`,
            [quotaKey]
          );

          const request =
            await acquirePersistentQuota(
              quotaKey, "INTERACTIVE"
            );

          assert.equal(request.allowed, true);

          assert.equal(
            await finishPersistentQuota(
              request.token,
              undefined,
              "ACCESS_RESTRICTED",
              quotaKey
            ),
            true
          );

          const state = await quotaState();

          assert.equal(state.accessRestricted, true);

          for (const priority of [
            "BACKGROUND",
            "INTERACTIVE",
          ]) {
            const result =
              await acquirePersistentQuota(
                quotaKey, priority
              );

            assert.equal(result.allowed, false);
          }

          assert.equal(
            await acquireQuotaObservation(quotaKey),
            null
          );
        }
      );

    } finally {
      try {
        if (ownsTestQuota) {
          await client.query(
            `DELETE FROM public.discovery_provider_quotas
             WHERE "quotaKey" = $1`,
            [quotaKey]
          );

          const remaining = await client.query(
            `SELECT COUNT(*)::int AS count
             FROM public.discovery_provider_quotas
             WHERE "quotaKey" = $1`,
            [quotaKey]
          );

          assert.equal(
            remaining.rows[0].count,
            0
          );

          console.log(
            "PASS: Temporary quota record removed."
          );
        }
      } finally {
        await client.end();
        await getDiscoveryPool().end();
      }
    }
  }
);
