import type {
  NormalizedPredictionFixture,
} from "./fixture-types";

export type FormResult = "W" | "D" | "L";

export type TeamForm = {
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsScored: number;
  goalsConceded: number;
  form: FormResult[];
};

export type HeadToHead = {
  played: number;
  homeWins: number;
  draws: number;
  awayWins: number;
};

function completedFixtures(
  fixtures: NormalizedPredictionFixture[],
  cutoff: number
): NormalizedPredictionFixture[] {
  if (!Number.isFinite(cutoff)) {
    return [];
  }

  const unique = new Map<
    string,
    NormalizedPredictionFixture
  >();

  const conflicts = new Set<string>();

  for (const fixture of fixtures) {
    const kickoff = Date.parse(
      fixture.scheduledAt
    );

    if (
      fixture.sportSlug !== "football" ||
      fixture.status !== "FINISHED" ||
      !Number.isFinite(kickoff) ||
      kickoff >= cutoff ||
      fixture.homeScore === null ||
      fixture.awayScore === null ||
      !Number.isSafeInteger(fixture.homeScore) ||
      !Number.isSafeInteger(fixture.awayScore) ||
      fixture.homeScore < 0 ||
      fixture.awayScore < 0 ||
      fixture.homeTeam.providerTeamId ===
        fixture.awayTeam.providerTeamId
    ) {
      continue;
    }

    const key = [
      fixture.providerName,
      fixture.providerFixtureId,
    ].join(":");

    const previous = unique.get(key);

    if (previous) {
      if (
        previous.homeScore !== fixture.homeScore ||
        previous.awayScore !== fixture.awayScore ||
        previous.scheduledAt !== fixture.scheduledAt ||
        previous.homeTeam.providerTeamId !==
          fixture.homeTeam.providerTeamId ||
        previous.awayTeam.providerTeamId !==
          fixture.awayTeam.providerTeamId
      ) {
        conflicts.add(key);
      }

      continue;
    }

    unique.set(key, fixture);
  }

  return [...unique.entries()]
    .filter(([key]) => !conflicts.has(key))
    .map(([, fixture]) => fixture)
    .sort(
      (a, b) =>
        Date.parse(b.scheduledAt) -
        Date.parse(a.scheduledAt)
    );
}

export function calculateTeamForm(
  fixtures: NormalizedPredictionFixture[],
  providerTeamId: string,
  cutoff = Date.now()
): TeamForm | null {
  const matches = completedFixtures(
    fixtures,
    cutoff
  ).filter(
    fixture =>
      fixture.homeTeam.providerTeamId ===
        providerTeamId ||
      fixture.awayTeam.providerTeamId ===
        providerTeamId
  ).slice(0, 5);

  if (matches.length === 0) {
    return null;
  }

  const result: TeamForm = {
    played: matches.length,
    wins: 0,
    draws: 0,
    losses: 0,
    goalsScored: 0,
    goalsConceded: 0,
    form: [],
  };

  for (const match of matches) {
    const isHome =
      match.homeTeam.providerTeamId ===
      providerTeamId;

    const scored = isHome
      ? match.homeScore!
      : match.awayScore!;

    const conceded = isHome
      ? match.awayScore!
      : match.homeScore!;

    result.goalsScored += scored;
    result.goalsConceded += conceded;

    if (scored > conceded) {
      result.wins++;
      result.form.push("W");
    } else if (scored === conceded) {
      result.draws++;
      result.form.push("D");
    } else {
      result.losses++;
      result.form.push("L");
    }
  }

  return result;
}

export function calculateHeadToHead(
  fixtures: NormalizedPredictionFixture[],
  homeTeamId: string,
  awayTeamId: string,
  cutoff = Date.now()
): HeadToHead | null {
  if (homeTeamId === awayTeamId) {
    return null;
  }

  const matches = completedFixtures(
    fixtures,
    cutoff
  ).filter(fixture => {
    const home =
      fixture.homeTeam.providerTeamId;

    const away =
      fixture.awayTeam.providerTeamId;

    return (
      (home === homeTeamId &&
        away === awayTeamId) ||
      (home === awayTeamId &&
        away === homeTeamId)
    );
  }).slice(0, 5);

  if (matches.length === 0) {
    return null;
  }

  const result: HeadToHead = {
    played: matches.length,
    homeWins: 0,
    draws: 0,
    awayWins: 0,
  };

  for (const match of matches) {
    const sameOrientation =
      match.homeTeam.providerTeamId ===
      homeTeamId;

    const homeScore = sameOrientation
      ? match.homeScore!
      : match.awayScore!;

    const awayScore = sameOrientation
      ? match.awayScore!
      : match.homeScore!;

    if (homeScore > awayScore) {
      result.homeWins++;
    } else if (homeScore === awayScore) {
      result.draws++;
    } else {
      result.awayWins++;
    }
  }

  return result;
}
