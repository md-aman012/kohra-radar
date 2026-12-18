/** Device ID hashing: only a salted SHA-256 digest is ever stored. */

import { createHash } from "node:crypto";
import { DEVICE_HASH_MIN_SALT_LENGTH } from "@kohra/core";

export function assertDeviceSalt(salt: string): string {
  if (typeof salt !== "string" || salt.length < DEVICE_HASH_MIN_SALT_LENGTH) {
    throw new Error(
      `DEVICE_HASH_SALT must be set and at least ${DEVICE_HASH_MIN_SALT_LENGTH} characters long`,
    );
  }
  return salt;
}

export function hashDeviceId(deviceId: string, salt: string): string {
  return createHash("sha256")
    .update(salt, "utf8")
    .update("\u0000")
    .update(deviceId, "utf8")
    .digest("hex");
}
