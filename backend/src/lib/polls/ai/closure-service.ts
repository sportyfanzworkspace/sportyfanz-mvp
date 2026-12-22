import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

// Closure remains available even when new automatic
// poll generation is disabled.

export async function closeExpiredGeneratedPolls() {
  const client =
    await getDiscoveryPool().connect();

  try {
    await client.query("BEGIN");

    await client.query(`
      SELECT pg_advisory_xact_lock(74924, 12006)
    `);

    // Lock expired automatic polls in ascending ID order.
    await client.query(`
      SELECT p."id"
      FROM public.polls p
      WHERE p."status" = 'ACTIVE'
        AND p."source" IN ('AI', 'TEMPLATE')
        AND p."endsAt" <= transaction_timestamp()
        AND EXISTS (
          SELECT 1
          FROM public.poll_automation_publications a
          WHERE a."pollId" = p."id"
        )
      ORDER BY p."id"
      FOR UPDATE OF p
    `);

    const closed = await client.query(`
      UPDATE public.polls p
      SET
        "status" = 'CLOSED',
        "updatedAt" = NOW()
      WHERE p."status" = 'ACTIVE'
        AND p."source" IN ('AI', 'TEMPLATE')
        AND p."endsAt" <= transaction_timestamp()
        AND EXISTS (
          SELECT 1
          FROM public.poll_automation_publications a
          WHERE a."pollId" = p."id"
        )
    `);

    await client.query("COMMIT");

    return {
      closedPolls: closed.rowCount ?? 0,
    };

  } catch (error) {
    await client.query("ROLLBACK")
      .catch(() => {});

    throw error;

  } finally {
    client.release();
  }
}
