import "server-only";

import { randomUUID } from "node:crypto";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

const WORKER_KEY = "AI_POLLS";
const LEASE_SECONDS = 360;

export async function acquirePollWorkerLease():
  Promise<string | null> {
  const token = randomUUID();

  const result = await getDiscoveryPool().query<{
    lockToken: string;
  }>(
    `
      INSERT INTO "poll_automation_worker_leases" (
        "workerKey",
        "lockToken",
        "lockExpiresAt",
        "createdAt",
        "updatedAt"
      )
      VALUES (
        $1,
        $2,
        clock_timestamp() +
          ($3::integer * INTERVAL '1 second'),
        clock_timestamp(),
        clock_timestamp()
      )
      ON CONFLICT ("workerKey")
      DO UPDATE SET
        "lockToken" = EXCLUDED."lockToken",
        "lockExpiresAt" =
          clock_timestamp() +
          ($3::integer * INTERVAL '1 second'),
        "updatedAt" = clock_timestamp()
      WHERE
        "poll_automation_worker_leases"."lockExpiresAt"
          <= clock_timestamp()
      RETURNING "lockToken"
    `,
    [WORKER_KEY, token, LEASE_SECONDS]
  );

  return result.rows[0]?.lockToken === token
    ? token
    : null;
}

export async function ownsPollWorkerLease(
  token: string
): Promise<boolean> {
  const result = await getDiscoveryPool().query<{
    owned: boolean;
  }>(
    `
      SELECT EXISTS (
        SELECT 1
        FROM "poll_automation_worker_leases"
        WHERE "workerKey" = $1
          AND "lockToken" = $2
          AND "lockExpiresAt" > clock_timestamp()
      ) AS owned
    `,
    [WORKER_KEY, token]
  );

  return result.rows[0]?.owned === true;
}

export async function releasePollWorkerLease(
  token: string
): Promise<boolean> {
  const result = await getDiscoveryPool().query(
    `
      DELETE FROM "poll_automation_worker_leases"
      WHERE "workerKey" = $1
        AND "lockToken" = $2
    `,
    [WORKER_KEY, token]
  );

  return result.rowCount === 1;
}
