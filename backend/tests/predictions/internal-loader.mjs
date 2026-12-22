import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import {
  fileURLToPath,
  pathToFileURL,
} from "node:url";

const buildRoot = resolve(
  ".prediction-internal-test-build"
);

registerHooks({
  resolve(specifier, context, nextResolve) {
    let candidate;

    if (specifier.startsWith("@/")) {
      candidate = resolve(
        buildRoot,
        specifier.slice(2)
      );
    } else if (
      specifier.startsWith(".") &&
      context.parentURL?.startsWith("file:")
    ) {
      const parent = fileURLToPath(
        context.parentURL
      );

      if (parent.startsWith(buildRoot + "/")) {
        candidate = resolve(
          dirname(parent),
          specifier
        );
      }
    }

    if (candidate) {
      for (const file of [
        candidate + ".js",
        resolve(candidate, "index.js"),
      ]) {
        if (existsSync(file)) {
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
