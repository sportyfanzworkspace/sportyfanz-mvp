import "server-only";

import {
  canonicalTriviaPhotoSource,
  canonicalTriviaPhotoImage,
} from "./photo-identity-service";

import sharp from "sharp";

import {
  getHybridImageConfig,
} from "./hybrid-image-config";

import type {
  SelectedImageSubject,
} from "./image-subject-service";

const COMMONS_API =
  "https://commons.wikimedia.org/w/api.php";

const USER_AGENT =
  "SportyFanz/1.0 (https://sportyfanz.com)";

const ALLOWED_LICENSES: Record<string, string> = {
  "CC0": "https://creativecommons.org/publicdomain/zero/1.0/",
  "CC BY 4.0": "https://creativecommons.org/licenses/by/4.0/",
  "CC BY 3.0": "https://creativecommons.org/licenses/by/3.0/",
};

const ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
];

export type LicensedSportsImage = {
  sourceType: "REAL_IMAGE";
  provider: "WIKIMEDIA_COMMONS";
  subjectName: string;
  subjectType: string;
  imageUrl: string;
  sourceUrl: string;
  title: string;
  author: string;
  license: string;
  licenseUrl: string;
  attribution: string;
  mimeType: string;
};

type MetadataValue = {
  value?: string;
};

type CommonsImageInfo = {
  url?: string;
  thumburl?: string;
  descriptionurl?: string;
  mime?: string;
  width?: number;
  height?: number;
  extmetadata?: Record<string, MetadataValue>;
};

type CommonsPage = {
  title?: string;
  imageinfo?: CommonsImageInfo[];
};

function plainText(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }

  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1000);
}

function safeWikimediaUrl(
  value: unknown,
  hostname: string
): string | null {
  if (typeof value !== "string") {
    return null;
  }

  try {
    const url = new URL(value);

    if (
      url.protocol !== "https:" ||
      url.hostname !== hostname ||
      url.username ||
      url.password ||
      url.port
    ) {
      return null;
    }

    return url.href;
  } catch {
    return null;
  }
}

function normalizeLicenseUrl(
  value: string
): string {
  return value
    .replace(/^http:/, "https:")
    .replace(/\/+$/, "");
}

async function readLimitedResponse(
  response: Response,
  maxBytes: number
): Promise<Buffer> {
  if (!response.ok || !response.body) {
    throw new Error("WIKIMEDIA_RESPONSE_FAILED");
  }

  const declaredLength = Number(
    response.headers.get("content-length") ?? 0
  );

  if (declaredLength > maxBytes) {
    throw new Error("WIKIMEDIA_RESPONSE_TOO_LARGE");
  }

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];

  let size = 0;

  try {
    while (true) {
      const result = await reader.read();

      if (result.done) {
        break;
      }

      size += result.value.byteLength;

      if (size > maxBytes) {
        throw new Error(
          "WIKIMEDIA_RESPONSE_TOO_LARGE"
        );
      }

      chunks.push(Buffer.from(result.value));
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }

  return Buffer.concat(chunks);
}

function normalizeSubjectText(
  value: string
): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function containsSubject(
  value: string,
  subject: string
): boolean {
  const normalized = normalizeSubjectText(subject);

  return normalized.length >= 4 &&
    (" " + normalizeSubjectText(value) + " ")
      .includes(" " + normalized + " ");
}

function parseLicensedImage(
  page: CommonsPage,
  subject: SelectedImageSubject
): LicensedSportsImage | null {
  if (
    !page ||
    typeof page !== "object" ||
    typeof page.title !== "string" ||
    !Array.isArray(page.imageinfo)
  ) {
    return null;
  }

  const info = page.imageinfo[0];

  if (
    !info ||
    typeof info !== "object" ||
    Array.isArray(info)
  ) {
    return null;
  }

  const metadata = info.extmetadata ?? {};

  const description = plainText(
    metadata.ImageDescription?.value
  );

  // Require the named subject in both the
  // file title and descriptive metadata.
  // Search ranking alone is insufficient.
  if (
    !containsSubject(page.title ?? "", subject.name) ||
    !containsSubject(description, subject.name)
  ) {
    return null;
  }

  // Reject custom attribution requirements
  // that our standard credit cannot preserve.
  const customAttribution = plainText(
    metadata.Attribution?.value
  );

  const credit = plainText(
    metadata.Credit?.value
  );

  if (
    customAttribution ||
    (credit && !/^(own work|self-photographed)$/i.test(credit))
  ) {
    return null;
  }

  const license = plainText(
    metadata.LicenseShortName?.value
  );

  if (
    !Object.prototype.hasOwnProperty.call(
      ALLOWED_LICENSES,
      license
    )
  ) {
    return null;
  }

  const expectedLicenseUrl =
    ALLOWED_LICENSES[license];

  const suppliedLicenseUrl = plainText(
    metadata.LicenseUrl?.value
  );

  if (
    normalizeLicenseUrl(suppliedLicenseUrl) !==
    normalizeLicenseUrl(expectedLicenseUrl)
  ) {
    return null;
  }

  // Reject additional restrictions rather
  // than assume the licence resolves them.
  if (
    plainText(metadata.Restrictions?.value)
  ) {
    return null;
  }

  const author = plainText(
    metadata.Artist?.value
  );

  const title = plainText(
    page.title
  ).replace(/^File:/i, "");

  const imageUrl = safeWikimediaUrl(
    info.thumburl ?? info.url,
    "upload.wikimedia.org"
  );

  const sourceUrl = safeWikimediaUrl(
    info.descriptionurl,
    "commons.wikimedia.org"
  );

  if (
    !author ||
    !title ||
    !imageUrl ||
    !sourceUrl ||
    !new URL(sourceUrl).pathname.startsWith("/wiki/File:") ||
    !info.mime ||
    !ALLOWED_MIME_TYPES.includes(info.mime) ||
    typeof info.width !== "number" ||
    typeof info.height !== "number" ||
    !Number.isSafeInteger(info.width) ||
    !Number.isSafeInteger(info.height) ||
    info.width < 320 ||
    info.height < 180
  ) {
    return null;
  }

  return {
    sourceType: "REAL_IMAGE",
    provider: "WIKIMEDIA_COMMONS",

    subjectName: subject.name,
    subjectType: subject.type,

    imageUrl,
    sourceUrl,
    title,
    author,
    license,
    licenseUrl: expectedLicenseUrl,

    attribution:
      `${title} — ${author} — ${license}. ` +
      "Source: Wikimedia Commons.",

    mimeType: info.mime,
  };
}

export async function searchLicensedSportsImages(
  subject: SelectedImageSubject
): Promise<LicensedSportsImage[]> {
  const config = getHybridImageConfig();

  if (
    config.mode !== "HYBRID" ||
    !config.realImagesEnabled ||
    process.env.AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED
      !== "true" ||
    ![
      "PLAYER",
      "COACH",
      "MANAGER",
      "TEAM",
      "STADIUM",
      "COMPETITION",
    ].includes(subject.type)
  ) {
    return [];
  }

  const name = subject.name
    .replace(/[^\p{L}\p{N}\s.'-]/gu, " ")
    .trim()
    .slice(0, 160);

  if (name.length < 4) {
    return [];
  }

  const params = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",

    generator: "search",
    gsrnamespace: "6",
    gsrsearch: `"${name}" filetype:bitmap`,
    gsrlimit: "10",

    prop: "imageinfo",
    iiprop:
      "url|mime|size|extmetadata",

    iiurlwidth: "1200",

    iiextmetadatafilter:
      "Artist|LicenseShortName|LicenseUrl|Restrictions|ImageDescription|Attribution|Credit",
  });

  const response = await fetch(
    `${COMMONS_API}?${params}`,
    {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
      },

      cache: "no-store",
      redirect: "error",

      signal: AbortSignal.timeout(
        config.retrievalTimeoutMs
      ),
    }
  );

  const bytes = await readLimitedResponse(
    response,
    2 * 1024 * 1024
  );

  const data = JSON.parse(
    bytes.toString("utf8")
  ) as {
    error?: unknown;
    query?: {
      pages?: CommonsPage[];
    };
  };

  if (data.error) {
    throw new Error("WIKIMEDIA_API_ERROR");
  }

  const pages = data.query?.pages ?? [];

  if (!Array.isArray(pages)) {
    return [];
  }

  const candidates: LicensedSportsImage[] = [];
  const seenSources = new Set<string>();
  const seenImages = new Set<string>();

  for (const page of pages) {
    const image = parseLicensedImage(
      page,
      subject
    );

    if (!image) {
      continue;
    }

    const sourceKey =
      canonicalTriviaPhotoSource(image.sourceUrl);

    const imageKey =
      canonicalTriviaPhotoImage(image.imageUrl);

    if (
      !sourceKey ||
      !imageKey ||
      seenSources.has(sourceKey) ||
      seenImages.has(imageKey)
    ) {
      continue;
    }

    seenSources.add(sourceKey);
    seenImages.add(imageKey);
    candidates.push(image);

    if (
      candidates.length >= config.maxCandidates
    ) {
      break;
    }
  }

  return candidates;
}

export async function downloadLicensedSportsImage(
  image: LicensedSportsImage
): Promise<{
  bytes: Buffer;
  mimeType: string;
  model: string;
  totalTokens: null;
}> {
  const config = getHybridImageConfig();

  if (
    config.mode !== "HYBRID" ||
    !config.realImagesEnabled ||
    process.env.AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED
      !== "true"
  ) {
    throw new Error("REAL_TRIVIA_IMAGES_DISABLED");
  }

  const url = safeWikimediaUrl(
    image.imageUrl,
    "upload.wikimedia.org"
  );

  if (!url) {
    throw new Error("INVALID_WIKIMEDIA_IMAGE_URL");
  }

  const response = await fetch(url, {
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "image/jpeg,image/png,image/webp",
    },

    redirect: "error",
    cache: "no-store",

    signal: AbortSignal.timeout(
      config.retrievalTimeoutMs
    ),
  });

  const mimeType = (
    response.headers.get("content-type") ?? ""
  ).split(";")[0].trim().toLowerCase();

  if (
    !ALLOWED_MIME_TYPES.includes(mimeType) ||
    mimeType !== image.mimeType
  ) {
    throw new Error("INVALID_WIKIMEDIA_IMAGE_TYPE");
  }

  const bytes = await readLimitedResponse(
    response,
    config.maxDownloadBytes
  );

  const metadata = await sharp(bytes, {
    failOn: "warning",
    limitInputPixels: 16_777_216,
    animated: false,
  }).metadata();

  const expectedFormat =
    mimeType === "image/jpeg"
      ? "jpeg"
      : mimeType.split("/")[1];

  if (
    metadata.format !== expectedFormat ||
    !metadata.width ||
    !metadata.height ||
    metadata.width < 320 ||
    metadata.height < 180 ||
    metadata.width > 4096 ||
    metadata.height > 4096 ||
    metadata.width * metadata.height > 16_777_216 ||
    (metadata.pages ?? 1) > 1
  ) {
    throw new Error(
      "INVALID_WIKIMEDIA_IMAGE_METADATA"
    );
  }

  // Metadata alone does not establish that
  // the complete photograph can be decoded.
  await sharp(bytes, {
    failOn: "warning",
    limitInputPixels: 16_777_216,
    animated: false,
  })
    .raw()
    .toBuffer();

  return {
    bytes,
    mimeType,
    model: "wikimedia-commons",
    totalTokens: null,
  };
}
