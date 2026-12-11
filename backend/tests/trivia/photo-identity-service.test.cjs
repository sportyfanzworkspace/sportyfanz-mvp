const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const filename = path.resolve(
  __dirname,
  "../../src/lib/trivia/ai/photo-identity-service.ts"
);

const compiled = ts.transpileModule(
  fs.readFileSync(filename, "utf8"),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  }
).outputText;

const isolatedModule = { exports: {} };

vm.runInNewContext(
  compiled,
  {
    module: isolatedModule,
    exports: isolatedModule.exports,
    URL,
  },
  { filename }
);

const {
  canonicalTriviaPhotoSource: source,
  canonicalTriviaPhotoImage: image,
} = isolatedModule.exports;

const sourceBase =
  "https://commons.wikimedia.org/wiki/File:";

const imageBase =
  "https://upload.wikimedia.org/wikipedia/commons/";

test("Source spaces and underscores are equivalent", () => {
  assert.equal(
    source(sourceBase + "Player_photo.jpg"),
    source(sourceBase + "Player%20photo.jpg")
  );
});

test("Source query and fragment variations are equivalent", () => {
  assert.equal(
    source(sourceBase + "Player.jpg"),
    source(sourceBase + "Player.jpg?test=1#details")
  );
});

test("Source first-letter capitalization is normalized", () => {
  assert.equal(
    source(sourceBase + "player.jpg"),
    source(sourceBase + "Player.jpg")
  );
});

test("Source Unicode normalization is consistent", () => {
  assert.equal(
    source(sourceBase + "Jos%C3%A9.jpg"),
    source(sourceBase + "Jose%CC%81.jpg")
  );
});

test("Remaining filename case is preserved", () => {
  assert.notEqual(
    source(sourceBase + "Player.jpg"),
    source(sourceBase + "PLAYER.jpg")
  );
});

test("Distinct source photographs remain distinct", () => {
  assert.notEqual(
    source(sourceBase + "Player-one.jpg"),
    source(sourceBase + "Player-two.jpg")
  );
});

test("Image query and fragment variations are equivalent", () => {
  assert.equal(
    image(imageBase + "a/ab/Player.jpg"),
    image(imageBase + "a/ab/Player.jpg?size=800#photo")
  );
});

test("Original photograph and thumbnail are equivalent", () => {
  assert.equal(
    image(imageBase + "a/ab/Player.jpg"),
    image(
      imageBase +
      "thumb/a/ab/Player.jpg/800px-Player.jpg"
    )
  );
});

test("Different thumbnail sizes share one identity", () => {
  assert.equal(
    image(
      imageBase +
      "thumb/a/ab/Player.jpg/400px-Player.jpg"
    ),
    image(
      imageBase +
      "thumb/a/ab/Player.jpg/1200px-Player.jpg"
    )
  );
});

test("Encoded image paths are normalized", () => {
  assert.equal(
    image(imageBase + "a/ab/Player.jpg"),
    image(imageBase + "a/ab/%50layer.jpg")
  );
});

test("Distinct image paths remain distinct", () => {
  assert.notEqual(
    image(imageBase + "a/ab/Player-one.jpg"),
    image(imageBase + "a/ab/Player-two.jpg")
  );
});

for (const [label, value] of [
  ["untrusted host", "https://example.invalid/wiki/File:Player.jpg"],
  ["HTTP", "http://commons.wikimedia.org/wiki/File:Player.jpg"],
  ["credentials", "https://user@commons.wikimedia.org/wiki/File:Player.jpg"],
  ["non-default port", "https://commons.wikimedia.org:8443/wiki/File:Player.jpg"],
  ["non-file page", "https://commons.wikimedia.org/wiki/Football"],
  ["empty filename", sourceBase],
  ["malformed encoding", sourceBase + "%ZZ.jpg"],
  ["encoded control character", sourceBase + "Player%00.jpg"],
  ["encoded tab", sourceBase + "Player%09Name.jpg"],
  ["encoded newline", sourceBase + "Player%0AName.jpg"],
  ["missing value", null],
]) {
  test(`Reject invalid source: ${label}`, () => {
    assert.equal(source(value), null);
  });
}

for (const [label, value] of [
  ["untrusted host", "https://example.invalid/Player.jpg"],
  ["HTTP", "http://upload.wikimedia.org/Player.jpg"],
  ["credentials", "https://user@upload.wikimedia.org/Player.jpg"],
  ["non-default port", "https://upload.wikimedia.org:8443/Player.jpg"],
  ["empty path", "https://upload.wikimedia.org/"],
  ["malformed encoding", imageBase + "%ZZ.jpg"],
  ["encoded control character", imageBase + "Player%00.jpg"],
  ["missing value", null],
]) {
  test(`Reject invalid image: ${label}`, () => {
    assert.equal(image(value), null);
  });
}
