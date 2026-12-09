import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (
        error.code === "ERR_MODULE_NOT_FOUND" &&
        (
          specifier.startsWith("./") ||
          specifier.startsWith("../")
        ) &&
        !/\\.[a-zA-Z0-9]+$/.test(specifier)
      ) {
        return nextResolve(
          `${specifier}.ts`,
          context
        );
      }

      throw error;
    }
  },
});

console.log(
  "PASS: TypeScript unit test resolver registered"
);
