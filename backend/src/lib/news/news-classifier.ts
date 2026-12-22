import type {
  NewsTopic,
  NewsGeography,
} from "./editorial-config";

import {
  normalizeNewsText,
} from "./editorial-quality";

export type NewsClassification = {
  sport: string;
  topic: NewsTopic;
  geography: NewsGeography;
  regions: NewsGeography[];
};

const SPORT_PATTERNS: Array<[string, RegExp]> = [
  ["American Football", /\b(nfl|super bowl|american football|touchdowns?|afc south|nfc east|jacksonville jaguars|pittsburgh steelers)\b/i],
  ["Table Tennis", /\b(table tennis|ping pong)\b/i],
  ["Basketball", /\b(basketball|nba|wnba|euroleague|d.tigers|d.tigress)\b/i],
  ["Cricket", /\b(cricket|ipl|t20|the ashes)\b/i],
  ["Tennis", /\b(tennis|wimbledon|atp|wta|roland garros)\b/i],
  ["Athletics", /\b(athletics|marathon|sprinter|hurdles|track and field)\b/i],
  ["Boxing", /\b(boxing|boxer|heavyweight title|anthony joshua|tyson fury)\b/i],
  ["MMA", /\b(mma|ufc|mixed martial arts)\b/i],
  ["Wrestling", /\b(wrestling|wwe)\b/i],
  ["Formula 1", /\b(formula 1|formula one|f1|grand prix)\b/i],
  ["Motorsport", /\b(motogp|motorsport)\b/i],
  ["Rugby", /\b(rugby|six nations|springboks|rugby union|gregor townsend|glasgow warriors)\b/i],
  ["Baseball", /\b(baseball|mlb)\b/i],
  ["Volleyball", /\bvolleyball\b/i],
  ["Swimming", /\b(swimming|swimmer)\b/i],
  ["Hockey", /\b(hockey|nhl)\b/i],
  ["Golf", /\b(golf|pga|ryder cup)\b/i],
  ["Darts", /\b(darts?|pdc|world darts championship)\b/i],
  ["Badminton", /\bbadminton\b/i],
  ["Handball", /\bhandball\b/i],
  ["Football", /\b(football|soccer|women['’]s world cup|premier league|champions league|la liga|serie a|bundesliga|ligue 1|fifa|uefa|afcon|wafcon|npfl|nwfl|super eagles|super falcons|arsenal|liverpool|newcastle|tottenham|spurs|chelsea|paris saint-germain|\bpsg\b|rb leipzig|manchester united|man utd|manchester city|man city)\b/i],
];

const TOPIC_PATTERNS: Array<[NewsTopic, RegExp]> = [
  ["Transfer Rumours", /\b(rumou?rs?|linked with|transfer speculation|could sign|might sign|interested in signing|reportedly set to join|keen to join|face competition from|targeted by|asking price|on [\p{L}'’-]+ radar|(?:eye|eyes|eyed)\s+(?:[A-Z][\p{L}'’-]*\s+){1,3}[A-Z][\p{L}'’-]*)\b/iu],

  ["Recovery Updates", /\b(returns? to training|back in training|injury recovery|recovers? from injury|returns? from injury)\b/i],

  ["Injuries", /\b(injur(?:y|ies|ed)|hamstring|ankle injury|ruled out|fitness setback|torn ligament|fracture)\b/i],

  ["Managerial Changes", /\b(sacked|dismissed|resigns?|appointed as coach|appointed as manager|new head coach|new manager|coaching appointment)\b/i],

  ["Contract Updates", /\b(contract renewal|contract extension|new contract|extends? contract|renews? contract|contract expires)\b/i],

  ["New Signings", /\b(new signing|completes? (?:the )?signing|announces? (?:the )?signing|signs? for|signed for|joins? from)\b/i],

  ["Transfers", /\b(transfer|transfer fee|loan move|loan deal|transfer window)\b/i],

  ["Suspensions", /\b(suspended|suspension|disciplinary action|match ban|doping ban|\d+[- ]match ban|banned(?:\s+for|\s+like)?|coach banned|player banned)\b/i],

  ["Squad Announcements", /\b(names? (?:his |her |the )?squad|announces? (?:the )?squad|squad announcement|squad list|call-ups?)\b/i],

  ["Records and Achievements", /\b(world record|breaks? (?:the )?record|record-breaking|personal best|historic achievement)\b/i],

  ["Awards", /\b(ball[oa]n d.or|player of the year|coach of the year|award|nomination)\b/i],

  ["Refereeing and VAR", /\b(var controversy|refereeing controversy|referee decision|video assistant referee|var decision)\b/i],

  ["Retirements", /\b(retires?|retired|retirement)\b/i],

  ["Match Previews", /\b(match preview|team news|ahead of the match|predicted lineup|match buildup)\b/i],

  ["Match Reports", /\b(defeats?|beats?|victory|match report|draws? with|wins? against|loses? to)\b/i],

  ["Competition News", /\b(competition draw|tournament draw|drawn with|qualifies?|qualification|fixtures announced|tournament schedule|play-?off(?:s)?|bids? to host|bid to host|world darts championship|afcon hosting|world cup draw)\b/i],

  ["Interviews", /\b(exclusive interview|interview|speaks out)\b/i],

  ["Club Management", /\b(club ownership|club takeover|sporting director|club president|board chairman)\b/i],

  ["Sports Development", /\b(grassroots|grassroot|sports development|sports infrastructure|sports academy|blind football development|blind footballers)\b/i],

  ["Sponsorships", /\b(sponsorship|sponsor agreement|commercial partnership)\b/i],

  ["Breaking News", /^\s*breaking(?: news)?\s*:/i],
];

const NIGERIA_PATTERN =
  /\b(nigeria|nigerian|super eagles|super falcons|flying eagles|golden eaglets|npfl|nwfl|nff|d.tigers|d.tigress|enyimba|rangers international|kano pillars|rivers united|rem[o]? stars|abia comets|bendel insurance|victor osimhen|ademola lookman|asisat oshoala|tobi amusan)\b/i;

const AFRICA_PATTERN =
  /\b(africa|african|afcon|wafcon|caf champions league|caf confederation cup|ghana|ghanaian|senegal|senegalese|morocco|moroccan|egypt|egyptian|cameroon|cameroonian|algeria|algerian|tunisia|tunisian|south africa|ivory coast|ivorian|kenya|kenyan|ethiopia|ethiopian|uganda|ugandan|zambia|zambian|zimbabwe|mali|angola|congo|gabon|sudan|libya|tanzania|rwanda|benin|togo|burkina faso|cape verde|mozambique|namibia|botswana|mauritania|guinea|gambia|sierra leone|liberia|niger|madagascar|mohamed salah|sadio mane|achraf hakimi|basketball africa league)\b/i;

const INTERNATIONAL_PATTERN =
  /\b(europe|european|england|english premier league|premier league|spain|la liga|germany|bundesliga|italy|serie a|france|ligue 1|portugal|saudi arabia|mls|nba|wnba|uefa|fifa world cup|united states|australia|brazil|argentina|turkey|turkish league)\b/i;

export function classifyNews(input: {
  title: string;
  description: string;
  category?: string;
  sportHint?: string;
  articleUrl?: string;
}): NewsClassification {
  const title = normalizeNewsText(input.title);

  let articlePath = "";
  if (input.articleUrl) {
    try {
      articlePath = new URL(input.articleUrl).pathname.replace(/[-_/]+/g, " ");
    } catch {
      articlePath = "";
    }
  }

  const text = normalizeNewsText(
    `${title} ${input.category ?? ""} ${input.description} ${articlePath}`
  );

  const sport =
    SPORT_PATTERNS.find(([, pattern]) =>
      pattern.test(title)
    )?.[0] ??
    SPORT_PATTERNS.find(([, pattern]) =>
      pattern.test(input.category ?? "")
    )?.[0] ??
    input.sportHint ??
    SPORT_PATTERNS.find(([, pattern]) =>
      pattern.test(text)
    )?.[0] ??
    "Other";

  const topicText = normalizeNewsText(
    `${title} ${input.description}`
  );

  const breakingPattern = TOPIC_PATTERNS.find(
    ([candidate]) => candidate === "Breaking News"
  )?.[1];

  const topic =
    (breakingPattern?.test(title) ? "Breaking News" : undefined) ??
    TOPIC_PATTERNS.find(
      ([candidate, pattern]) =>
        candidate !== "Breaking News" && pattern.test(topicText)
    )?.[0] ??
    "General News";

  const nigeria = NIGERIA_PATTERN.test(text);
  const africa = AFRICA_PATTERN.test(text);
  const international = INTERNATIONAL_PATTERN.test(text);

  const geography: NewsGeography =
    nigeria
      ? "Nigeria"
      : africa
        ? "Africa"
        : "International";

  const regions: NewsGeography[] = [geography];

  if (nigeria && africa) {
    regions.push("Africa");
  }

  if (
    international &&
    geography !== "International"
  ) {
    regions.push("International");
  }

  return {
    sport,
    topic,
    geography,
    regions,
  };
}
