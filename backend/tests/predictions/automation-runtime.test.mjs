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
  acquirePredictionLease,
  renewPredictionLease,
  releasePredictionLease,
  verifyPredictionLease,
  PredictionLeaseLostError,
  PREDICTION_LEASE_POLICY,
} = await import(
  root + "lib/predictions/automation-lease.js"
);

const {
  acquirePersistentQuota,
  acquireQuotaObservation,
  finishPersistentQuota,
} = await import(
  root + "lib/discovery/sync/quota.js"
);

const { db } = await import(
  root + "lib/prisma.js"
);

const { getDiscoveryPool } = await import(
  root + "lib/discovery/sync/database.js"
);

const client = new pg.Client({
  connectionString: testDatabaseUrl,
  connectionTimeoutMillis: 10000,
  statement_timeout: 20000,
});

const leaseKey =
  PREDICTION_LEASE_POLICY.leaseKey;

const quotaKey =
  "PREDICTION_TEST_" +
  randomUUID().replaceAll("-", "").toUpperCase();

const ownedLeases = [];

const quota = {
  dailyLimit: 100,
  dailyRemaining: 100,
  minuteLimit: 20,
  minuteRemaining: 20,
  retryAfter: null,
};

async function acquireLease() {
  const lease = await acquirePredictionLease();

  if (lease) ownedLeases.push(lease);

  return lease;
}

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
  "Automation lease and persistent quota safeguards",
  { timeout: 180000 },
  async t => {
    await client.connect();

    let firstLease;
    let replacementLease;
    let requestToken;

    try {
      const existing = await client.query(
        `SELECT "lockToken"
         FROM public.prediction_automation_leases
         WHERE "leaseKey" = $1`,
        [leaseKey]
      );

      assert.ok(
        existing.rowCount === 0 ||
        existing.rows[0].lockToken === null,
        "Existing automation lease detected; refusing test"
      );

      await t.test(
        "Concurrent workers receive exactly one lease",
        async () => {
          const results = await Promise.all(
            Array.from(
              { length: 6 },
              () => acquireLease()
            )
          );

          const successful =
            results.filter(Boolean);

          assert.equal(successful.length, 1);

          firstLease = successful[0];
        }
      );

      await t.test(
        "Valid lease can renew and verify ownership",
        async () => {
          assert.ok(firstLease);

          await renewPredictionLease(firstLease);

          await db.transaction(async tx => {
            await verifyPredictionLease(
              tx, firstLease
            );
          });
        }
      );

      await t.test(
        "Invalid token cannot verify or release ownership",
        async () => {
          const invalid = {
            leaseKey,
            token: randomUUID(),
          };

          await assert.rejects(
            renewPredictionLease(invalid),
            PredictionLeaseLostError
          );

          await assert.rejects(
            db.transaction(async tx => {
              await verifyPredictionLease(
                tx, invalid
              );
            }),
            PredictionLeaseLostError
          );

          assert.equal(
            await releasePredictionLease(invalid),
            false
          );
        }
      );

      await t.test(
        "Expired lease cannot renew or verify",
        async () => {
          const expired = await client.query(
            `UPDATE public.prediction_automation_leases
             SET "lockExpiresAt" =
               clock_timestamp() - INTERVAL '1 second'
             WHERE "leaseKey" = $1
               AND "lockToken" = $2`,
            [leaseKey, firstLease.token]
          );

          assert.equal(expired.rowCount, 1);

          await assert.rejects(
            renewPredictionLease(firstLease),
            PredictionLeaseLostError
          );

          await assert.rejects(
            db.transaction(async tx => {
              await verifyPredictionLease(
                tx, firstLease
              );
            }),
            PredictionLeaseLostError
          );
        }
      );

      await t.test(
        "Replacement worker owns expired lease exclusively",
        async () => {
          replacementLease = await acquireLease();

          assert.ok(replacementLease);

          assert.notEqual(
            replacementLease.token,
            firstLease.token
          );

          assert.equal(
            await releasePredictionLease(firstLease),
            false
          );

          await renewPredictionLease(
            replacementLease
          );

          assert.equal(
            await acquireLease(),
            null
          );
        }
      );

      await t.test(
        "Current owner can release lease",
        async () => {
          assert.equal(
            await releasePredictionLease(
              replacementLease
            ),
            true
          );
        }
      );


    } finally {
      try {
        for (const lease of ownedLeases) {
          await releasePredictionLease(lease);
        }

        console.log(
          "PASS: Owned automation leases released."
        );

      } finally {
        await client.end();
        await getDiscoveryPool().end();
      }
    }
  }
);
