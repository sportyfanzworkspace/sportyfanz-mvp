export const TRIVIA_STANDARD_MAX_ATTEMPTS = 3;

export const TRIVIA_PROVIDER_MAX_ATTEMPTS = 6;

const PROVIDER_RETRY_DELAYS = [
  60,
  120,
  300,
  600,
  900,
] as const;

const TEMPORARY_PROVIDER_ERRORS = new Set([
  "NETWORK_ERROR",
  "RATE_LIMIT",
  "PROVIDER_ERROR",
  "IMAGE_NETWORK_ERROR",
  "IMAGE_RATE_LIMIT",
  "IMAGE_PROVIDER_ERROR",
]);

export function getTriviaRetryPolicy(
  errorCode: string,
  attempts: number,
  retryable: boolean
) {
  const temporaryProviderFailure =
    retryable &&
    TEMPORARY_PROVIDER_ERRORS.has(errorCode);

  const maximumAttempts =
    temporaryProviderFailure
      ? TRIVIA_PROVIDER_MAX_ATTEMPTS
      : TRIVIA_STANDARD_MAX_ATTEMPTS;

  const attempt =
    Number.isSafeInteger(attempts)
      ? Math.max(1, attempts)
      : maximumAttempts;

  const delaySeconds =
    temporaryProviderFailure
      ? PROVIDER_RETRY_DELAYS[
          Math.min(
            attempt - 1,
            PROVIDER_RETRY_DELAYS.length - 1
          )
        ]
      : Math.min(
          900,
          60 * Math.pow(2, attempt - 1)
        );

  return {
    temporaryProviderFailure,
    maximumAttempts,
    delaySeconds,
    retryable:
      retryable &&
      attempt < maximumAttempts,
  };
}
