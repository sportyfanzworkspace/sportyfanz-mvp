import { registerHooks } from "node:module";

const contextUrl = new URL(
  "./request-context.mjs",
  import.meta.url
).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/headers") {
      return {
        url: contextUrl,
        shortCircuit: true,
      };
    }

    // Resolve Next.js entry points explicitly when running
    // TypeScript API handlers outside the Next.js runtime.
    if (specifier === "next/server") {
      return nextResolve("next/server.js", context);
    }

    return nextResolve(specifier, context);
  },
});

console.log("PASS: Isolated request cookie context registered");
