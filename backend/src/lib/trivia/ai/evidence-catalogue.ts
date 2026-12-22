import "server-only";

import type { AITriviaSport } from "./types";

export const TRIVIA_EVIDENCE_CATALOGUE: Record<
  AITriviaSport,
  readonly string[]
> = {
  Football: [
    "https://www.theifab.com/laws-of-the-game/",
    "https://www.fifa.com/",
    "https://www.uefa.com/uefachampionsleague/history/",
    "https://www.premierleague.com/history",
  ],

  Basketball: [
    "https://www.nba.com/history",
    "https://www.nba.com/history/awards",
    "https://www.fiba.basketball/",
    "https://www.wnba.com/history",
  ],

  Cricket: [
    "https://www.lords.org/mcc/the-laws-of-cricket",
    "https://www.icc-cricket.com/",
    "https://www.espncricinfo.com/records",
  ],

  Tennis: [
    "https://www.itftennis.com/en/about-us/governance/rules-and-regulations/",
    "https://www.wimbledon.com/en_GB/about_wimbledon/history.html",
    "https://www.atptour.com/",
  ],

  Rugby: [
    "https://www.world.rugby/the-game/laws/home",
    "https://www.world.rugby/",
  ],

  Volleyball: [
    "https://www.fivb.com/",
    "https://www.volleyballworld.com/",
  ],

  Baseball: [
    "https://www.mlb.com/glossary",
    "https://www.mlb.com/history",
    "https://www.wbsc.org/",
  ],

  Boxing: [
    "https://worldboxing.org/",
    "https://wbcboxing.com/",
  ],

  Athletics: [
    "https://worldathletics.org/records",
    "https://worldathletics.org/",
  ],

  Swimming: [
    "https://www.worldaquatics.com/",
    "https://www.worldaquatics.com/swimming",
  ],

  Hockey: [
    "https://www.fih.hockey/",
    "https://www.nhl.com/",
  ],

  "Table Tennis": [
    "https://www.ittf.com/",
  ],

  Badminton: [
    "https://bwfbadminton.com/",
  ],

  Golf: [
    "https://www.randa.org/",
    "https://www.usga.org/",
    "https://www.pgatour.com/",
  ],

  Handball: [
    "https://www.ihf.info/",
  ],

  Motorsport: [
    "https://www.formula1.com/",
    "https://www.fia.com/",
  ],

  "American Football": [
    "https://www.nfl.com/",
    "https://www.nfl.com/history/",
  ],
};
