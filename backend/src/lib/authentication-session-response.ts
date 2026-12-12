import { NextResponse } from "next/server";
import { getSessionStatus } from "@/lib/auth";
import type { SessionKind } from "@/lib/authentication-session";

const headers = {
  "Cache-Control": "private, no-store",
};

export async function authenticationSessionResponse(
  kind: SessionKind,
  touch: boolean
) {
  try {
    const result = await getSessionStatus(kind, touch);

    if (!result) {
      return NextResponse.json(
        {
          authenticated: false,
          code: "SESSION_EXPIRED",
        },
        { status: 401, headers }
      );
    }

    return NextResponse.json(
      {
        authenticated: true,
        idleExpiresAt: result.session.idleExpiresAt,
        expiresAt: result.session.expiresAt,
        serverNow: result.session.serverNow,
      },
      { headers }
    );
  } catch (error) {
    console.error("Authentication session request failed:", error);

    return NextResponse.json(
      {
        error: "Unable to verify authentication session.",
      },
      { status: 503, headers }
    );
  }
}
