import "server-only";

import {
  createHash,
  randomUUID,
} from "node:crypto";

import { Readable } from "node:stream";
import { Client } from "basic-ftp";
import sharp from "sharp";

import {
  POLL_IMAGE_CONFIG,
  isPollAutomationEnabled,
} from "./config";

export function createPollImageIdentity(
  jobKey: string,
  fingerprint: string,
  source: string,
  model: string,
  bytes: Buffer
): string {
  const imageHash =
    createHash("sha256")
      .update(bytes)
      .digest("hex");

  const hash =
    createHash("sha256")
      .update(JSON.stringify([
        "sportyfanz-poll-image-v1",
        jobKey,
        fingerprint,
        source,
        model,
        imageHash,
      ]))
      .digest("hex");

  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    "5" + hash.slice(13, 16),
    "8" + hash.slice(17, 20),
    hash.slice(20, 32),
  ].join("-");
}

export function pollImagePublicUrl(
  identity: string
): string {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      .test(identity)
  ) {
    throw new Error(
      "INVALID_POLL_IMAGE_IDENTITY"
    );
  }

  return (
    "https://www.sportyfanz.com/" +
    "uploads/sportyfanz/polls/" +
    `${identity}.webp`
  );
}

export async function uploadRecoverablePollImage(
  identity: string,
  bytes: Buffer
): Promise<string> {
  if (!isPollAutomationEnabled()) {
    throw new Error("AUTOMATION_DISABLED");
  }

  const url = pollImagePublicUrl(identity);

  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length === 0 ||
    bytes.length > POLL_IMAGE_CONFIG.maxBytes
  ) {
    throw new Error(
      "INVALID_POLL_UPLOAD_BYTES"
    );
  }

  const metadata = await sharp(bytes, {
    failOn: "warning",
    limitInputPixels: 16_777_216,
    animated: false,
  }).metadata();

  if (
    metadata.format !== "webp" ||
    metadata.width !== POLL_IMAGE_CONFIG.width ||
    metadata.height !== POLL_IMAGE_CONFIG.height ||
    (metadata.pages ?? 1) !== 1
  ) {
    throw new Error(
      "INVALID_POLL_UPLOAD_METADATA"
    );
  }

  await sharp(bytes, {
    failOn: "warning",
    limitInputPixels: 16_777_216,
  }).raw().toBuffer();

  const host =
    process.env.QSERVERS_FTPS_HOST;

  const username =
    process.env.QSERVERS_FTPS_USERNAME;

  const password =
    process.env.QSERVERS_FTPS_PASSWORD;

  if (!host || !username || !password) {
    throw new Error(
      "POLL_IMAGE_STORAGE_NOT_CONFIGURED"
    );
  }

  const filename = `${identity}.webp`;

  const temporaryFilename =
    `.${identity}.${randomUUID()}.uploading`;

  const client = new Client(20000);

  let temporaryUploadStarted = false;

  const deadline = setTimeout(
    () => client.close(),
    45000
  );

  deadline.unref();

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

    await client.ensureDir("polls");

    const entries = await client.list();

    const existing = entries.find(
      entry => entry.name === filename
    );

    if (existing) {
      if (
        !existing.isFile ||
        existing.size !== bytes.length
      ) {
        throw new Error(
          "POLL_IMAGE_STORAGE_CONFLICT"
        );
      }

      // The caller verifies the exact remote
      // image hash before accepting this file.
      return url;
    }

    temporaryUploadStarted = true;

    await client.uploadFrom(
      Readable.from(bytes),
      temporaryFilename
    );

    await client.rename(
      temporaryFilename,
      filename
    );

    temporaryUploadStarted = false;

    return url;

  } finally {
    if (
      temporaryUploadStarted &&
      !client.closed
    ) {
      await client.remove(
        temporaryFilename,
        true
      ).catch(() => {});
    }

    clearTimeout(deadline);
    client.close();
  }
}
