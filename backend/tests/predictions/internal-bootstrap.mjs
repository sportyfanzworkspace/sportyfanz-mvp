import assert from "node:assert/strict";
import fs from "node:fs";
import dotenv from "dotenv";

const config = dotenv.parse(
  fs.readFileSync(".env.development.local")
);

const testUrl = config.TEST_DATABASE_URL;

assert.ok(testUrl, "Missing TEST_DATABASE_URL");

const parsed = new URL(testUrl);

assert.equal(
  parsed.hostname,
  "ep-calm-forest-b4w5tvz1.c-6.us-east-2.aws.neon.tech"
);

assert.equal(
  decodeURIComponent(parsed.pathname),
  "/sportyfanzdb"
);

assert.equal(
  parsed.searchParams.get("sslmode"),
  "verify-full"
);

function databaseIdentity(value) {
  const url = new URL(value);

  return (
    url.hostname.replace("-pooler.", ".") +
    decodeURIComponent(url.pathname)
  );
}

for (const file of [
  ".env.local",
  ".env.development.local",
]) {
  const env = dotenv.parse(
    fs.readFileSync(file)
  );

  if (env.DATABASE_URL) {
    assert.notEqual(
      databaseIdentity(testUrl),
      databaseIdentity(env.DATABASE_URL),
      `Unsafe database identity in ${file}`
    );
  }
}

process.env.DATABASE_URL = testUrl;
process.env.TEST_DATABASE_URL = testUrl;

process.env.API_FOOTBALL_KEY = "";
process.env.GEMINI_API_KEY = "";
process.env.DISCOVERY_WORKER_ENABLED = "false";
process.env.PREDICTION_AUTOMATION_ENABLED = "false";

console.log(
  "PASS: Isolated test database identity verified."
);

console.log(
  "PASS: External provider requests and automation disabled."
);

export const testDatabaseUrl = testUrl;
