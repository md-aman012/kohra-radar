/** Strict field-by-field validation helpers for report submissions. */

import { ApiError } from "./http.js";

function invalid(message: string): ApiError {
  return new ApiError(400, "INVALID_REPORT", message);
}

export function requireString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string" || value.length === 0) {
    throw invalid(`${key} must be a non-empty string`);
  }
  return value;
}

export function requireFiniteNumber(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw invalid(`${key} must be a finite number`);
  }
  return value;
}

export function requireInteger(record: Record<string, unknown>, key: string): number {
  const value = requireFiniteNumber(record, key);
  if (!Number.isSafeInteger(value)) {
    throw invalid(`${key} must be an integer`);
  }
  return value;
}

/** Absent -> undefined, null -> null, string -> string, anything else is a 400. */
export function optionalStringField(
  record: Record<string, unknown>,
  key: string,
): string | null | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") {
    throw invalid(`${key} must be a string or null`);
  }
  return value;
}

export function optionalBooleanField(
  record: Record<string, unknown>,
  key: string,
): boolean | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") {
    throw invalid(`${key} must be a boolean`);
  }
  return value;
}

/** Absent/null -> null, finite number -> number, anything else is a 400. */
export function optionalNumberField(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw invalid(`${key} must be a finite number or null`);
  }
  return value;
}
