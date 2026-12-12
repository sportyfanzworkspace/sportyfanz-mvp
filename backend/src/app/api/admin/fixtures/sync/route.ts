import {
  acquirePredictionLease,
  releasePredictionLease,
} from "@/lib/predictions/automation-lease";

import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

import {
  requirePermission,
} from "@/lib/admin/require-admin";

import {
  runPredictionResultSync,
} from "@/lib/predictions/result-worker";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function cronAuthorized(request: Request): boolean {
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
  try {
    if (!cronAuthorized(request)) {
      const auth = await requirePermission(
        "predictions:manage"
      );

      if (!auth.authorized) {
        return auth.response;
      }
    }

    const lease = await acquirePredictionLease();

    if (!lease) {
      return NextResponse.json({
        success: false,
        skipped: true,
        message: "Prediction synchronization already running.",
      }, {
        status: 409,
      });
    }

    try {
      const result =
        await runPredictionResultSync({
          mode: "MANUAL",
          lease,
        });

      return NextResponse.json(result);

    } finally {
      try {
        await releasePredictionLease(lease);
      } catch {
        console.error(
          "Prediction synchronization lease release failed."
        );
      }
    }

  } catch (error) {
    console.error(
      "API-Football sync failed:",
      error
    );

    return NextResponse.json(
      {
        success: false,
        message: "Unable to sync API-Football fixtures.",
      },
      { status: 500 }
    );
  }
}
