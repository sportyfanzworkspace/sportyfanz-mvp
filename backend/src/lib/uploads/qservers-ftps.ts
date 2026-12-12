import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { Client } from "basic-ftp";
import sharp from "sharp";

export type ImageCategory =
  | "predictions"
  | "polls"
  | "trivia"
  | "clubs"
  | "players"
  | "competitions";

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_DIMENSION = 4096;
const MAX_PIXELS = 16_777_216;

const IMAGE_TYPES = {
  jpeg: {
    extension: "jpg",
    contentType: "image/jpeg",
  },
  png: {
    extension: "png",
    contentType: "image/png",
  },
  webp: {
    extension: "webp",
    contentType: "image/webp",
  },
} as const;

export async function uploadImageToQServers(
  file: File,
  category: ImageCategory
): Promise<string> {
  if (!["predictions", "polls", "trivia", "clubs", "players", "competitions"].includes(category)) {
    throw new Error("Invalid image category.");
  }

  if (file.size === 0 || file.size > MAX_IMAGE_BYTES) {
    throw new Error("Image must not exceed 2 MB.");
  }

  const input = Buffer.from(await file.arrayBuffer());

  const processor = sharp(input, {
    failOn: "warning",
    limitInputPixels: MAX_PIXELS,
    animated: false,
  });

  const metadata = await processor.metadata();

  if (
    !metadata.format ||
    !(metadata.format in IMAGE_TYPES)
  ) {
    throw new Error("Unsupported image format.");
  }

  const format = metadata.format as keyof typeof IMAGE_TYPES;
  const imageType = IMAGE_TYPES[format];

  if (file.type !== imageType.contentType) {
    throw new Error("Image MIME type mismatch.");
  }

  if (
    !metadata.width ||
    !metadata.height ||
    metadata.width > MAX_DIMENSION ||
    metadata.height > MAX_DIMENSION
  ) {
    throw new Error("Invalid image dimensions.");
  }

  // Re-encode to validate image data and remove metadata.
  // The output is not written to disk.
  let output: Buffer;

  if (format === "jpeg") {
    output = await processor
      .jpeg({ quality: 85, mozjpeg: true })
      .toBuffer();
  } else if (format === "png") {
    output = await processor
      .png({ compressionLevel: 9 })
      .toBuffer();
  } else {
    output = await processor
      .webp({ quality: 85 })
      .toBuffer();
  }

  if (
    output.length === 0 ||
    output.length > MAX_IMAGE_BYTES
  ) {
    throw new Error(
      "Processed image exceeds the 2 MB limit."
    );
  }

  return uploadValidatedImage(
    output,
    category,
    imageType.extension
  );
}

/**
 * Store an already processed and visually verified
 * automated Trivia image without recompression.
 *
 * The caller remains responsible for visual approval,
 * provenance, worker ownership and publication policy.
 */
export async function uploadVerifiedTriviaImageToQServers(
  file: File
): Promise<string> {
  const maximumBytes = 1024 * 1024;

  if (
    file.type !== "image/webp" ||
    !Number.isSafeInteger(file.size) ||
    file.size < 1 ||
    file.size > maximumBytes
  ) {
    throw new Error(
      "INVALID_VERIFIED_TRIVIA_IMAGE_FILE"
    );
  }

  const input = Buffer.from(
    await file.arrayBuffer()
  );

  if (
    input.length !== file.size ||
    input.length < 1 ||
    input.length > maximumBytes
  ) {
    throw new Error(
      "INVALID_VERIFIED_TRIVIA_IMAGE_SIZE"
    );
  }

  const processor = sharp(input, {
    failOn: "warning",
    limitInputPixels: 1200 * 675,
    animated: false,
  });

  const metadata = await processor.metadata();

  if (
    metadata.format !== "webp" ||
    !metadata.width ||
    !metadata.height ||
    metadata.width < 320 ||
    metadata.width > 1200 ||
    metadata.height < 180 ||
    metadata.height > 675 ||
    (metadata.pages ?? 1) !== 1 ||
    metadata.hasAlpha ||
    metadata.exif ||
    metadata.icc ||
    metadata.iptc ||
    metadata.xmp
  ) {
    throw new Error(
      "INVALID_VERIFIED_TRIVIA_IMAGE_METADATA"
    );
  }

  // Decode the complete image to detect corrupt data.
  // Do not use the decoded bytes for storage.
  const decoded = await processor
    .raw()
    .toBuffer({
      resolveWithObject: true,
    });

  if (
    decoded.info.width !== metadata.width ||
    decoded.info.height !== metadata.height ||
    decoded.info.channels !== 3 ||
    decoded.data.length !==
      metadata.width * metadata.height * 3
  ) {
    throw new Error(
      "INVALID_VERIFIED_TRIVIA_IMAGE_DECODE"
    );
  }

  // Upload exactly the original verified WebP bytes.
  return uploadValidatedImage(
    input,
    "trivia",
    "webp"
  );
}

async function uploadValidatedImage(
  output: Buffer,
  category: ImageCategory,
  extension: "jpg" | "png" | "webp"
): Promise<string> {
  const host = process.env.QSERVERS_FTPS_HOST;
  const username = process.env.QSERVERS_FTPS_USERNAME;
  const password = process.env.QSERVERS_FTPS_PASSWORD;

  if (!host || !username || !password) {
    throw new Error(
      "QServers image storage is not configured."
    );
  }

  const filename =
    `${randomUUID()}.${extension}`;

  const temporaryFilename =
    `.${filename}.uploading`;

  const client = new Client(20000);

  let temporaryUploadStarted = false;

  // Bound the complete FTPS operation,
  // not only individual socket operations.
  const transferDeadline = setTimeout(
    () => client.close(),
    45000
  );

  transferDeadline.unref();

  try {
    await client.access({
      host,
      port: 21,
      user: username,
      password,
      secure: true,
      secureOptions: {
        rejectUnauthorized: true,
      },
    });

    await client.ensureDir(category);

    temporaryUploadStarted = true;

    await client.uploadFrom(
      Readable.from(output),
      temporaryFilename
    );

    // Expose the final filename only after
    // the complete transfer has succeeded.
    await client.rename(
      temporaryFilename,
      filename
    );

    temporaryUploadStarted = false;

  } catch (error) {
    if (
      temporaryUploadStarted &&
      !client.closed
    ) {
      await client.remove(
        temporaryFilename,
        true
      ).catch(() => {});
    }

    throw error;

  } finally {
    clearTimeout(transferDeadline);
    client.close();
  }

  return (
    "https://www.sportyfanz.com/uploads/sportyfanz/" +
    `${category}/${filename}`
  );
}
