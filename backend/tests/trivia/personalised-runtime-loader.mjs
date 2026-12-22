import { registerHooks } from "node:module";
import { existsSync, statSync } from "node:fs";
import { resolve, dirname } from "node:path";
import {
  fileURLToPath,
  pathToFileURL,
} from "node:url";

const sourceRoot = fileURLToPath(
  new URL("../../src/", import.meta.url)
);

const contextUrl = new URL(
  "./request-context.mjs",
  import.meta.url
).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    // Next.js server-only marker for isolated Node tests.
    if (specifier === "server-only") {
      return {
        url: "data:text/javascript,export%20%7B%7D",
        shortCircuit: true,
      };
    }

    if (specifier === "next/headers") {
      return {
        url: contextUrl,
        shortCircuit: true,
      };
    }

    if (specifier === "next/server") {
      return nextResolve(
        "next/server.js",
        context
      );
    }

    let candidate;

    if (specifier.startsWith("@/")) {
      candidate = resolve(
        sourceRoot,
        specifier.slice(2)
      );
    } else if (
      specifier.startsWith(".") &&
      context.parentURL?.startsWith("file:")
    ) {
      const parent = fileURLToPath(
        context.parentURL
      );

      if (parent.startsWith(sourceRoot)) {
        candidate = resolve(
          dirname(parent),
          specifier
        );
      }
    }

    if (candidate) {
      for (const file of [
        candidate,
        candidate + ".ts",
        candidate + ".tsx",
        candidate + ".js",
        resolve(candidate, "index.ts"),
        resolve(candidate, "index.js"),
      ]) {
        if (
          existsSync(file) &&
          statSync(file).isFile()
        ) {
          return nextResolve(
            pathToFileURL(file).href,
            context
          );
        }
      }
    }

    return nextResolve(specifier, context);
  },
});

console.log(
  "PASS: Personalised Trivia runtime resolver registered"
);
