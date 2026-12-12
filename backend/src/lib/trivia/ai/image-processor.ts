import "server-only";

import sharp from "sharp";

import {
  uploadImageToQServers,
} from "@/lib/uploads/qservers-ftps";

import type {
  GeneratedTriviaImage,
} from "./image-generator";

// Leave sufficient headroom for the existing
// QServers upload function to re-encode images.
const TARGET_IMAGE_BYTES = 1024 * 1024;

const MAX_RAW_BYTES =
  10 * 1024 * 1024;

const MAX_PIXELS = 16_777_216;
const MAX_DIMENSION = 4096;

const MIME_FORMATS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/webp": "webp",
};

const COMPRESSION_PROFILES = [
  { width: 1200, height: 675, quality: 85 },
  { width: 1200, height: 675, quality: 75 },
  { width: 960, height: 540, quality: 75 },
  { width: 960, height: 540, quality: 65 },
  { width: 640, height: 360, quality: 60 },
] as const;

export type ProcessedTriviaImage = {
  bytes: Buffer;
  mimeType: "image/webp";
  width: number;
  height: number;
  sizeBytes: number;
};

export async function processTriviaImage(
  image: GeneratedTriviaImage
): Promise<ProcessedTriviaImage> {
  if (
    !Buffer.isBuffer(image.bytes) ||
    !image.bytes.length ||
    image.bytes.length > MAX_RAW_BYTES ||
    !Object.prototype.hasOwnProperty.call(
      MIME_FORMATS,
      image.mimeType
    )
  ) {
    throw new Error(
      "INVALID_RAW_TRIVIA_IMAGE"
    );
  }

  const metadata = await sharp(
    image.bytes,
    {
      failOn: "warning",
      limitInputPixels: MAX_PIXELS,
      animated: false,
    }
  ).metadata();

  if (
    metadata.format !==
      MIME_FORMATS[image.mimeType] ||
    !metadata.width ||
    !metadata.height ||
    metadata.width > MAX_DIMENSION ||
    metadata.height > MAX_DIMENSION ||
    metadata.width * metadata.height >
      MAX_PIXELS ||
    (metadata.pages ?? 1) > 1
  ) {
    throw new Error(
      "INVALID_TRIVIA_IMAGE_METADATA"
    );
  }

  for (const profile of COMPRESSION_PROFILES) {
    const output = await sharp(
      image.bytes,
      {
        failOn: "warning",
        limitInputPixels: MAX_PIXELS,
        animated: false,
      }
    )
      .rotate()
      .resize({
        width: profile.width,
        height: profile.height,
        fit: "cover",
        position: "centre",
        withoutEnlargement: true,
      })
      .flatten({
        background: "#062f49",
      })
      .webp({
        quality: profile.quality,
        effort: 4,
      })
      .toBuffer({
        resolveWithObject: true,
      });

    if (
      output.data.length > 0 &&
      output.data.length <= TARGET_IMAGE_BYTES
    ) {
      return {
        bytes: output.data,
        mimeType: "image/webp",
        width: output.info.width,
        height: output.info.height,
        sizeBytes: output.data.length,
      };
    }
  }

  throw new Error(
    "TRIVIA_IMAGE_COMPRESSION_FAILED"
  );
}

export async function storeTriviaImage(
  image: GeneratedTriviaImage
): Promise<{
  imageUrl: string;
  sizeBytes: number;
  width: number;
  height: number;
  model: string;
}> {
  const processed =
    await processTriviaImage(image);

  const file = new File(
    [new Uint8Array(processed.bytes)],
    "ai-trivia.webp",
    {
      type: processed.mimeType,
    }
  );

  const imageUrl =
    await uploadImageToQServers(
      file,
      "trivia"
    );

  return {
    imageUrl,
    sizeBytes: processed.sizeBytes,
    width: processed.width,
    height: processed.height,
    model: image.model,
  };
}
