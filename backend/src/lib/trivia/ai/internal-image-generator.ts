import "server-only";

import sharp from "sharp";

import { createHash } from "node:crypto";

import {
  AI_TRIVIA_SPORTS,
} from "./config";

import {
  getHybridImageConfig,
} from "./hybrid-image-config";

import type {
  GeneratedTriviaImage,
  TriviaImageRequest,
} from "./image-generator";

const PALETTES = [
  ["#062f49", "#041f32", "#f6bd35"],
  ["#102d48", "#071a2b", "#3c94d9"],
  ["#123b32", "#071e22", "#7ccf72"],
  ["#29294a", "#081f35", "#f6bd35"],
  ["#17394e", "#071c30", "#7ccf72"],
  ["#26364d", "#092238", "#3c94d9"],
] as const;

const SPORTS_ART: Record<
  typeof AI_TRIVIA_SPORTS[number],
  string
> = {
  Football: `
    <circle r="112" fill="#f4f6fa" stroke="#c8d4df" stroke-width="5"/>
    <polygon points="0,-42 40,-12 25,35 -25,35 -40,-12"
      fill="#173047"/>
    <path d="M0 -42 L0 -112 M40 -12 L105 -35
      M25 35 L65 92 M-25 35 L-65 92 M-40 -12 L-105 -35"
      fill="none" stroke="#173047" stroke-width="5"/>
    <path d="M-35 -106 L0 -80 L35 -106
      M105 -35 L78 0 L105 35
      M65 92 L20 83 L0 112
      M-65 92 L-20 83 L0 112
      M-105 -35 L-78 0 L-105 35"
      fill="#173047"/>
  `,

  Basketball: `
    <circle r="112" fill="#e88a39" stroke="#f8bd75" stroke-width="5"/>
    <path d="M-112 0 H112 M0 -112 V112
      M-78 -80 Q70 0 -78 80
      M78 -80 Q-70 0 78 80"
      fill="none" stroke="#38271e" stroke-width="8"/>
  `,

  Cricket: `
    <g transform="rotate(-28)">
      <rect x="-27" y="-150" width="54" height="220"
        rx="12" fill="#e2ba78"/>
      <rect x="-10" y="65" width="20" height="90"
        rx="7" fill="#173047"/>
      <path d="M-13 -130 V45 M12 -130 V45"
        stroke="#b98b4c" stroke-width="3"/>
    </g>
    <circle cx="105" cy="80" r="43" fill="#b83e42"/>
    <path d="M80 48 Q125 80 80 112"
      fill="none" stroke="#f5e3d4" stroke-width="4"/>
  `,

  Tennis: `
    <g transform="rotate(28)">
      <ellipse cy="-45" rx="80" ry="105"
        fill="#183e58" stroke="#e8edf3" stroke-width="12"/>
      <path d="M-45 -125 V35 M-15 -145 V55
        M15 -145 V55 M45 -125 V35
        M-65 -100 H65 M-78 -65 H78
        M-78 -30 H78 M-65 5 H65 M-40 40 H40"
        stroke="#b4d4e3" stroke-width="2"/>
      <rect x="-12" y="60" width="24" height="115"
        rx="8" fill="#f6bd35"/>
    </g>
    <circle cx="120" cy="90" r="35" fill="#c9e85b"/>
    <path d="M95 65 Q145 90 95 115"
      fill="none" stroke="#f6f9e9" stroke-width="4"/>
  `,

  Rugby: `
    <g transform="rotate(-30)">
      <ellipse rx="145" ry="78"
        fill="#e7eaf0" stroke="#c5d0db" stroke-width="5"/>
      <path d="M-110 -48 L-110 48 M110 -48 L110 48"
        stroke="#3c94d9" stroke-width="24"/>
      <path d="M-45 0 H45 M-30 -10 V10
        M-10 -10 V10 M10 -10 V10 M30 -10 V10"
        stroke="#173047" stroke-width="5"/>
    </g>
  `,

  Volleyball: `
    <circle r="112" fill="#e9edf4" stroke="#c3d4e2" stroke-width="5"/>
    <g fill="none" stroke="#3c94d9" stroke-width="18">
      <path d="M0 0 Q-80 -25 -95 -58"/>
      <path d="M0 0 Q30 -80 65 -90"/>
      <path d="M0 0 Q50 65 35 106"/>
      <path d="M-20 -108 Q-55 -30 -100 45"/>
      <path d="M108 -20 Q35 -50 -45 -80"/>
      <path d="M-65 90 Q0 45 100 45"/>
    </g>
  `,

  Baseball: `
    <g transform="rotate(35)">
      <rect x="-18" y="-150" width="36" height="235"
        rx="18" fill="#dfb77a"/>
      <rect x="-10" y="65" width="20" height="85"
        rx="6" fill="#8c613c"/>
    </g>
    <circle cx="100" cy="75" r="49" fill="#f1eee5"/>
    <path d="M70 38 Q120 75 70 112
      M130 38 Q80 75 130 112"
      fill="none" stroke="#c84d50" stroke-width="4"/>
  `,

  Boxing: `
    <g transform="rotate(-15)">
      <rect x="-115" y="-95" width="120" height="155"
        rx="48" fill="#cf484c"/>
      <ellipse cx="0" cy="10" rx="38" ry="48"
        fill="#ac343a"/>
      <rect x="-105" y="50" width="100" height="70"
        rx="12" fill="#e1e6ef"/>
    </g>
    <g transform="translate(95 20) rotate(20)">
      <rect x="-45" y="-90" width="110" height="150"
        rx="44" fill="#3c94d9"/>
      <ellipse cx="-45" cy="5" rx="30" ry="43"
        fill="#246eaa"/>
      <rect x="-35" y="50" width="90" height="65"
        rx="10" fill="#e1e6ef"/>
    </g>
  `,

  Athletics: `
    <g fill="none" stroke-linecap="round"
      stroke-linejoin="round">
      <circle cx="45" cy="-115" r="30" fill="#f6bd35"/>
      <path d="M20 -75 L-30 10 L35 65
        L110 120 M-30 10 L-90 110
        M5 -50 L80 -15 L120 -60
        M5 -50 L-65 -30 L-105 20"
        stroke="#e8edf3" stroke-width="26"/>
    </g>
  `,

  Swimming: `
    <g fill="none" stroke="#3c94d9"
      stroke-width="12" stroke-linecap="round">
      <path d="M-155 40 Q-120 5 -85 40
        T-15 40 T55 40 T125 40"/>
      <path d="M-155 80 Q-120 45 -85 80
        T-15 80 T55 80 T125 80"/>
      <path d="M-155 120 Q-120 85 -85 120
        T-15 120 T55 120 T125 120"/>
    </g>
    <circle cx="65" cy="-30" r="32" fill="#f6bd35"/>
    <path d="M-100 20 L-15 -30 L30 5
      M-15 -30 L-65 -95 L25 -120"
      fill="none" stroke="#e8edf3"
      stroke-width="25" stroke-linecap="round"/>
  `,

  Hockey: `
    <path d="M-80 -150 L20 105
      Q40 145 125 125"
      fill="none" stroke="#e7edf4"
      stroke-width="25" stroke-linecap="round"/>
    <path d="M-80 -150 L-55 -85"
      stroke="#3c94d9" stroke-width="28"/>
    <circle cx="115" cy="65" r="27" fill="#f6bd35"/>
  `,

  "Table Tennis": `
    <g transform="rotate(-25)">
      <ellipse cy="-45" rx="95" ry="105"
        fill="#c9474c" stroke="#e9c48d" stroke-width="8"/>
      <rect x="-18" y="50" width="36" height="100"
        rx="9" fill="#d4a875"/>
    </g>
    <circle cx="120" cy="65" r="31" fill="#f4f5f7"/>
  `,

  Badminton: `
    <g transform="rotate(-25)">
      <ellipse cy="-65" rx="70" ry="90"
        fill="#163a53" stroke="#e7edf4" stroke-width="9"/>
      <path d="M-40 -130 V0 M0 -150 V20 M40 -130 V0
        M-60 -105 H60 M-68 -65 H68 M-60 -25 H60"
        stroke="#a9d2e5" stroke-width="2"/>
      <path d="M0 25 V150"
        stroke="#f6bd35" stroke-width="15"/>
    </g>
    <g transform="translate(100 50) rotate(25)">
      <path d="M-16 15 L-45 -75 H45 L16 15 Z"
        fill="#e9edf3" stroke="#bac9d7" stroke-width="4"/>
      <path d="M-30 -75 L-10 15 M0 -75 V15
        M30 -75 L10 15"
        stroke="#9eb1c1" stroke-width="3"/>
      <ellipse cy="18" rx="18" ry="15" fill="#d7b58b"/>
    </g>
  `,

  Golf: `
    <path d="M-65 -150 L40 95"
      stroke="#dce5ef" stroke-width="13"/>
    <path d="M40 95 Q110 65 130 100
      Q135 130 45 130 Z"
      fill="#aebfce"/>
    <path d="M-65 -150 L-42 -95"
      stroke="#f6bd35" stroke-width="22"/>
    <circle cx="-65" cy="100" r="39" fill="#f5f6f8"/>
    <g fill="#c6d0d8">
      <circle cx="-75" cy="85" r="4"/>
      <circle cx="-50" cy="85" r="4"/>
      <circle cx="-65" cy="105" r="4"/>
      <circle cx="-80" cy="115" r="4"/>
      <circle cx="-45" cy="115" r="4"/>
    </g>
  `,

  Handball: `
    <circle r="110" fill="#e5e9f1" stroke="#bccbd9" stroke-width="5"/>
    <g fill="#3c94d9">
      <path d="M-35 -105 L35 -105 L55 -40
        L0 -15 L-55 -40 Z"/>
      <path d="M-105 -25 L-55 -40 L-20 20
        L-55 85 L-100 50 Z"/>
      <path d="M105 -25 L55 -40 L20 20
        L55 85 L100 50 Z"/>
      <path d="M-55 85 L0 50 L55 85 L30 106 H-30 Z"/>
    </g>
  `,

  Motorsport: `
    <circle r="125" fill="#182331" stroke="#536171" stroke-width="8"/>
    <circle r="85" fill="#aab9c9" stroke="#e4ebf2" stroke-width="5"/>
    <circle r="55" fill="#23374b"/>
    <g stroke="#dce5ed" stroke-width="15">
      <path d="M0 -75 V-20 M0 20 V75
        M-75 0 H-20 M20 0 H75
        M-53 -53 L-15 -15 M15 15 L53 53
        M53 -53 L15 -15 M-15 15 L-53 53"/>
    </g>
    <circle r="22" fill="#f6bd35"/>
  `,

  "American Football": `
    <g transform="rotate(-30)">
      <path d="M-150 0 Q0 -165 150 0
        Q0 165 -150 0 Z"
        fill="#a86b40" stroke="#d4a27d" stroke-width="5"/>
      <path d="M-100 -42 V42 M100 -42 V42"
        stroke="#f1eee8" stroke-width="20"/>
      <path d="M-45 0 H45 M-30 -12 V12
        M-10 -12 V12 M10 -12 V12 M30 -12 V12"
        stroke="#f1eee8" stroke-width="6"/>
    </g>
  `,
};

export function buildInternalSportsSvg(
  input: TriviaImageRequest & {
    sports?: (typeof AI_TRIVIA_SPORTS)[number][];
  }
): string {
  const config = getHybridImageConfig();

  if (!config.internalImagesEnabled) {
    throw new Error(
      "INTERNAL_TRIVIA_IMAGES_DISABLED"
    );
  }

  if (
    !input ||
    !["QUESTION", "QUIZ_COVER"].includes(input.kind) ||
    typeof input.prompt !== "string" ||
    input.prompt.length < 10 ||
    input.prompt.length > 1500
  ) {
    throw new Error(
      "INVALID_INTERNAL_IMAGE_REQUEST"
    );
  }

  const seed = createHash("sha256")
    .update(JSON.stringify({
      kind: input.kind,
      sport: input.sport,
      sports: input.sports,
      prompt: input.prompt,
    }))
    .digest();

  const palette =
    PALETTES[seed[0] % PALETTES.length];

  const [primary, secondary, accent] = palette;

  const sports = [
    ...new Set(
      input.sports ??
        (input.sport ? [input.sport] : [])
    ),
  ];

  if (
    !sports.length ||
    sports.length > AI_TRIVIA_SPORTS.length ||
    sports.some(
      sport =>
        !Object.prototype.hasOwnProperty.call(
          SPORTS_ART,
          sport
        )
    )
  ) {
    throw new Error(
      "UNSUPPORTED_INTERNAL_IMAGE_SPORT"
    );
  }

  const artwork = sports.length === 1
    ? `
      <g transform="translate(600 340)
        rotate(${(seed[1] % 25) - 12})
        scale(1.55)">
        ${SPORTS_ART[sports[0]]}
      </g>
    `
    : sports.map((sport, index) => {
        const columns = Math.min(
          5,
          Math.ceil(Math.sqrt(sports.length * 1.6))
        );

        const rows = Math.ceil(
          sports.length / columns
        );

        const row = Math.floor(index / columns);
        const column = index % columns;

        const countInRow = Math.min(
          columns,
          sports.length - row * columns
        );

        const cellWidth = 1040 / columns;
        const cellHeight = 490 / rows;

        const x = 600 +
          (column - (countInRow - 1) / 2) *
          cellWidth;

        const y = 90 +
          (row + .5) * cellHeight;

        const scale = Math.min(
          1.05,
          cellWidth / 350,
          cellHeight / 350
        );

        return `
          <g transform="translate(${x} ${y})
            scale(${scale})">
            ${SPORTS_ART[sport]}
          </g>
        `;
      }).join("");

  const layout = seed[2] % 3;

  const decoration = layout === 0
    ? `
      <circle cx="600" cy="337" r="265"
        fill="none" stroke="${accent}"
        stroke-width="2" opacity=".35"/>
      <circle cx="600" cy="337" r="310"
        fill="none" stroke="${accent}"
        stroke-width="1" opacity=".2"/>
    `
    : layout === 1
      ? `
        <path d="M0 550 L950 0 H1200 L250 675 H0 Z"
          fill="${accent}" opacity=".08"/>
        <path d="M0 630 L1100 0"
          stroke="${accent}" opacity=".25"
          stroke-width="4"/>
      `
      : `
        <path d="M0 130 H1200 M0 545 H1200"
          stroke="${accent}" opacity=".2"
          stroke-width="2"/>
        <rect x="90" y="65" width="1020" height="545"
          rx="45" fill="none"
          stroke="${accent}" opacity=".18"
          stroke-width="2"/>
      `;

  return `
    <svg xmlns="http://www.w3.org/2000/svg"
      width="1200" height="675"
      viewBox="0 0 1200 675">

      <defs>
        <linearGradient id="background"
          x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="${primary}"/>
          <stop offset="1" stop-color="${secondary}"/>
        </linearGradient>

        <radialGradient id="glow">
          <stop offset="0" stop-color="${accent}"
            stop-opacity=".23"/>
          <stop offset="1" stop-color="${accent}"
            stop-opacity="0"/>
        </radialGradient>
      </defs>

      <rect width="1200" height="675"
        fill="url(#background)"/>

      <ellipse cx="600" cy="337"
        rx="550" ry="325" fill="url(#glow)"/>

      ${decoration}

      <ellipse cx="600" cy="565"
        rx="240" ry="22"
        fill="#000000" opacity=".20"/>

      ${artwork}

      <path d="M40 40 H125 M40 40 V95
        M1160 635 H1075 M1160 635 V580"
        fill="none" stroke="${accent}"
        stroke-width="4" opacity=".85"/>

      <rect x="0" y="665" width="1200"
        height="10" fill="${accent}"/>
    </svg>
  `;
}

export async function generateInternalTriviaImage(
  input: TriviaImageRequest & {
    sports?: (typeof AI_TRIVIA_SPORTS)[number][];
  }
): Promise<GeneratedTriviaImage> {
  const svg = buildInternalSportsSvg(input);

  const bytes = await sharp(
    Buffer.from(svg),
    {
      failOn: "warning",
      limitInputPixels: 16_777_216,
    }
  )
    .webp({
      quality: 85,
      effort: 4,
    })
    .toBuffer();

  if (
    bytes.length === 0 ||
    bytes.length > 1024 * 1024
  ) {
    throw new Error(
      "INTERNAL_TRIVIA_IMAGE_SIZE_INVALID"
    );
  }

  return {
    bytes,
    mimeType: "image/webp",
    model: "sportyfanz-internal-svg-v1",
    totalTokens: null,
  };
}
