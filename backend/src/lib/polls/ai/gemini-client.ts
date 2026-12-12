import "server-only";

import {
  withPollUsage,
  type PollRequestPriority,
} from "./usage-controller";

import {
  POLL_AUTOMATION_LIMITS,
  getPollTextModel,
  getPollGeminiApiKey,
} from "./config";

export type GeminiPollErrorCode =
  | "MISSING_API_KEY"
  | "INVALID_MODEL"
  | "INVALID_REQUEST"
  | "ACCESS_RESTRICTED"
  | "RATE_LIMIT"
  | "PROVIDER_ERROR"
  | "INVALID_RESPONSE"
  | "RESPONSE_TOO_LARGE"
  | "EMPTY_RESPONSE"
  | "GENERATION_BLOCKED"
  | "INVALID_JSON"
  | "NETWORK_ERROR";

export class GeminiPollError extends Error {
  constructor(
    public readonly code: GeminiPollErrorCode,
    public readonly httpStatus?: number
  ) {
    super(code);
    this.name = "GeminiPollError";
  }
}

type GeminiTextRequest = {
  prompt: string;
  priority?: PollRequestPriority;
  image?: {
    bytes: Buffer;
    mimeType: "image/png" | "image/jpeg" | "image/webp";
  };
  responseSchema?: Record<string, unknown>;
  temperature?: number;
  maxOutputTokens?: number;
};

type GeminiTextResponse = {
  candidates?: {
    finishReason?: string;
    content?: {
      parts?: {
        text?: string;
        thought?: boolean;
      }[];
    };
  }[];
  promptFeedback?: {
    blockReason?: string;
  };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
};

export function normalizeGeminiModel(
  value: string
): string {
  const model = value
    .trim()
    .replace(/^models\//, "");

  if (
    !/^gemini-[a-z0-9][a-z0-9.-]{0,100}$/i.test(model)
  ) {
    throw new GeminiPollError("INVALID_MODEL");
  }

  return model;
}

async function readBoundedResponse(
  response: Response
): Promise<string> {
  const reader = response.body?.getReader();

  if (!reader) {
    throw new GeminiPollError("EMPTY_RESPONSE");
  }

  const decoder = new TextDecoder();
  let totalBytes = 0;
  let result = "";

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      totalBytes += value.byteLength;

      if (
        totalBytes >
        POLL_AUTOMATION_LIMITS.maxProviderResponseBytes
      ) {
        await reader.cancel();

        throw new GeminiPollError(
          "RESPONSE_TOO_LARGE"
        );
      }

      result += decoder.decode(value, {
        stream: true,
      });
    }

    result += decoder.decode();

    return result;
  } finally {
    reader.releaseLock();
  }
}

async function generatePollJSONInternal(
  input: GeminiTextRequest,
  selectedModel: string
): Promise<{
  data: unknown;
  model: string;
  totalTokens: number | null;
}> {
  const apiKey =
    getPollGeminiApiKey();

  if (!apiKey) {
    throw new GeminiPollError("MISSING_API_KEY");
  }

  const model = normalizeGeminiModel(
    selectedModel
  );

  if (
    typeof input.prompt !== "string" ||
    !input.prompt.trim() ||
    input.prompt.length > 50000
  ) {
    throw new GeminiPollError("INVALID_REQUEST");
  }

  const temperature = input.temperature ?? 0.7;

  const maxOutputTokens =
    input.maxOutputTokens ??
    POLL_AUTOMATION_LIMITS.maxOutputTokens;

  if (
    !Number.isFinite(temperature) ||
    temperature < 0 ||
    temperature > 2 ||
    !Number.isSafeInteger(maxOutputTokens) ||
    maxOutputTokens < 1 ||
    maxOutputTokens >
      POLL_AUTOMATION_LIMITS.maxOutputTokens
  ) {
    throw new GeminiPollError("INVALID_REQUEST");
  }

  const image = input.image;

  if (
    image !== undefined &&
    (
      !image ||
      !Buffer.isBuffer(image.bytes) ||
      image.bytes.length === 0 ||
      image.bytes.length > 1024 * 1024 ||
      ![
        "image/png",
        "image/jpeg",
        "image/webp",
      ].includes(image.mimeType)
    )
  ) {
    throw new GeminiPollError("INVALID_REQUEST");
  }

  const requestParts = [
    { text: input.prompt },
    ...(image
      ? [{
          inlineData: {
            mimeType: image.mimeType,
            data: image.bytes.toString("base64"),
          },
        }]
      : []),
  ];

  const generationConfig = {
    responseMimeType: "application/json",
    temperature,
    maxOutputTokens,
    ...(input.responseSchema
      ? { responseSchema: input.responseSchema }
      : {}),
  };

  let response: Response;

  try {
    response = await fetch(
      "https://generativelanguage.googleapis.com/" +
        `v1beta/models/${model}:generateContent`,
      {
        method: "POST",

        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },

        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: requestParts,
            },
          ],
          generationConfig,
        }),

        cache: "no-store",
        redirect: "error",

        signal: AbortSignal.timeout(
          POLL_AUTOMATION_LIMITS.textTimeoutMs
        ),
      }
    );
  } catch {
    throw new GeminiPollError("NETWORK_ERROR");
  }

  if (!response.ok) {
    console.warn("[AI Polls] Gemini HTTP request failed", {
      httpStatus: response.status,
      retryable:
        response.status === 408 ||
        response.status === 429 ||
        response.status >= 500,
    });

    await response.body?.cancel().catch(() => {});

    if (
      response.status === 401 ||
      response.status === 403
    ) {
      throw new GeminiPollError(
        "ACCESS_RESTRICTED",
        response.status
      );
    }

    if (response.status === 429) {
      throw new GeminiPollError(
        "RATE_LIMIT",
        response.status
      );
    }

    throw new GeminiPollError(
      "PROVIDER_ERROR",
      response.status
    );
  }

  let payload: GeminiTextResponse;

  try {
    const raw = await readBoundedResponse(response);

    payload = JSON.parse(raw) as GeminiTextResponse;

    if (
      !payload ||
      typeof payload !== "object" ||
      Array.isArray(payload)
    ) {
      throw new GeminiPollError(
        "INVALID_RESPONSE"
      );
    }
  } catch (error) {
    if (error instanceof GeminiPollError) {
      throw error;
    }

    throw new GeminiPollError("INVALID_RESPONSE");
  }

  if (payload.promptFeedback?.blockReason) {
    throw new GeminiPollError(
      "GENERATION_BLOCKED"
    );
  }

  const candidate = Array.isArray(payload.candidates)
    ? payload.candidates[0]
    : undefined;

  if (!candidate) {
    throw new GeminiPollError("EMPTY_RESPONSE");
  }

  if (candidate.finishReason !== "STOP") {
    throw new GeminiPollError(
      "GENERATION_BLOCKED"
    );
  }

  const parts = candidate.content?.parts;

  const output = Array.isArray(parts)
    ? parts
        .filter(
          (part) =>
            part &&
            part.thought !== true &&
            typeof part.text === "string"
        )
        .map((part) => part.text)
        .join("")
        .trim()
    : "";

  if (!output) {
    throw new GeminiPollError("EMPTY_RESPONSE");
  }

  let data: unknown;

  try {
    data = JSON.parse(output);
  } catch {
    throw new GeminiPollError("INVALID_JSON");
  }

  const tokenCount =
    payload.usageMetadata?.totalTokenCount;

  return {
    data,
    model,
    totalTokens:
      typeof tokenCount === "number" &&
      Number.isSafeInteger(tokenCount) &&
      tokenCount >= 0
        ? tokenCount
        : null,
  };
}



// Each provider request consumes its own
// independent persistent Polls allowance.
export async function generatePollJSON(
  input: Parameters<typeof generatePollJSONInternal>[0]
): Promise<
  Awaited<ReturnType<typeof generatePollJSONInternal>>
> {
  if (!getPollGeminiApiKey()) {
    throw new GeminiPollError("MISSING_API_KEY");
  }

  const model = normalizeGeminiModel(
    getPollTextModel()
  );

  return withPollUsage(
    "TEXT",
    () => generatePollJSONInternal(input, model),
    input.priority ?? "ESSENTIAL"
  );
}
