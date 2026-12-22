import "server-only";

import sharp from "sharp";

import {
  POLL_IMAGE_CONFIG,
} from "./config";

import type {
  RawPollImage,
} from "./internal-image-generator";

const MAX_RAW_BYTES =
  10 * 1024 * 1024;

const MAX_PIXELS = 16_777_216;
const MAX_DIMENSION = 4096;

const MIME_FORMATS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/webp": "webp",
};

export type ProcessedPollImage = {
  bytes: Buffer;
  mimeType: "image/webp";
  width: number;
  height: number;
  sizeBytes: number;
};

export async function processPollImage(
  image: RawPollImage
): Promise<ProcessedPollImage> {
  if (
    !Buffer.isBuffer(image.bytes) ||
    image.bytes.length === 0 ||
    image.bytes.length > MAX_RAW_BYTES ||
    !Object.prototype.hasOwnProperty.call(
      MIME_FORMATS,
      image.mimeType
    )
  ) {
    throw new Error(
      "INVALID_RAW_POLL_IMAGE"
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
      "INVALID_POLL_IMAGE_METADATA"
    );
  }

  for (
    const quality of [85, 75, 65, 55, 45]
  ) {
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
        width: POLL_IMAGE_CONFIG.width,
        height: POLL_IMAGE_CONFIG.height,
        fit: "cover",
        position: "centre",
      })
      .flatten({
        background: "#102a43",
      })
      .webp({
        quality,
        effort: 4,
      })
      .toBuffer({
        resolveWithObject: true,
      });

    if (
      output.info.width ===
        POLL_IMAGE_CONFIG.width &&
      output.info.height ===
        POLL_IMAGE_CONFIG.height &&
      output.data.length > 0 &&
      output.data.length <=
        POLL_IMAGE_CONFIG.targetBytes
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
    "POLL_IMAGE_COMPRESSION_FAILED"
  );
}
