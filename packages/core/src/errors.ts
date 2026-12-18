/** Typed validation errors thrown by pure core helpers; the API maps them to HTTP 4xx. */

export type CoreErrorCode =
  | "UNKNOWN_LANDMARK"
  | "LANDMARK_OUT_OF_RANGE"
  | "INVALID_SELECTION"
  | "INVALID_GENERIC_BAND"
  | "INVALID_INTERVAL"
  | "INVALID_REPORT";

export class CoreValidationError extends Error {
  readonly code: CoreErrorCode;

  constructor(code: CoreErrorCode, message: string) {
    super(message);
    this.name = "CoreValidationError";
    this.code = code;
  }
}
