import { randomUUID } from "node:crypto";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import { db } from "@/lib/prisma";

import type {
  DbTransaction,
} from "@/lib/accounting/lock-fan-profile";

export const PREDICTION_LEASE_POLICY = {
  leaseKey: "PREDICTIONS_AUTOMATION",
  leaseSeconds: 120,
} as const;

export type PredictionAutomationLease = {
  leaseKey: string;
  token: string;
};

export class PredictionLeaseLostError
  extends Error {
  constructor() {
    super("Prediction automation lease is no longer valid.");
    this.name = "PredictionLeaseLostError";
  }
}

export async function acquirePredictionLease():
  Promise<PredictionAutomationLease | null> {
  const token = randomUUID();

  const leaseKey =
    PREDICTION_LEASE_POLICY.leaseKey;

  const result =
    await getDiscoveryPool().query(
      `
        INSERT INTO public.prediction_automation_leases
          (
            "leaseKey",
            "lockToken",
            "lockExpiresAt",
            "heartbeatAt",
            "createdAt",
            "updatedAt"
          )
        VALUES (
          $1,
          $2,
          clock_timestamp() +
            $3::integer * INTERVAL '1 second',
          clock_timestamp(),
          clock_timestamp(),
          clock_timestamp()
        )
        ON CONFLICT ("leaseKey")
        DO UPDATE SET
          "lockToken" = EXCLUDED."lockToken",
          "lockExpiresAt" =
            clock_timestamp() +
              $3::integer * INTERVAL '1 second',
          "heartbeatAt" = clock_timestamp(),
          "updatedAt" = clock_timestamp()
        WHERE
          prediction_automation_leases."lockToken"
            IS NULL
          OR
          prediction_automation_leases."lockExpiresAt"
            IS NULL
          OR
          prediction_automation_leases."lockExpiresAt"
            <= clock_timestamp()
        RETURNING "leaseKey"
      `,
      [
        leaseKey,
        token,
        PREDICTION_LEASE_POLICY.leaseSeconds,
      ]
    );

  if (result.rowCount !== 1) {
    return null;
  }

  return {
    leaseKey,
    token,
  };
}

export async function renewPredictionLease(
  lease: PredictionAutomationLease
): Promise<void> {
  const result =
    await getDiscoveryPool().query(
      `
        UPDATE public.prediction_automation_leases
        SET
          "lockExpiresAt" =
            clock_timestamp() +
              $3::integer * INTERVAL '1 second',
          "heartbeatAt" = clock_timestamp(),
          "updatedAt" = clock_timestamp()
        WHERE "leaseKey" = $1
          AND "lockToken" = $2
          AND "lockExpiresAt" > clock_timestamp()
        RETURNING "leaseKey"
      `,
      [
        lease.leaseKey,
        lease.token,
        PREDICTION_LEASE_POLICY.leaseSeconds,
      ]
    );

  if (result.rowCount !== 1) {
    throw new PredictionLeaseLostError();
  }
}

export async function releasePredictionLease(
  lease: PredictionAutomationLease
): Promise<boolean> {
  const result =
    await getDiscoveryPool().query(
      `
        UPDATE public.prediction_automation_leases
        SET
          "lockToken" = NULL,
          "lockExpiresAt" = NULL,
          "heartbeatAt" = NULL,
          "updatedAt" = clock_timestamp()
        WHERE "leaseKey" = $1
          AND "lockToken" = $2
        RETURNING "leaseKey"
      `,
      [
        lease.leaseKey,
        lease.token,
      ]
    );

  return result.rowCount === 1;
}

export async function verifyPredictionLease(
  tx: DbTransaction,
  lease: PredictionAutomationLease
): Promise<void> {
  const plan = db.raw.sql`
    SELECT "leaseKey"
    FROM public.prediction_automation_leases
    WHERE "leaseKey" = ${lease.leaseKey}
      AND "lockToken" = ${lease.token}
      AND "lockExpiresAt" > clock_timestamp()
    FOR UPDATE
  `.returnsRow({
    leaseKey: "pg/text@1",
  }).build();

  let owned = false;

  for await (const row of tx.query(plan)) {
    if (row.leaseKey === lease.leaseKey) {
      owned = true;
    }
  }

  if (!owned) {
    throw new PredictionLeaseLostError();
  }
}
