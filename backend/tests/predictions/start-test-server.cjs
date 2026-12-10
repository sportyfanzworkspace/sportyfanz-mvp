const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const dotenv = require("dotenv");
const { spawn } = require("node:child_process");

const root = path.resolve(__dirname, "../..");

const config = dotenv.parse(
  fs.readFileSync(
    path.join(root, ".env.development.local")
  )
);

const testUrl = config.TEST_DATABASE_URL;

if (!testUrl) {
  throw new Error("TEST_DATABASE_URL is missing.");
}

const parsed = new URL(testUrl);

if (
  parsed.hostname !==
    "ep-calm-forest-b4w5tvz1.c-6.us-east-2.aws.neon.tech" ||
  decodeURIComponent(parsed.pathname) !== "/sportyfanzdb" ||
  parsed.searchParams.get("sslmode") !== "verify-full"
) {
  throw new Error("Unexpected test database identity.");
}

const secret = crypto.randomBytes(48).toString("hex");

const runtimeFile = path.join(
  root,
  ".prediction-test-runtime.json"
);

if (fs.existsSync(runtimeFile)) {
  throw new Error(
    "Existing test runtime file detected. Inspect before restarting."
  );
}

fs.writeFileSync(
  runtimeFile,
  JSON.stringify({
    authSecret: secret,
    baseUrl: "http://127.0.0.1:3101",
  }),
  {
    mode: 0o600,
    flag: "wx",
  }
);

const env = {
  ...process.env,
  NODE_ENV: "development",
  DATABASE_URL: testUrl,
  TEST_DATABASE_URL: testUrl,
  AUTH_SECRET: secret,
  CRON_SECRET: crypto.randomBytes(48).toString("hex"),

  API_FOOTBALL_KEY: "",
  GEMINI_API_KEY: "",
  AI_TRIVIA_GEMINI_API_KEY: "",
  AI_POLLS_GEMINI_API_KEY: "",

  AI_TRIVIA_ENABLED: "false",
  AI_POLLS_ENABLED: "false",

  AI_TRIVIA_GENERATIVE_IMAGES_ENABLED: "false",
  AI_POLLS_GENERATIVE_IMAGES_ENABLED: "false",

  AI_TRIVIA_REAL_IMAGES_ENABLED: "false",
  AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED: "false",

  AI_POLLS_REAL_IMAGES_ENABLED: "false",
  AI_POLLS_REAL_IMAGE_PUBLICATION_ENABLED: "false",

  AI_TRIVIA_INTERNAL_IMAGES_ENABLED: "false",
  AI_POLLS_INTERNAL_IMAGES_ENABLED: "false",

  DISCOVERY_WORKER_ENABLED: "false",
  PREDICTION_AUTOMATION_ENABLED: "false",

  CORS_ALLOWED_ORIGINS: [
    "http://127.0.0.1:3101",
    "http://127.0.0.1:3000",
    "http://localhost:3000",
    ...(
      process.env.CODESPACE_NAME &&
      process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN
        ? [
            `https://${process.env.CODESPACE_NAME}-3000.${process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}`,
          ]
        : []
    ),
  ].join(","),
  PORT: "3101",
};

console.log("PASS: Isolated test database selected.");
console.log("PASS: Temporary authentication secret generated.");
console.log("PASS: Sports provider key disabled.");
console.log("PASS: Scheduled automation disabled.");

const child = spawn(
  process.execPath,
  [
    require.resolve("next/dist/bin/next"),
    "dev",
    "--hostname",
    "127.0.0.1",
    "--port",
    "3101",
  ],
  {
    cwd: root,
    env,
    stdio: "inherit",
  }
);

function cleanup() {
  fs.rmSync(runtimeFile, { force: true });
}

child.on("error", () => {
  cleanup();
  process.exitCode = 1;
});

child.on("exit", (code) => {
  cleanup();
  process.exitCode = code ?? 0;
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    child.kill(signal);
  });
}
