import "./../predictions/internal-bootstrap.mjs";

for (const key of [
  "AI_TRIVIA_ENABLED",
  "AI_POLLS_ENABLED",
  "AI_TRIVIA_GENERATIVE_IMAGES_ENABLED",
  "AI_POLLS_GENERATIVE_IMAGES_ENABLED",
  "AI_TRIVIA_REAL_IMAGES_ENABLED",
  "AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED",
  "AI_TRIVIA_INTERNAL_IMAGES_ENABLED",
  "AI_POLLS_INTERNAL_IMAGES_ENABLED",
  "DISCOVERY_WORKER_ENABLED",
  "PREDICTION_AUTOMATION_ENABLED",
]) {
  process.env[key] = "false";
}

for (const key of [
  "GEMINI_API_KEY",
  "AI_TRIVIA_GEMINI_API_KEY",
  "AI_POLLS_GEMINI_API_KEY",
  "API_FOOTBALL_KEY",
]) {
  process.env[key] = "";
}

// These tests do not require external HTTP requests.
globalThis.fetch = async () => {
  throw new Error("EXTERNAL_FETCH_BLOCKED_IN_TRIVIA_TEST");
};

console.log(
  "PASS: Independent AI modules disabled for test process"
);

console.log(
  "PASS: Global fetch blocked for test process"
);
