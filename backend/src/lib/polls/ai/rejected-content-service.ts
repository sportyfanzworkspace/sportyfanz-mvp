import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  createPollVerificationFingerprint,
} from "./content-fingerprint";

import type {
  GeneratedPollContent,
} from "./types";

export async function wasPollContentRejected(
  jobId: number,
  content: GeneratedPollContent
): Promise<boolean> {
  const fingerprint =
    createPollVerificationFingerprint(content);

  const result =
    await getDiscoveryPool().query(`
      SELECT "id"
      FROM public.poll_content_verifications
      WHERE "jobId" = $1
        AND "contentFingerprint" = $2
        AND "verified" = false
      LIMIT 1
    `, [
      jobId,
      fingerprint,
    ]);

  return result.rows.length > 0;
}
