import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

type TriviaBudgetContext = {
  jobId: number;
  lockToken: string;
  purpose: "ESSENTIAL" | "OPTIONAL";
};

const storage =
  new AsyncLocalStorage<TriviaBudgetContext>();

export function withTriviaJobBudget<T>(
  job: {
    id: number;
    lockToken: string;
  },
  operation: () => Promise<T>
): Promise<T> {
  return storage.run(
    {
      jobId: job.id,
      lockToken: job.lockToken,
      purpose: "ESSENTIAL",
    },
    operation
  );
}

export function withOptionalTriviaBudget<T>(
  operation: () => Promise<T>
): Promise<T> {
  const context = storage.getStore();

  if (!context) {
    return operation();
  }

  return storage.run(
    {
      ...context,
      purpose: "OPTIONAL",
    },
    operation
  );
}

export function getTriviaBudgetContext() {
  return storage.getStore();
}
