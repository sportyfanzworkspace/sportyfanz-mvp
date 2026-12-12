import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

import { runPollWorker } from "@/lib/polls/ai/worker-orchestrator";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function isAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;

  if (!secret || !secret.trim()) {
    return false;
  }

  const authorization =
    request.headers.get("authorization");

  if (!authorization) {
    return false;
  }

  const expected =
    Buffer.from(`Bearer ${secret}`, "utf8");

  const supplied =
    Buffer.from(authorization, "utf8");

  return (
    supplied.length === expected.length &&
    timingSafeEqual(supplied, expected)
  );
}

export async function POST(request: Request) {
  const headers = {
    "Cache-Control": "no-store",
  };

  if (!isAuthorized(request)) {
    return NextResponse.json(
      {
        success: false,
        error: "Unauthorized.",
      },
      {
        status: 401,
        headers,
      }
    );
  }

  try {
    const result =
      await runPollWorker();

    return NextResponse.json(
      {
        success: true,
        ...result,
      },
      { headers }
    );

  } catch {
    console.error(
      "[AI Polls] Worker execution failed."
    );

    return NextResponse.json(
      {
        success: false,
        error: "Polls worker execution failed.",
      },
      {
        status: 500,
        headers,
      }
    );
  }
}
