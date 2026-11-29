import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/admin/require-admin";
import {
  checkProviderConnection,
} from "@/lib/discovery/sync/quota-renewal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requirePermission("predictions:manage");

  if (!auth.authorized) {
    return auth.response;
  }

  const apiKey = process.env.API_FOOTBALL_KEY;

  if (!apiKey) {
    return NextResponse.json(
      { success: false, message: "API key is not configured." },
      { status: 500 }
    );
  }

  try {
    const result =
      await checkProviderConnection("football");

    if (result.status === "OBSERVATION_UNAVAILABLE") {
      return NextResponse.json(
        {
          success: false,
          code: "OBSERVATION_UNAVAILABLE",
          message:
            "A fresh provider connection test is temporarily unavailable under the shared quota policy.",
          requestsRemaining: null,
        },
        { status: 503 }
      );
    }

    if (result.status === "INACTIVE_SUBSCRIPTION") {
      return NextResponse.json(
        {
          success: false,
          code: "INACTIVE_SUBSCRIPTION",
          message: "The API-Football subscription is inactive.",
          requestsRemaining: result.requestsRemaining,
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "API-Football connection successful.",
      accountStatusAvailable:
        result.accountStatusAvailable,
      requestsRemaining:
        result.requestsRemaining,
    });
  } catch {
    return NextResponse.json(
      {
        success: false,
        message: "Could not connect to API-Football.",
      },
      { status: 502 }
    );
  }
}