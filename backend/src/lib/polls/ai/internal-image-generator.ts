import "server-only";

import sharp from "sharp";

import { createHash } from "node:crypto";

import {
  POLL_IMAGE_CONFIG,
} from "./config";

import type {
  GeneratedPollContent,
  PollAutomationSport,
} from "./types";

export type RawPollImage = {
  bytes: Buffer;
  mimeType:
    | "image/png"
    | "image/jpeg"
    | "image/webp";
  source:
    | "INTERNAL_GRAPHIC"
    | "GENERATIVE_IMAGE";
  model: string;
};

const PALETTES: Record<
  PollAutomationSport,
  readonly [string, string, string]
> = {
  Football: ["#071c25", "#087443", "#b7f76c"],
  Basketball: ["#201020", "#b45309", "#ffb347"],
  Cricket: ["#09251d", "#176b46", "#e9c46a"],
  Tennis: ["#101d38", "#2563a5", "#d9f95b"],
  Rugby: ["#17251b", "#426b35", "#f0c987"],
  Volleyball: ["#102b46", "#197c9d", "#f9dc5c"],
  Baseball: ["#182b42", "#345f8b", "#f2e8cf"],
  Boxing: ["#240e1b", "#a61b35", "#f7b267"],
  Athletics: ["#301b18", "#ad4e32", "#ffd166"],
  Swimming: ["#072c4b", "#087eaa", "#7de2fc"],
  Hockey: ["#142437", "#446a94", "#d9edff"],
  "Table Tennis": ["#25152e", "#7648a8", "#f59e9e"],
  Badminton: ["#172d2a", "#148a70", "#c5f4e0"],
  Golf: ["#11291b", "#39774b", "#d9ed92"],
  Handball: ["#281b37", "#7550a5", "#f0b8ff"],
  Motorsport: ["#201d29", "#ae243c", "#f8d86a"],
  "American Football": ["#14251f", "#496b39", "#e8b779"],
};

function equipment(
  sport: PollAutomationSport,
  accent: string
): string {
  const ball = (
    fill: string,
    details = ""
  ) => `
    <circle cx="0" cy="0" r="172"
      fill="${fill}"
      stroke="#ffffff"
      stroke-opacity=".45"
      stroke-width="5"/>
    ${details}
  `;

  switch (sport) {
    case "Football":
      return ball("#f3f5ef", `
        <polygon points="
          0,-65 62,-20 38,53 -38,53 -62,-20"
          fill="#17212b"/>
        <path d="
          M0 -65 L0 -170
          M62 -20 L162 -55
          M38 53 L100 139
          M-38 53 L-100 139
          M-62 -20 L-162 -55"
          stroke="#17212b"
          stroke-width="12" fill="none"/>
      `);

    case "Basketball":
      return ball("#e88a32", `
        <path d="
          M-170 0 H170
          M0 -170 V170
          M-120 -120 Q80 0 -120 120
          M120 -120 Q-80 0 120 120"
          fill="none" stroke="#442015"
          stroke-width="10"/>
      `);

    case "Cricket":
      return `
        <g transform="rotate(-28)">
          <rect x="-52" y="-55"
            width="104" height="240" rx="12"
            fill="#e6bf83"/>
          <rect x="-18" y="-210"
            width="36" height="160" rx="12"
            fill="#f4dfba"/>
          <path d="M-45 155 H45"
            stroke="#96623d" stroke-width="12"/>
        </g>
        <circle cx="130" cy="100"
          r="65" fill="#c83d48"/>
        <path d="M100 45 Q150 100 100 155"
          stroke="#f4dfba"
          stroke-width="5"
          fill="none"/>
      `;

    case "Tennis":
    case "Badminton":
      return `
        <g transform="rotate(-35)">
          <ellipse cx="0" cy="-65"
            rx="105" ry="145"
            fill="none"
            stroke="${accent}"
            stroke-width="20"/>
          <path d="M0 80 V230"
            stroke="#edf5fa"
            stroke-width="28"
            stroke-linecap="round"/>
          <g stroke="#ffffff"
            stroke-opacity=".45"
            stroke-width="3">
            <path d="
              M-60 -175 V45
              M-30 -195 V65
              M0 -200 V70
              M30 -195 V65
              M60 -175 V45
              M-95 -125 H95
              M-100 -85 H100
              M-100 -45 H100
              M-90 -5 H90"/>
          </g>
        </g>
        ${
          sport === "Tennis"
            ? `<circle cx="140" cy="120"
                 r="62" fill="#d9f95b"/>
               <path d="
                 M105 70 Q170 120 105 170"
                 fill="none" stroke="#ffffff"
                 stroke-width="5"/>`
            : `<path d="
                 M100 70 L185 30
                 L215 110 L120 125 Z"
                 fill="#f1f5f9"/>
               <circle cx="105" cy="112"
                 r="27" fill="${accent}"/>`
        }
      `;

    case "Rugby":
    case "American Football":
      return `
        <g transform="rotate(-30)">
          <ellipse rx="210" ry="115"
            fill="${
              sport === "Rugby"
                ? "#e8e7db"
                : "#a86a3c"
            }"
            stroke="#ffffff"
            stroke-width="5"/>
          <path d="M-75 0 H75"
            stroke="#ffffff"
            stroke-width="12"/>
          <path d="
            M-50 -20 V20
            M-25 -20 V20
            M0 -20 V20
            M25 -20 V20
            M50 -20 V20"
            stroke="#ffffff"
            stroke-width="6"/>
        </g>
      `;

    case "Volleyball":
    case "Handball":
      return ball("#f1f5f9", `
        <path d="
          M0 -170 Q-100 -40 0 0
          Q100 40 0 170
          M-170 0 Q-40 100 0 0
          Q40 -100 170 0"
          stroke="${accent}"
          stroke-width="26"
          fill="none"/>
      `);

    case "Baseball":
      return ball("#f7eee3", `
        <path d="
          M-100 -135 Q0 0 -100 135
          M100 -135 Q0 0 100 135"
          stroke="#ba3447"
          stroke-width="9"
          stroke-dasharray="12 9"
          fill="none"/>
      `);

    case "Boxing":
      return `
        <g transform="rotate(-18)">
          <rect x="-100" y="65"
            width="175" height="120" rx="24"
            fill="#8f1730"/>
          <rect x="-135" y="-145"
            width="240" height="240" rx="100"
            fill="#dc3545"/>
          <ellipse cx="95" cy="25"
            rx="58" ry="90"
            fill="#b72039"/>
          <path d="M-95 90 H65"
            stroke="#f8d7da"
            stroke-width="10"/>
        </g>
      `;

    case "Athletics":
      return `
        <g transform="rotate(-20)">
          <path d="
            M-195 30 L-100 5
            L-45 -125 L35 -100
            L70 -15 L190 25
            Q220 40 215 90
            L-195 90 Z"
            fill="#e9eef2"/>
          <path d="M-195 90 H215"
            stroke="${accent}"
            stroke-width="25"/>
          <path d="
            M-65 -45 L30 -20
            M-80 -10 L50 15"
            stroke="#526272"
            stroke-width="12"/>
        </g>
      `;

    case "Swimming":
      return `
        <path d="M-220 0 Q0 -100 220 0"
          fill="none"
          stroke="#e2f5ff"
          stroke-width="18"/>
        <rect x="-205" y="-65"
          width="180" height="125" rx="58"
          fill="#7de2fc"
          stroke="#ffffff"
          stroke-width="12"/>
        <rect x="25" y="-65"
          width="180" height="125" rx="58"
          fill="#7de2fc"
          stroke="#ffffff"
          stroke-width="12"/>
        <path d="
          M-230 125 Q-115 65 0 125
          T230 125"
          fill="none"
          stroke="${accent}"
          stroke-width="16"/>
      `;

    case "Hockey":
      return `
        <g transform="rotate(25)">
          <path d="
            M0 -220 V135
            Q0 175 100 175 H160"
            fill="none"
            stroke="#e9d5ad"
            stroke-width="32"
            stroke-linecap="round"/>
        </g>
        <ellipse cx="140" cy="150"
          rx="85" ry="38"
          fill="#121820"
          stroke="#77899b"
          stroke-width="5"/>
      `;

    case "Table Tennis":
      return `
        <g transform="rotate(-25)">
          <rect x="-25" y="85"
            width="50" height="145" rx="15"
            fill="#e6bf83"/>
          <ellipse cy="-35"
            rx="135" ry="155"
            fill="#d7474f"
            stroke="#ffffff"
            stroke-width="7"/>
        </g>
        <circle cx="150" cy="110"
          r="48" fill="#f7fafc"/>
      `;

    case "Golf":
      return `
        <g transform="rotate(25)">
          <path d="M0 -230 V120"
            stroke="#e5e7eb"
            stroke-width="18"/>
          <ellipse cx="55" cy="135"
            rx="95" ry="45"
            fill="#cbd5e1"/>
        </g>
        <circle cx="130" cy="175"
          r="50" fill="#f8fafc"/>
        <path d="M110 160 H150"
          stroke="#d1d5db"
          stroke-width="5"
          stroke-dasharray="3 8"/>
      `;

    case "Motorsport":
      return `
        <circle r="190"
          fill="#151a20"
          stroke="#66717c"
          stroke-width="18"/>
        <circle r="112"
          fill="#aab4bf"/>
        <circle r="70"
          fill="#242a32"/>
        <g stroke="#242a32"
          stroke-width="22">
          <path d="
            M0 -110 V110
            M-110 0 H110
            M-78 -78 L78 78
            M78 -78 L-78 78"/>
        </g>
        <circle r="26"
          fill="${accent}"/>
      `;
  }
}

export function buildInternalPollSvg(
  content: GeneratedPollContent
): string {
  const palette = PALETTES[content.sport];

  if (!palette) {
    throw new Error(
      "UNSUPPORTED_POLL_IMAGE_SPORT"
    );
  }

  const [background, secondary, accent] =
    palette;

  const seed = createHash("sha256")
    .update(
      content.sport + ":" + content.question
    )
    .digest();

  const angle = (seed[0] % 25) - 12;
  const offset = (seed[1] % 81) - 40;

  return `
    <svg xmlns="http://www.w3.org/2000/svg"
      width="1200" height="900"
      viewBox="0 0 1200 900">
      <defs>
        <linearGradient id="background"
          x1="0" y1="0" x2="1" y2="1">
          <stop offset="0"
            stop-color="${background}"/>
          <stop offset="1"
            stop-color="${secondary}"/>
        </linearGradient>
        <radialGradient id="glow">
          <stop offset="0"
            stop-color="${accent}"
            stop-opacity=".45"/>
          <stop offset="1"
            stop-color="${accent}"
            stop-opacity="0"/>
        </radialGradient>
      </defs>

      <rect width="1200" height="900"
        fill="url(#background)"/>

      <ellipse cx="600" cy="420"
        rx="560" ry="420"
        fill="url(#glow)"/>

      <g fill="none"
        stroke="${accent}"
        stroke-opacity=".15"
        stroke-width="3">
        <circle cx="600" cy="450" r="330"/>
        <circle cx="600" cy="450" r="390"/>
        <circle cx="600" cy="450" r="450"/>
      </g>

      <g fill="${accent}"
        opacity=".10">
        <path d="
          M0 0 H360 L0 360 Z"/>
        <path d="
          M1200 900 H840 L1200 540 Z"/>
      </g>

      <ellipse cx="600" cy="735"
        rx="290" ry="42"
        fill="#000000" opacity=".22"/>

      <g transform="
        translate(${600 + offset} 435)
        rotate(${angle})
        scale(1.25)">
        ${equipment(content.sport, accent)}
      </g>

      <rect x="25" y="25"
        width="1150" height="850"
        rx="30" fill="none"
        stroke="#ffffff"
        stroke-opacity=".16"
        stroke-width="3"/>
    </svg>
  `;
}

export async function generateInternalPollImage(
  content: GeneratedPollContent
): Promise<RawPollImage> {
  const svg =
    buildInternalPollSvg(content);

  const bytes = await sharp(
    Buffer.from(svg),
    {
      failOn: "warning",
      limitInputPixels: 16_777_216,
    }
  )
    .resize(
      POLL_IMAGE_CONFIG.width,
      POLL_IMAGE_CONFIG.height
    )
    .webp({
      quality: 85,
      effort: 4,
    })
    .toBuffer();

  if (
    bytes.length === 0 ||
    bytes.length >
      POLL_IMAGE_CONFIG.maxBytes
  ) {
    throw new Error(
      "INTERNAL_POLL_IMAGE_SIZE_INVALID"
    );
  }

  return {
    bytes,
    mimeType: "image/webp",
    source: "INTERNAL_GRAPHIC",
    model: "sportyfanz-poll-graphics-v1",
  };
}
