/** Tiny HTTP helpers shared by the Lambda handlers (API Gateway HTTP API payload v2). */

import { CoreValidationError, REQUEST_BODY_MAX_BYTES, type ApiErrorBody } from "@kohra/core";

export interface HttpApiEvent {
  body?: string | null;
  isBase64Encoded?: boolean;
  queryStringParameters?: Record<string, string | undefined> | null;
  rawQueryString?: string;
}

export interface ApiResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export const JSON_HEADERS: Record<string, string> = {
  "content-type": "application/json; charset=utf-8",
};

/** An expected client-facing HTTP error with a stable machine-readable code. */
export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function jsonResponse(
  statusCode: number,
  payload: unknown,
  extraHeaders: Record<string, string> = {},
): ApiResponse {
  return {
    statusCode,
    headers: { ...JSON_HEADERS, ...extraHeaders },
    body: JSON.stringify(payload),
  };
}

/** Map ApiError / CoreValidationError to 4xx; never leak internals or request data on 500. */
export function errorToResponse(error: unknown, logLabel: string): ApiResponse {
  if (error instanceof ApiError) {
    return jsonResponse(error.statusCode, {
      error: { code: error.code, message: error.message },
    } satisfies ApiErrorBody);
  }
  if (error instanceof CoreValidationError) {
    return jsonResponse(400, {
      error: { code: error.code, message: error.message },
    } satisfies ApiErrorBody);
  }
  const message = error instanceof Error ? error.message : "Unknown error";
  console.error(`[${logLabel}] ${message}`);
  return jsonResponse(500, {
    error: { code: "INTERNAL_ERROR", message: "Internal server error" },
  } satisfies ApiErrorBody);
}

/** Decode and parse an API Gateway JSON body, enforcing a small size limit. */
export function parseJsonBody(event: HttpApiEvent): Record<string, unknown> {
  const rawBody = event.body;
  if (typeof rawBody !== "string" || rawBody.length === 0) {
    throw new ApiError(400, "INVALID_JSON", "Request body must be a JSON object");
  }

  let text = rawBody;
  if (event.isBase64Encoded) {
    try {
      text = Buffer.from(rawBody, "base64").toString("utf8");
    } catch {
      throw new ApiError(400, "INVALID_JSON", "Request body is not valid base64");
    }
  }

  if (Buffer.byteLength(text, "utf8") > REQUEST_BODY_MAX_BYTES) {
    throw new ApiError(413, "PAYLOAD_TOO_LARGE", "Request body is too large");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ApiError(400, "INVALID_JSON", "Request body is not valid JSON");
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ApiError(400, "INVALID_JSON", "Request body must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}
