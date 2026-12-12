import { NextResponse } from "next/server";
import { getCurrentUserId } from "@/lib/auth";
import { db } from "@/lib/prisma";
import { lockFanProfile } from "@/lib/accounting/lock-fan-profile";
import { getFanLevel } from "@/lib/progression";
import {
  checkPredictionRateLimit,
} from "@/lib/fanroom-rate-limit";
import {
  getPredictionScoreLimit,
  isValidPredictionScore,
} from "@/lib/predictions/score-rules";

const PREDICTION_POINTS = 5;

export async function GET() {
  try {
    const userId = await getCurrentUserId();

    if (userId) {
      const user = await db.orm.public.User
        .where({ id: userId })
        .first();

      if (!user || user.status !== "ACTIVE") {
        return NextResponse.json(
          { error: "User account is not active" },
          { status: 403 }
        );
      }
    }

    const profile = userId
      ? await db.orm.public.FanProfile
          .where({ userId })
          .first()
      : null;

    if (userId && !profile) {
      return NextResponse.json(
        { error: "Fan profile not found" },
        { status: 404 }
      );
    }

    const allMatches = await db.orm.public.Match.all();

    const now = Date.now();

    const matches = allMatches.filter((match) => {
      const kickoff = new Date(match.scheduledAt).getTime();

      const deadline = Math.min(
        kickoff,
        new Date(
          match.predictionClosesAt ?? match.scheduledAt
        ).getTime()
      );

      return (
        match.status === "SCHEDULED" &&
        match.matchDataSource !== "API_FOOTBALL_IMPORT_PENDING" &&
        match.predictionsClosedAt == null &&
        Number.isFinite(deadline) &&
        deadline > now
      );
    });

    const predictions = userId
      ? await db.orm.public.Prediction
          .where({ userId })
          .all()
      : [];

    const predictionMap = new Map(
      predictions.map((prediction) => [
        prediction.matchId,
        prediction,
      ])
    );

    const enrichedMatches = await Promise.all(
      matches.map(async (match) => {
        const sport = await db.orm.public.Sport
          .where({ id: match.sportId })
          .first();

        const homeTeam = await db.orm.public.Team
          .where({ id: match.homeTeamId })
          .first();

        const awayTeam = await db.orm.public.Team
          .where({ id: match.awayTeamId })
          .first();

        const prediction = predictionMap.get(match.id);

        return {
          id: match.id,
          competition: match.competition,
          venue: match.venue,
          imageUrl: match.imageUrl,
          scheduledAt: match.scheduledAt,
          predictionClosesAt: match.predictionClosesAt,
          status: match.status,
          maxScore: getPredictionScoreLimit(sport?.slug),

          sport: sport
            ? {
                id: sport.id,
                name: sport.name,
                slug: sport.slug,
              }
            : null,

          homeTeam: homeTeam
            ? {
                id: homeTeam.id,
                name: homeTeam.name,
                shortName: homeTeam.shortName,
                logoUrl: homeTeam.logoUrl,
              }
            : null,

          awayTeam: awayTeam
            ? {
                id: awayTeam.id,
                name: awayTeam.name,
                shortName: awayTeam.shortName,
                logoUrl: awayTeam.logoUrl,
              }
            : null,

          prediction: prediction
            ? {
                id: prediction.id,
                homeScore: prediction.homeScore,
                awayScore: prediction.awayScore,
                pointsAwarded: prediction.pointsAwarded,
                status: prediction.status,
              }
            : null,
        };
      })
    );

    return NextResponse.json({
      balance: profile?.currentPoints ?? null,
      totalPoints: profile?.totalPoints ?? null,
      matches: enrichedMatches,
    });
  } catch (error) {
    console.error("GET /api/predictions error:", error);

    return NextResponse.json(
      { error: "Failed to load predictions" },
      { status: 500 }
    );
  }
}


export async function POST(request: Request) {
  try {
    const userId = await getCurrentUserId();

    if (!userId) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    let body;

    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request." },
        { status: 400 }
      );
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
        { error: "Invalid prediction data." },
        { status: 400 }
      );
    }

    const matchId = body.matchId;
    const homeScore = body.homeScore;
    const awayScore = body.awayScore;

    if (
      typeof matchId !== "number" ||
      !Number.isSafeInteger(matchId) ||
      matchId <= 0 ||
      typeof homeScore !== "number" ||
      typeof awayScore !== "number" ||
      !Number.isSafeInteger(homeScore) ||
      !Number.isSafeInteger(awayScore)
    ) {
      return NextResponse.json(
        { error: "Invalid prediction data" },
        { status: 400 }
      );
    }

    const rateLimit =
      await checkPredictionRateLimit(String(userId));

    if (!rateLimit.allowed) {
      return NextResponse.json(
        {
          error: "Please wait before submitting another prediction.",
          code: "PREDICTION_RATE_LIMITED",
          retryAfterSeconds: rateLimit.retryAfterSeconds,
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(
              rateLimit.retryAfterSeconds
            ),
          },
        }
      );
    }

    const result = await db.transaction(async (tx) => {
      const user = await tx.orm.public.User
        .where({ id: userId })
        .first();

      if (!user || user.status !== "ACTIVE") {
        throw new Error("USER_NOT_ACTIVE");
      }

      const profile = await lockFanProfile(tx, userId);

      if (!profile) {
        throw new Error("PROFILE_NOT_FOUND");
      }

      const match = await tx.orm.public.Match
        .where({ id: matchId })
        .first();

      if (!match) {
        throw new Error("MATCH_NOT_FOUND");
      }

      // Coordinate submissions with the administrator Close update.
      // This conditional UPDATE must lock the match row until commit.
      const lockedMatch = await tx.orm.public.Match
        .where({
          id: matchId,
          predictionsClosedAt: null,
        })
        .update({
          predictionsClosedAt: null,
        });

      if (!lockedMatch) {
        throw new Error("MATCH_NOT_AVAILABLE");
      }

      if (
        lockedMatch.status !== "SCHEDULED" ||
        lockedMatch.matchDataSource === "API_FOOTBALL_IMPORT_PENDING" ||
        lockedMatch.predictionsClosedAt != null ||
        !Number.isFinite(
          new Date(lockedMatch.scheduledAt).getTime()
        ) ||
        !Number.isFinite(
          new Date(
            lockedMatch.predictionClosesAt ??
              lockedMatch.scheduledAt
          ).getTime()
        ) ||
        Math.min(
          new Date(lockedMatch.scheduledAt).getTime(),
          new Date(
            lockedMatch.predictionClosesAt ??
              lockedMatch.scheduledAt
          ).getTime()
        ) <= Date.now()
      ) {
        throw new Error("MATCH_NOT_AVAILABLE");
      }

      const sport = await tx.orm.public.Sport
        .where({ id: lockedMatch.sportId })
        .first();

      if (!sport) {
        return {
          validationError: "Match sport is unavailable.",
        } as const;
      }

      const maxScore = getPredictionScoreLimit(sport.slug);

      if (
        !isValidPredictionScore(homeScore, sport.slug) ||
        !isValidPredictionScore(awayScore, sport.slug)
      ) {
        return {
          validationError:
            `Scores must be whole numbers between 0 and ${maxScore}.`,
        } as const;
      }

      const existingPrediction =
        await tx.orm.public.Prediction
          .where({ userId, matchId })
          .first();

      if (existingPrediction) {
        return {
          alreadySubmitted: true,
          prediction: existingPrediction,
          predictionPoints: 0,
          challengeBonus: 0,
          balance: profile.currentPoints,
          totalPoints: profile.totalPoints,
          challengesCompletedNow: 0,
        };
      }

      const now = new Date().toISOString();

      const prediction =
        await tx.orm.public.Prediction.create({
          userId,
          matchId,
          homeScore,
          awayScore,
          pointsAwarded: PREDICTION_POINTS,
          status: "OPEN",
          createdAt: now,
        });

        await tx.orm.public.PointTransaction.create({
        userId,
        type: "PREDICTION",
        points: PREDICTION_POINTS,
        description: `Prediction submitted: ${homeScore} - ${awayScore}`,
        referenceId: String(prediction.id),
        referenceType: "PREDICTION",
        balanceAfter:
          profile.currentPoints + PREDICTION_POINTS,
        createdAt: now,
      });

      let challengeBonus = 0;
      let challengesCompletedNow = 0;
      let progressionBonus = 0;
      let nextProgressionBalance = profile.progressionPoints;
      let nextChallengeBalance =
        profile.currentPoints + PREDICTION_POINTS;
      let nextChallengeTotal =
        profile.totalPoints + PREDICTION_POINTS;

      /*
       * Advance only challenges specifically eligible
       * for a submitted prediction.
       */
      const eligibleSlugs = [
         "predict-the-match",
      ];

      for (const slug of eligibleSlugs) {
        const challenge = await tx.orm.public.Challenge
          .where({ slug, status: "ACTIVE" })
          .first();

        if (!challenge) continue;

        /*
         * Require the fan to have joined the challenge.
         * Do not silently enrol them from an activity.
         */
        const participation =
          await tx.orm.public.ChallengeParticipation
            .where({
              challengeId: challenge.id,
              userId,
            })
            .first();

        if (
          !participation ||
          participation.status === "COMPLETED"
        ) {
          continue;
        }

        const target =
          participation.target ??
          challenge.targetValue ??
          1;

        const progress = Math.min(
          participation.progress + 1,
          target
        );

        const completed = progress >= target;

        await tx.orm.public.ChallengeParticipation
          .where({ id: participation.id })
          .update({
            progress,
            status: completed ? "COMPLETED" : "ACTIVE",
            completedAt: completed ? now : null,
            updatedAt: now,
          });

        if (completed) {
          challengeBonus += challenge.pointsReward;
          challengesCompletedNow += 1;

          const progressionTaskKey =
            `CHALLENGE_COMPLETED:${participation.id}`;

          const existingProgressionAward =
            await tx.orm.public.ProgressionAward
              .where({
                userId,
                taskKey: progressionTaskKey,
              })
              .first();

          if (!existingProgressionAward) {
            await tx.orm.public.ProgressionAward.create({
              userId,
              taskKey: progressionTaskKey,
              points: 5,
              description: `Progression reward: completed ${challenge.title}`,
              createdAt: now,
            });

            progressionBonus += 5;
            nextProgressionBalance += 5;
          }

          nextChallengeBalance += challenge.pointsReward;
          nextChallengeTotal += challenge.pointsReward;

          await tx.orm.public.PointTransaction.create({
            userId,
            type: "CHALLENGE",
            points: challenge.pointsReward,
            description: `Completed challenge: ${challenge.title}`,
            referenceId: String(participation.id),
            referenceType: "CHALLENGE_PARTICIPATION",
            balanceAfter: nextChallengeBalance,
            createdAt: now,
          });
        }
      }

      /*
       * Update the fan profile once with the complete balance.
       */
      await tx.orm.public.FanProfile
        .where({ userId })
        .update({
          currentPoints: nextChallengeBalance,
          totalPoints: nextChallengeTotal,
          challengesCompleted:
            profile.challengesCompleted + challengesCompletedNow,
          progressionPoints: nextProgressionBalance,
          fanLevel: getFanLevel(nextProgressionBalance),
          updatedAt: now,
        });

      /*
       * Challenge transactions were created above. Their ledger
       * balanceAfter values must follow the prediction reward,
       * so update them in the next revision if your ledger UI
       * requires strict chronological balance ordering.
       */

      return {
        alreadySubmitted: false,
        prediction,
        predictionPoints: PREDICTION_POINTS,
        challengeBonus,
        balance: nextChallengeBalance,
        totalPoints: nextChallengeTotal,
        challengesCompletedNow,
        progressionBonus,
        progressionPoints: nextProgressionBalance,
        fanLevel: getFanLevel(nextProgressionBalance),
      };
    });

    if ("validationError" in result) {
      return NextResponse.json(
        { error: result.validationError },
        { status: 400 }
      );
    }

    if (result.alreadySubmitted) {
      return NextResponse.json(
        {
          success: false,
          alreadySubmitted: true,
          message: "You have already predicted this match.",
          prediction: result.prediction,
          predictionPoints: 0,
          challengeBonus: 0,
          balance: result.balance,
          totalPoints: result.totalPoints,
        },
        { status: 409 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Prediction submitted successfully.",
      prediction: result.prediction,
      predictionPoints: result.predictionPoints,
      challengeBonus: result.challengeBonus,
      totalEarned:
        result.predictionPoints + result.challengeBonus,
      balance: result.balance,
      totalPoints: result.totalPoints,
      challengesCompletedNow: result.challengesCompletedNow,
      progressionBonus: result.progressionBonus,
      progressionPoints: result.progressionPoints,
      fanLevel: result.fanLevel,
    });
  } catch (error) {
    console.error("POST /api/predictions error:", error);

    if (error instanceof Error) {
      const errors: Record<
        string,
        { message: string; status: number }
      > = {
        USER_NOT_ACTIVE: {
          message: "User account is not active",
          status: 403,
        },
        PROFILE_NOT_FOUND: {
          message: "Fan profile not found",
          status: 404,
        },
        MATCH_NOT_FOUND: {
          message: "Match not found",
          status: 404,
        },
        MATCH_NOT_AVAILABLE: {
          message:
            "Predictions are only available before a scheduled match starts.",
          status: 400,
        },
      };

      const known = errors[error.message];

      if (known) {
        return NextResponse.json(
          { error: known.message },
          { status: known.status }
        );
      }
    }

    return NextResponse.json(
      { error: "Failed to submit prediction" },
      { status: 500 }
    );
  }
}