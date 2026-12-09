import { AsyncLocalStorage } from "node:async_hooks";

export const requestContext = new AsyncLocalStorage();

export async function cookies() {
  const context = requestContext.getStore();

  return {
    get(name) {
      const value = context?.cookies?.[name];

      return value === undefined
        ? undefined
        : { name, value };
    },
  };
}
