/**
 * Anonymous random device ID, stored locally and sent only to POST /v1/reports.
 * The API hashes it with a secret salt; the raw value is never stored server-side.
 */

import { readStorage, writeStorage } from "./storage.js";

export const DEVICE_ID_STORAGE_KEY = "kohra.deviceId.v1";

const DEVICE_ID_PATTERN = /^[0-9a-f]{32}$/;

export type RandomBytes = (bytes: Uint8Array) => Uint8Array;

function browserRandomBytes(bytes: Uint8Array): Uint8Array {
  const cryptoApi = typeof globalThis.crypto === "undefined" ? undefined : globalThis.crypto;
  if (cryptoApi !== undefined && typeof cryptoApi.getRandomValues === "function") {
    return cryptoApi.getRandomValues(bytes);
  }
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytes;
}

/** 128-bit anonymous random id rendered as 32 hex characters (UUID-v4 shape). */
export function generateDeviceId(randomBytes: RandomBytes = browserRandomBytes): string {
  const bytes = randomBytes(new Uint8Array(16));
  // UUID v4 bit pattern avoids accidental collisions; this is not a security token.
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  return Array.from(bytes, (byte) => (byte & 0xff).toString(16).padStart(2, "0")).join("");
}

export function resolveDeviceId(
  existing: string | null,
  generate: () => string = generateDeviceId,
): { id: string; created: boolean } {
  if (existing !== null && DEVICE_ID_PATTERN.test(existing)) {
    return { id: existing, created: false };
  }
  return { id: generate(), created: true };
}

let cachedDeviceId: string | null = null;

/** Reuse a stored id or create one once per page session. */
export function getOrCreateDeviceId(): string {
  if (cachedDeviceId !== null) return cachedDeviceId;
  const resolved = resolveDeviceId(readStorage(DEVICE_ID_STORAGE_KEY));
  if (resolved.created) writeStorage(DEVICE_ID_STORAGE_KEY, resolved.id);
  cachedDeviceId = resolved.id;
  return resolved.id;
}
