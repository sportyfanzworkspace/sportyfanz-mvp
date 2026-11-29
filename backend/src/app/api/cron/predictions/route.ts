import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

import {
  acquirePredictionLease,
  releasePredictionLease,
  renewPredictionLease,
  type PredictionAutomationLease,
} from "@/lib/predictions/automation-lease";

import {
  isPredictionAutomationEnabled,
  PREDICTION_FIXTURE_CAPABILITIES,
} from "@/lib/predictions/config";

import {
  runPredictionImport,
} from "@/lib/predictions/import-worker";

import {
  runPredictionResultSync,
} from "@/lib/predictions/result-worker";

import {
  PredictionRequestBudget,
} from "@/lib/predictions/request-budget";

type AutomationMode =
  | "IMPORT"
  | "RESULTS"
  | "ALL";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";


function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;

  if (!secret) return false;

  const expected = Buffer.from(
    `Bearer ${secret}`
  );

  const supplied = Buffer.from(
    request.headers.get("authorization") ?? ""
  );

  return (
    supplied.length === expected.length &&
    timingSafeEqual(supplied, expected)
  );
}

export async function POST(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json(
      { error: "Unauthorized." },
      { status: 401 }
    );
  }

  if (!isPredictionAutomationEnabled()) {
    return NextResponse.json({
      enabled: false,
      message: "Prediction automation is disabled.",
    });
  }

  if (
    !PREDICTION_FIXTURE_CAPABILITIES
      .football.adapterReady
  ) {
    return NextResponse.json({
      enabled: true,
      skipped: true,
      message: "Fixture adapter is not enabled.",
    });
  }

  const requestedMode =
    new URL(request.url).searchParams.get("mode")
    ?? "ALL";

  if (
    requestedMode !== "IMPORT" &&
    requestedMode !== "RESULTS" &&
    requestedMode !== "ALL"
  ) {
    return NextResponse.json(
      { error: "Invalid automation mode." },
      { status: 400 }
    );
  }

  const mode: AutomationMode = requestedMode;

  let lease: PredictionAutomationLease | null = null;

  try {
    lease = await acquirePredictionLease();

    if (!lease) {
      return NextResponse.json({
        enabled: true,
        skipped: true,
        message: "Prediction automation already running.",
      });
    }

    const startedAt = Date.now();

    const budget = new PredictionRequestBudget();

    // Prioritize results and settlement over importing
    // additional upcoming fixtures.
    const results =
      mode === "RESULTS" || mode === "ALL"
        ? await runPredictionResultSync({
            mode: "AUTOMATIC",
            budget,
            lease,
          })
        : null;

    await renewPredictionLease(lease);

    const importing =
      (mode === "IMPORT" || mode === "ALL") &&
      !budget.exhausted &&
      (!results || results.success)
        ? await runPredictionImport({ budget, lease })
        : null;

    const failed =
      (results?.failures.length ?? 0) > 0 ||
      (importing?.failed ?? 0) > 0;

    const complete =
      (!results || results.success) &&
      (!importing || !importing.stoppedReason) &&
      (mode === "RESULTS" || importing !== null);

    return NextResponse.json({
      enabled: true,
      mode,
      complete,
      results,
      importing,
      providerRequests: budget.consumed,
      remainingRequestBudget: budget.remaining,
      durationMs: Date.now() - startedAt,
    }, {
      status: failed ? 500 : 200,
    });

  } catch {
    return NextResponse.json(
      { error: "Prediction automation failed." },
      { status: 500 }
    );

  } finally {
    if (lease) {
      try {
        await releasePredictionLease(lease);
      } catch {
        console.error(
          "Prediction automation lease release failed."
        );
      }
    }
  }
}
