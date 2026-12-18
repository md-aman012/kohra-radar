import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEVICE_ID_STORAGE_KEY,
  generateDeviceId,
  resolveDeviceId,
  type RandomBytes,
} from "../src/lib/device.js";

function constantBytes(fill: number): RandomBytes {
  return (bytes) => {
    bytes.fill(fill);
    return bytes;
  };
}

describe("generateDeviceId", () => {
  it("produces 32 hex characters in UUID-v4 shape", () => {
    const bytes = (target: Uint8Array) => {
      target.set([
        0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0xde, 0xf0, 0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0xde,
        0xf0,
      ]);
      return target;
    };
    expect(generateDeviceId(bytes)).toBe(
      "12345678-9abc-4ef0-9234-56789abcdef0".replaceAll("-", ""),
    );
  });

  it("forces version and variant bits", () => {
    expect(generateDeviceId(constantBytes(0))).toBe("00".repeat(6) + "400080" + "00".repeat(7));
    expect(generateDeviceId(constantBytes(0xff))).toBe("ff".repeat(6) + "4fffbf" + "ff".repeat(7));
    expect(generateDeviceId()).toMatch(/^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/);
  });

  it("does not return the same id twice", () => {
    expect(generateDeviceId()).not.toBe(generateDeviceId());
  });
});

describe("resolveDeviceId", () => {
  const existing = "0123456789abcdef0123456789abcdef";

  it("reuses a valid stored id", () => {
    const generate = vi.fn(() => "ffffffffffffffffffffffffffffffff");
    expect(resolveDeviceId(existing, generate)).toEqual({ id: existing, created: false });
    expect(generate).not.toHaveBeenCalled();
  });

  it("generates a new id when stored is missing or invalid", () => {
    const fresh = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    for (const stored of [null, "", "short", existing.toUpperCase(), `${existing}0`]) {
      expect(resolveDeviceId(stored, () => fresh)).toEqual({ id: fresh, created: true });
    }
  });
});

describe("getOrCreateDeviceId", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("persists the generated id and reuses it on later calls", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, value);
        },
      },
    });
    vi.resetModules();
    const { getOrCreateDeviceId } = await import("../src/lib/device.js");

    const first = getOrCreateDeviceId();
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(store.get(DEVICE_ID_STORAGE_KEY)).toBe(first);
    expect(getOrCreateDeviceId()).toBe(first);
  });

  it("still returns an id when storage throws", async () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => {
          throw new Error("storage disabled");
        },
        setItem: () => {
          throw new Error("storage disabled");
        },
      },
    });
    vi.resetModules();
    const { getOrCreateDeviceId } = await import("../src/lib/device.js");

    const first = getOrCreateDeviceId();
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(getOrCreateDeviceId()).toBe(first);
  });
});
