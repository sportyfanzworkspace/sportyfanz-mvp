import { NextResponse } from "next/server";
import { db } from "@/lib/prisma";
import { getCurrentUserId } from "@/lib/auth";
import { cookies } from "next/headers";

import {
  GUEST_POLL_COOKIE,
  createGuestPollToken,
  guestPollCookieOptions,
  hashGuestPollToken,
  isValidGuestPollToken,
} from "@/lib/guest-poll-vote";

import {
  parsePollQuery,
  queryOpenPolls,
  PollQueryError,
} from "@/lib/polls/poll-query-service";

export async function GET(request: Request) {
  try {
    const filters = parsePollQuery(
      new URL(request.url).searchParams
    );

    const userId = await getCurrentUserId();

    let profile = null;

    if (userId) {
      const user = await db.orm.public.User
        .where({ id: userId })
        .first();

      if (!user || user.status !== "ACTIVE") {
        return NextResponse.json(
          { error: "User account is not active." },
          { status: 403 }
        );
      }

      profile = await db.orm.public.FanProfile
        .where({ userId })
        .first();

      if (!profile) {
        return NextResponse.json(
          { error: "Fan profile not found." },
          { status: 404 }
        );
      }
    }

    const cookieStore = await cookies();

    const guestToken =
      cookieStore.get(GUEST_POLL_COOKIE)?.value;

    const newGuestToken =
      !userId && !isValidGuestPollToken(guestToken)
        ? createGuestPollToken()
        : null;

    const effectiveGuestToken =
      newGuestToken ?? guestToken;

    const guestTokenHash =
      isValidGuestPollToken(effectiveGuestToken)
        ? hashGuestPollToken(effectiveGuestToken)
        : null;

    const result = await queryOpenPolls(
      filters,
      userId ?? null,
      guestTokenHash
    );

    const response = NextResponse.json({
      success: true,
      balance: profile?.currentPoints ?? null,
      totalPoints: profile?.totalPoints ?? null,
      polls: result.polls.map(poll => ({
        ...poll,
        pointsReward: profile
          ? poll.pointsReward
          : null,
      })),
      pagination: result.pagination,
    }, {
      headers: {
        "Cache-Control": "private, no-store",
      },
    });

    if (newGuestToken) {
      response.cookies.set(
        GUEST_POLL_COOKIE,
        newGuestToken,
        guestPollCookieOptions()
      );
    }

    return response;

  } catch (error) {
    if (error instanceof PollQueryError) {
      return NextResponse.json({
        error: "Invalid Polls query parameters.",
        code: error.code,
      }, {
        status: 400,
      });
    }

    console.error(
      "GET /api/polls error:",
      error
    );

    return NextResponse.json(
      { error: "Failed to load polls." },
      { status: 500 }
    );
  }
}
