import "server-only";

import {
  canonicalTriviaPhotoSource,
  canonicalTriviaPhotoImage,
} from "./photo-identity-service";

import sharp from "sharp";

import {
  createHash,
} from "node:crypto";

import {
  getHybridImageConfig,
} from "./hybrid-image-config";

const TRIVIA_IMAGE_CONFIG = {
  width: 1200,
  height: 675,
  targetBytes: 1024 * 1024,
  maxBytes: 1024 * 1024,
} as const;

import {
  triviaImageSubjectKey,
  type TriviaImageSelection,
  type TriviaNamedImageSubject,
} from "./image-selection-service";

import type {
  LicensedSportsImage,
} from "./wikimedia-image-service";

import type {
  ProcessedTriviaImage,
} from "./image-processor";

const MAX_RAW_BYTES =
  8 * 1024 * 1024;

const MAX_PIXELS = 16_777_216;

const MAX_DIMENSION = 4096;

const BACKGROUND = "#062f49";

const MIME_FORMATS: Record<string, string> = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
};

export type TriviaCompositionPhoto = {
  subject: TriviaNamedImageSubject;
  provenance: LicensedSportsImage;
  bytes: Buffer;
  mimeType: string;
};

export type TriviaPhotoPanel = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export type ComposedTriviaPhoto = {
  processed: ProcessedTriviaImage;
  provenance: LicensedSportsImage[];
  source: "REAL_IMAGE";
  model: "wikimedia-commons";
  mode: "SINGLE" | "COMPARISON";
};

export function getTriviaPhotoPanels(
  count: number
): TriviaPhotoPanel[] {
  const width = TRIVIA_IMAGE_CONFIG.width;
  const height = TRIVIA_IMAGE_CONFIG.height;

  if (
    !Number.isInteger(count) ||
    count < 1 ||
    count > 4
  ) {
    throw new Error(
      "INVALID_TRIVIA_PHOTO_COUNT"
    );
  }

  if (count === 1) {
    return [{
      left: 0,
      top: 0,
      width,
      height,
    }];
  }

  if (count === 4) {
    const panelWidth = width / 2;
    const panelHeight = Math.floor(height / 2);

    return Array.from(
      { length: 4 },
      (_, index) => ({
        left: (index % 2) * panelWidth,
        top: index < 2 ? 0 : panelHeight,
        width: panelWidth,
        height: index < 2
          ? panelHeight
          : height - panelHeight,
      })
    );
  }

  const panelWidth = width / count;

  return Array.from(
    { length: count },
    (_, index) => ({
      left: index * panelWidth,
      top: 0,
      width: panelWidth,
      height,
    })
  );
}

function validatePhotoSelection(
  selection: TriviaImageSelection,
  photos: TriviaCompositionPhoto[]
): void {
  if (
    selection.mode === "GENERAL_SPORT" ||
    photos.length !== selection.subjects.length ||
    photos.length < 1 ||
    photos.length > 4 ||
    (
      selection.mode === "SINGLE" &&
      photos.length !== 1
    ) ||
    (
      selection.mode === "COMPARISON" &&
      photos.length < 2
    )
  ) {
    throw new Error(
      "INCOMPLETE_TRIVIA_PHOTO_SELECTION"
    );
  }

  const subjects = new Set<string>();
  const sourceUrls = new Set<string>();
  const imageUrls = new Set<string>();
  const imageHashes = new Set<string>();

  for (
    let index = 0;
    index < photos.length;
    index++
  ) {
    const photo = photos[index];
    const expected = selection.subjects[index];

    const key = triviaImageSubjectKey(
      photo.subject
    );

    if (
      key !== triviaImageSubjectKey(expected) ||
      photo.provenance.subjectName !==
        expected.name ||
      photo.provenance.subjectType !==
        expected.type ||
      photo.provenance.sourceType !==
        "REAL_IMAGE" ||
      photo.provenance.provider !==
        "WIKIMEDIA_COMMONS"
    ) {
      throw new Error(
        "TRIVIA_PHOTO_SUBJECT_MISMATCH"
      );
    }

    if (
      !Buffer.isBuffer(photo.bytes) ||
      photo.bytes.length === 0 ||
      photo.bytes.length > MAX_RAW_BYTES ||
      !Object.prototype.hasOwnProperty.call(
        MIME_FORMATS,
        photo.mimeType
      ) ||
      photo.mimeType !==
        photo.provenance.mimeType
    ) {
      throw new Error(
        "INVALID_TRIVIA_COMPOSITION_PHOTO"
      );
    }

    const sourceKey =
      canonicalTriviaPhotoSource(
        photo.provenance.sourceUrl
      );

    const imageKey =
      canonicalTriviaPhotoImage(
        photo.provenance.imageUrl
      );

    if (!sourceKey || !imageKey) {
      throw new Error(
        "INVALID_TRIVIA_PHOTO_IDENTITY"
      );
    }

    const hash = createHash("sha256")
      .update(photo.bytes)
      .digest("hex");

    if (
      subjects.has(key) ||
      sourceUrls.has(sourceKey) ||
      imageUrls.has(imageKey) ||
      imageHashes.has(hash)
    ) {
      throw new Error(
        "DUPLICATE_TRIVIA_COMPOSITION_PHOTO"
      );
    }

    subjects.add(key);
    sourceUrls.add(sourceKey);
    imageUrls.add(imageKey);
    imageHashes.add(hash);
  }
}

async function preparePhotoPanel(
  photo: TriviaCompositionPhoto,
  panel: TriviaPhotoPanel
): Promise<Buffer> {
  const options = {
    failOn: "warning" as const,
    limitInputPixels: MAX_PIXELS,
    animated: false,
  };

  const metadata = await sharp(
    photo.bytes,
    options
  ).metadata();

  if (
    metadata.format !==
      MIME_FORMATS[photo.mimeType] ||
    !metadata.width ||
    !metadata.height ||
    metadata.width < 320 ||
    metadata.height < 180 ||
    metadata.width > MAX_DIMENSION ||
    metadata.height > MAX_DIMENSION ||
    metadata.width * metadata.height >
      MAX_PIXELS ||
    (metadata.pages ?? 1) > 1
  ) {
    throw new Error(
      "INVALID_TRIVIA_PHOTO_METADATA"
    );
  }

  return sharp(photo.bytes, options)
    .rotate()
    .resize({
      width: panel.width,
      height: panel.height,

      // Preserve the original photograph.
      // Do not stretch or aggressively crop
      // a competitor to fill a narrow panel.
      fit: "contain",
      position: "centre",
      background: BACKGROUND,
    })
    .flatten({
      background: BACKGROUND,
    })
    .png()
    .toBuffer();
}

export async function composeTriviaPhotographs(
  selection: TriviaImageSelection,
  photos: TriviaCompositionPhoto[]
): Promise<ComposedTriviaPhoto> {
  const config = getHybridImageConfig();

  if (
    config.mode !== "HYBRID" ||
    !config.realImagesEnabled
  ) {
    throw new Error(
      "REAL_TRIVIA_IMAGES_DISABLED"
    );
  }

  validatePhotoSelection(
    selection,
    photos
  );

  if (selection.mode === "GENERAL_SPORT") {
    throw new Error(
      "INVALID_TRIVIA_COMPOSITION_MODE"
    );
  }

  const panels = getTriviaPhotoPanels(
    photos.length
  );

  const layers: {
    input: Buffer;
    left: number;
    top: number;
  }[] = [];

  // Sequential processing limits peak memory.
  for (
    let index = 0;
    index < photos.length;
    index++
  ) {
    const panel = panels[index];

    const input = await preparePhotoPanel(
      photos[index],
      panel
    );

    layers.push({
      input,
      left: panel.left,
      top: panel.top,
    });
  }

  const composed = await sharp({
    create: {
      width: TRIVIA_IMAGE_CONFIG.width,
      height: TRIVIA_IMAGE_CONFIG.height,
      channels: 3,
      background: BACKGROUND,
    },
  })
    .composite(layers)
    .png()
    .toBuffer();

  for (
    const quality of [85, 75, 65, 55, 45]
  ) {
    const output = await sharp(composed)
      .webp({
        quality,
        effort: 4,
      })
      .toBuffer({
        resolveWithObject: true,
      });

    if (
      output.info.width ===
        TRIVIA_IMAGE_CONFIG.width &&
      output.info.height ===
        TRIVIA_IMAGE_CONFIG.height &&
      output.data.length > 0 &&
      output.data.length <=
        TRIVIA_IMAGE_CONFIG.targetBytes &&
      output.data.length <=
        TRIVIA_IMAGE_CONFIG.maxBytes
    ) {
      return {
        processed: {
          bytes: output.data,
          mimeType: "image/webp",
          width: output.info.width,
          height: output.info.height,
          sizeBytes: output.data.length,
        },

        provenance: photos.map(
          photo => ({ ...photo.provenance })
        ),

        source: "REAL_IMAGE",
        model: "wikimedia-commons",
        mode: selection.mode,
      };
    }
  }

  throw new Error(
    "TRIVIA_PHOTO_COMPRESSION_FAILED"
  );
}
