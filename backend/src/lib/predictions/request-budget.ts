import {
  PREDICTION_AUTOMATION_POLICY,
} from "./config";

export class PredictionRequestBudgetExceeded
  extends Error {
  constructor() {
    super("Prediction provider request budget exhausted.");
    this.name =
      "PredictionRequestBudgetExceeded";
  }
}

export class PredictionRequestBudget {
  private used = 0;

  readonly limit: number;

  constructor(
    limit: number =
      PREDICTION_AUTOMATION_POLICY.maxProviderRequestsPerRun
  ) {
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit >
        PREDICTION_AUTOMATION_POLICY.maxProviderRequestsPerRun
    ) {
      throw new Error(
        "Invalid prediction request budget."
      );
    }

    this.limit = limit;
  }

  get consumed(): number {
    return this.used;
  }

  get remaining(): number {
    return this.limit - this.used;
  }

  get exhausted(): boolean {
    return this.remaining === 0;
  }

  consume(): void {
    if (this.exhausted) {
      throw new PredictionRequestBudgetExceeded();
    }

    this.used++;
  }
}
