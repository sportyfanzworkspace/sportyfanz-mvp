import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import pg from "pg";

assert.equal(
  new URL(process.env.DATABASE_URL).hostname,
  "ep-calm-forest-b4w5tvz1.c-6.us-east-2.aws.neon.tech"
);

assert.equal(
  new URL(process.env.DATABASE_URL).pathname,
  "/sportyfanzdb"
);

assert.equal(process.env.AI_TRIVIA_ENABLED, "false");
assert.equal(process.env.AI_POLLS_ENABLED, "false");

const manifestPath =
  "/tmp/sportyfanz-trivia-browser-fixtures.json";

assert.equal(
  existsSync(manifestPath),
  false,
  "Existing browser fixture manifest found. Do not create duplicates."
);

const source = readFileSync(
  "src/lib/auth.ts",
  "utf8"
);

const bcryptImport = source.match(
  /import\s+bcrypt\s+from\s+["']([^"']+)["']/
);

assert.ok(
  bcryptImport,
  "Unable to identify existing bcrypt dependency"
);

const bcryptModule = await import(bcryptImport[1]);
const bcrypt = bcryptModule.default ?? bcryptModule;

const password = `SfTest!${randomBytes(12).toString("hex")}`;
const passwordHash = await bcrypt.hash(password, 12);

const marker = `trivia-browser-${randomUUID()}`;

const records = {
  marker,
  users: [],
  quizzes: [],
  questions: [],
  jobs: [],
  publications: [],
  accounts: [],
};

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 2,
});

const client = await pool.connect();

const query = (sql, params = []) =>
  client.query(sql, params);

const singles = [
  [
    "Which country won the 2022 FIFA World Cup?",
    "Argentina", "France", "Brazil", "Germany",
    "Argentina defeated France in the final."
  ],
  [
    "Which club is known as the Gunners?",
    "Arsenal", "Chelsea", "Liverpool", "Everton",
    "Arsenal are popularly known as the Gunners."
  ],
  [
    "How many players does a football team normally start with?",
    "11", "9", "10", "12",
    "A football team normally starts with eleven players."
  ],
];

const quizOne = [
  [
    "Which country hosted the 2010 FIFA World Cup?",
    "South Africa", "Brazil", "Germany", "Spain",
    "South Africa hosted the tournament in 2010."
  ],
  [
    "Which club plays its home matches at Anfield?",
    "Liverpool", "Arsenal", "Chelsea", "Manchester City",
    "Anfield is Liverpool's home stadium."
  ],
  [
    "What is the nickname of Nigeria's men's national football team?",
    "Super Eagles", "Black Stars", "Indomitable Lions", "Teranga Lions",
    "Nigeria's men's national team is called the Super Eagles."
  ],
  [
    "How long is normal football regulation time?",
    "90 minutes", "60 minutes", "80 minutes", "120 minutes",
    "Regulation time consists of two 45-minute halves."
  ],
  [
    "Which club plays at Old Trafford?",
    "Manchester United", "Newcastle United", "Tottenham", "Everton",
    "Old Trafford is Manchester United's home stadium."
  ],
];

const quizTwo = [
  [
    "Which country won the 2018 FIFA World Cup?",
    "France", "Croatia", "Belgium", "England",
    "France defeated Croatia in the 2018 final."
  ],
  [
    "Which Spanish club is known as Los Blancos?",
    "Real Madrid", "Barcelona", "Atletico Madrid", "Valencia",
    "Los Blancos is a nickname for Real Madrid."
  ],
  [
    "How many goals constitute a hat-trick?",
    "3", "2", "4", "5",
    "A hat-trick means scoring three goals in a match."
  ],
  [
    "Which country won the 2013 Africa Cup of Nations?",
    "Nigeria", "Ghana", "Egypt", "Ivory Coast",
    "Nigeria defeated Burkina Faso in the 2013 final."
  ],
  [
    "What colour card indicates a sending-off?",
    "Red", "Yellow", "Blue", "Green",
    "A red card indicates that a player is sent off."
  ],
];

async function createFan(label) {
  const email = `${marker}-${label}@example.invalid`;

  const result = await query(`
    INSERT INTO public.users
      (email, "passwordHash",
       "emailVerified", "updatedAt")
    VALUES ($1, $2, true, NOW())
    RETURNING id, status
  `, [email, passwordHash]);

  const user = result.rows[0];

  assert.equal(user.status, "ACTIVE");

  records.users.push(user.id);

  await query(`
    INSERT INTO public.fan_profiles
      ("userId", "currentPoints",
       "totalPoints", "updatedAt")
    VALUES ($1, 100, 100, NOW())
  `, [user.id]);

  records.accounts.push({
    label,
    email,
    password,
    userId: user.id,
  });
}

async function createQuestion(
  data,
  quizId = null,
  position = 0
) {
  const [question, a, b, c, d, explanation] = data;

  const result = await query(`
    INSERT INTO public.trivia_questions
      (question, "optionA", "optionB",
       "optionC", "optionD", "correctOption",
       "pointsReward", "quizId",
       "questionOrder", explanation,
       status, "startsAt", "endsAt",
       "durationSeconds", "updatedAt")
    VALUES (
      $1, $2, $3, $4, $5,
      'A', $6, $7, $8, $9,
      'ACTIVE', NOW() - INTERVAL '1 minute',
      NOW() + INTERVAL '24 hours',
      $10, NOW()
    )
    RETURNING id
  `, [
    `[Browser Test] ${question}`,
    a, b, c, d,
    quizId === null ? 3 : 1,
    quizId,
    position,
    explanation,
    quizId === null ? 30 : null,
  ]);

  const id = result.rows[0].id;

  records.questions.push(id);

  return id;
}

async function attachAIReward(quizId) {
  const job = await query(`
    INSERT INTO public.trivia_generation_jobs
      ("jobKey", format, "questionCount",
       "scheduleDate", "scheduleSlot",
       "settingsRevision", "settingsSnapshot",
       status, stage, "startsAt", "endsAt",
       "completedAt", "updatedAt")
    VALUES (
      $1, 'MULTIPLE', 5,
      '2099-12-31', $2,
      1, $3,
      'COMPLETED', 'PUBLISHED',
      NOW() - INTERVAL '1 minute',
      NOW() + INTERVAL '24 hours',
      NOW(), NOW()
    )
    RETURNING id
  `, [
    `${marker}-job-${quizId}`,
    quizId,
    JSON.stringify({
      multipleQuizTotalReward: 5,
    }),
  ]);

  const jobId = job.rows[0].id;
  records.jobs.push(jobId);

  const publication = await query(`
    INSERT INTO public.trivia_automation_publications
      ("jobId", "publicationKey", format,
       "quizId", "questionCount")
    VALUES ($1, $2, 'MULTIPLE', $3, 5)
    RETURNING id
  `, [
    jobId,
    `${marker}-publication-${quizId}`,
    quizId,
  ]);

  records.publications.push(
    publication.rows[0].id
  );
}

async function createQuiz(title, questions) {
  const result = await query(`
    INSERT INTO public.trivia_quizzes
      (title, status, "startsAt",
       "endsAt", "durationSeconds", "updatedAt")
    VALUES (
      $1, 'ACTIVE',
      NOW() - INTERVAL '1 minute',
      NOW() + INTERVAL '24 hours',
      150, NOW()
    )
    RETURNING id
  `, [`[Browser Test] ${title}`]);

  const quizId = result.rows[0].id;

  records.quizzes.push(quizId);

  for (let i = 0; i < questions.length; i++) {
    await createQuestion(
      questions[i],
      quizId,
      i + 1
    );
  }

  await attachAIReward(quizId);
}

try {
  await query("BEGIN");

  await createFan("fan-a");
  await createFan("fan-b");

  for (const question of singles) {
    await createQuestion(question);
  }

  await createQuiz("Football Fan Challenge", quizOne);
  await createQuiz("Ultimate Football Challenge", quizTwo);

  assert.equal(records.users.length, 2);
  assert.equal(records.questions.length, 13);
  assert.equal(records.quizzes.length, 2);
  assert.equal(records.jobs.length, 2);
  assert.equal(records.publications.length, 2);

  writeFileSync(
    manifestPath,
    JSON.stringify(records, null, 2),
    { mode: 0o600, flag: "wx" }
  );

  await query("COMMIT");

  console.log("PASS: Two verified test fan accounts created");
  console.log("PASS: Three standalone questions created");
  console.log("PASS: Two five-question quizzes created");
  console.log("PASS: AI publication reward fixtures created");
  console.log("PASS: Temporary record IDs preserved");
  console.log("PASS: Each fan starts with 100 Fan Points");

  console.log("\n===== TEMPORARY RECORD SUMMARY =====");

  console.log(JSON.stringify({
    users: records.users,
    questions: records.questions,
    quizzes: records.quizzes,
    jobs: records.jobs,
    publications: records.publications,
  }, null, 2));

  console.log("\n===== TEST LOGIN DETAILS =====");

  console.log(
    "Credentials saved privately in:",
    manifestPath
  );

} catch (error) {
  await query("ROLLBACK").catch(() => {});
  throw error;
} finally {
  client.release();
  await pool.end();
}
