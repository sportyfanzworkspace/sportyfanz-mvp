import "server-only";

import {
  acquirePollWorkerLease,
  ownsPollWorkerLease,
  releasePollWorkerLease,
} from "./worker-lease-service";


import {
  isPollAutomationEnabled,
} from "./config";

import {
  getPollAutomationState,
} from "./settings-service";

import {
  scheduleDailyPollJobs,
} from "./scheduler";

import {
  schedulePollEventJobs,
} from "./event-scheduler";

import {
  detectCachedPollMatchEvents,
} from "./match-event-service";

import {
  detectPollNewsEvents,
} from "./news-event-service";

import {
  closeExpiredGeneratedPolls,
} from "./closure-service";

import {
  executeNextPollJob,
} from "./worker";

const MAX_STAGES_PER_RUN = 5;
const START_NEW_STAGE_BUDGET_MS = 30000;

let running = false;

export async function runPollWorker() {
  if (!isPollAutomationEnabled()) {
    return {
      enabled: false,
      processed: false,
      reason: "ENVIRONMENT_DISABLED",
    };
  }

  if (running) {
    return {
      enabled: true,
      processed: false,
      reason: "WORKER_ALREADY_RUNNING",
    };
  }

  running = true;

  const startedAt = Date.now();

  let leaseToken: string | null = null;

  try {
    leaseToken = await acquirePollWorkerLease();

    if (!leaseToken) {
      return {
        enabled: true,
        processed: false,
        reason: "DISTRIBUTED_WORKER_LOCKED",
      };
    }

    const state =
      await getPollAutomationState();

    // Close previously published polls even
    // when automatic generation is paused.
    const closed =
      await closeExpiredGeneratedPolls();

    if (!state.effectiveEnabled) {
      return {
        enabled: false,
        processed: false,
        closed,
        reason: "SETTINGS_DISABLED",
      };
    }

    const scheduled =
      await scheduleDailyPollJobs();

    const matchEvents =
      await detectCachedPollMatchEvents();

    const newsEvents =
      await detectPollNewsEvents();

    const eventJobs =
      await schedulePollEventJobs();

    const operations: unknown[] = [];

    for (
      let index = 0;
      index < MAX_STAGES_PER_RUN;
      index++
    ) {
      if (
        Date.now() - startedAt >=
          START_NEW_STAGE_BUDGET_MS
      ) {
        break;
      }

      if (!(await ownsPollWorkerLease(leaseToken))) {
        break;
      }

      const result =
        await executeNextPollJob();

      if (!result.processed) {
        break;
      }

      operations.push(result);

      if (
        "outcome" in result &&
        [
          "PROCESSING_FAILED",
          "JOB_LEASE_LOST",
          "WAITING_FOR_PUBLICATION",
        ].includes(
          String(result.outcome)
        )
      ) {
        break;
      }
    }

    return {
      enabled: true,
      processed: operations.length > 0,
      closed,
      scheduled,
      matchEvents,
      newsEvents,
      eventJobs,
      operations,
      durationMs: Date.now() - startedAt,
    };

  } finally {
    try {
      if (leaseToken) {
        try {
          await releasePollWorkerLease(leaseToken);
        } catch {
          console.error(
            "Poll worker lease release failed."
          );
        }
      }
    } finally {
      running = false;
    }
  }
}
