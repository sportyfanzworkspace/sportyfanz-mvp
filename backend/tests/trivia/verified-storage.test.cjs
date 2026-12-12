const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const stream = require("node:stream");
const sharp = require("sharp");
const ts = require("typescript");

const filename = path.resolve(
  __dirname,
  "../../src/lib/uploads/qservers-ftps.ts"
);

const compiled = ts.transpileModule(
  fs.readFileSync(filename, "utf8"),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
  }
).outputText;

function fixture(options = {}) {
  const calls = {
    clients: 0,
    access: [],
    directories: [],
    uploads: [],
    renames: [],
    removals: [],
    close: 0,
  };

  class MockClient {
    constructor(timeout) {
      assert.equal(timeout, 20000);

      calls.clients++;
      this.closed = false;
    }

    async access(config) {
      calls.access.push(config);

      assert.equal(config.host, "fixture.invalid");
      assert.equal(config.port, 21);
      assert.equal(config.secure, true);
      assert.equal(
        config.secureOptions.rejectUnauthorized,
        true
      );
    }

    async ensureDir(category) {
      calls.directories.push(category);
    }

    async uploadFrom(readable, name) {
      const chunks = [];

      for await (const chunk of readable) {
        chunks.push(Buffer.from(chunk));
      }

      calls.uploads.push({
        name,
        bytes: Buffer.concat(chunks),
      });

      if (options.failUpload) {
        throw new Error("CONTROLLED_UPLOAD_FAILURE");
      }
    }

    async rename(from, to) {
      calls.renames.push({ from, to });

      if (options.failRename) {
        throw new Error("CONTROLLED_RENAME_FAILURE");
      }
    }

    async remove(name, ignoreError) {
      calls.removals.push({ name, ignoreError });
    }

    close() {
      this.closed = true;
      calls.close++;
    }
  }

  const isolatedModule = { exports: {} };

  vm.runInNewContext(
    compiled,
    {
      module: isolatedModule,
      exports: isolatedModule.exports,
      Buffer,
      setTimeout,
      clearTimeout,

      process: {
        env: {
          QSERVERS_FTPS_HOST: "fixture.invalid",
          QSERVERS_FTPS_USERNAME: "fixture",
          QSERVERS_FTPS_PASSWORD: "fixture",
        },
      },

      require(name) {
        if (name === "node:crypto") return crypto;
        if (name === "node:stream") return stream;
        if (name === "sharp") return sharp;

        if (name === "basic-ftp") {
          return { Client: MockClient };
        }

        throw new Error(
          "Unexpected dependency: " + name
        );
      },
    },
    { filename }
  );

  return {
    calls,
    verified:
      isolatedModule.exports
        .uploadVerifiedTriviaImageToQServers,
    ordinary:
      isolatedModule.exports
        .uploadImageToQServers,
  };
}

async function webp(width = 1200, height = 675) {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: "#062f49",
    },
  }).webp({ quality: 75 }).toBuffer();
}

function file(bytes, mime = "image/webp") {
  return new File(
    [new Uint8Array(bytes)],
    "fixture.webp",
    { type: mime }
  );
}

function hash(bytes) {
  return crypto
    .createHash("sha256")
    .update(bytes)
    .digest("hex");
}

test("Verified storage preserves exact bytes and SHA-256", async () => {
  const f = fixture();
  const bytes = await webp();

  const url = await f.verified(file(bytes));

  assert.equal(f.calls.uploads.length, 1);

  assert.deepEqual(
    f.calls.uploads[0].bytes,
    bytes
  );

  assert.equal(
    hash(f.calls.uploads[0].bytes),
    hash(bytes)
  );

  assert.equal(
    f.calls.uploads[0].bytes.length,
    bytes.length
  );

  assert.deepEqual(
    f.calls.directories,
    ["trivia"]
  );

  assert.match(
    url,
    /^https:\/\/www\.sportyfanz\.com\/uploads\/sportyfanz\/trivia\/[0-9a-f-]{36}\.webp$/
  );
});

test("Verified storage retains temporary filename protection", async () => {
  const f = fixture();

  await f.verified(file(await webp()));

  assert.equal(f.calls.renames.length, 1);

  assert.match(
    f.calls.uploads[0].name,
    /^\..+\.webp\.uploading$/
  );

  assert.equal(
    f.calls.renames[0].from,
    f.calls.uploads[0].name
  );

  assert.equal(
    f.calls.renames[0].from,
    "." + f.calls.renames[0].to + ".uploading"
  );

  assert.equal(f.calls.close, 1);
});

for (const [label, createFile] of [
  ["empty file", async () =>
    file(Buffer.alloc(0))],

  ["oversized file", async () =>
    file(Buffer.alloc(1048577))],

  ["incorrect declared MIME", async () =>
    file(await webp(), "image/png")],

  ["corrupt image", async () =>
    file(Buffer.from("not-an-image"))],

  ["undersized width", async () =>
    file(await webp(319, 180))],

  ["undersized height", async () =>
    file(await webp(320, 179))],

  ["excessive width", async () =>
    file(await webp(1201, 180))],

  ["excessive height", async () =>
    file(await webp(320, 676))],

  ["incorrect encoded format", async () =>
    file(await sharp({
      create: {
        width: 640,
        height: 360,
        channels: 3,
        background: "#062f49",
      },
    }).png().toBuffer())],

  ["transparent image", async () =>
    file(await sharp({
      create: {
        width: 640,
        height: 360,
        channels: 4,
        background: {
          r: 10,
          g: 20,
          b: 30,
          alpha: 0.5,
        },
      },
    }).webp().toBuffer())],

  ["embedded metadata", async () =>
    file(await sharp({
      create: {
        width: 640,
        height: 360,
        channels: 3,
        background: "#062f49",
      },
    }).withMetadata().webp().toBuffer())],
]) {
  test(`Verified storage rejects ${label}`, async () => {
    const f = fixture();

    const input = await createFile();

    await assert.rejects(
      f.verified(input)
    );

    assert.equal(f.calls.clients, 0);
    assert.equal(f.calls.uploads.length, 0);
  });
}

for (const [label, options] of [
  ["upload failure", { failUpload: true }],
  ["rename failure", { failRename: true }],
]) {
  test(`Verified storage cleans up after ${label}`, async () => {
    const f = fixture(options);

    await assert.rejects(
      f.verified(file(await webp()))
    );

    assert.equal(f.calls.removals.length, 1);

    assert.equal(
      f.calls.removals[0].name,
      f.calls.uploads[0].name
    );

    assert.equal(f.calls.close, 1);
  });
}

for (const category of [
  "predictions",
  "polls",
  "trivia",
  "clubs",
  "players",
  "competitions",
]) {
  test(`Ordinary ${category} upload retains re-encoding`, async () => {
    const f = fixture();
    const bytes = await webp();

    const expected = await sharp(bytes, {
      failOn: "warning",
      limitInputPixels: 16777216,
      animated: false,
    }).webp({ quality: 85 }).toBuffer();

    const url = await f.ordinary(
      file(bytes),
      category
    );

    assert.equal(f.calls.uploads.length, 1);

    assert.deepEqual(
      f.calls.uploads[0].bytes,
      expected
    );

    assert.deepEqual(
      f.calls.directories,
      [category]
    );

    assert.ok(
      url.includes("/" + category + "/")
    );
  });
}
