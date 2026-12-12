import { describe, expect, it } from "vitest";

import { destinationId, destinationLabel, formatAda, parseAda, parsePositiveInt, shorten } from "./format";

describe("amounts", () => {
  it("formats lovelace as tADA with 2 to 6 decimals", () => {
    expect(formatAda(1_200_000n)).toBe("1.20 tADA");
    expect(formatAda(1_413_680n)).toBe("1.41368 tADA");
    expect(formatAda(10_000_000_000n)).toBe("10,000.00 tADA");
    expect(formatAda(1n)).toBe("0.000001 tADA");
  });

  it("parses positive tADA amounts", () => {
    expect(parseAda("0.1")).toBe(100_000n);
    expect(parseAda("12")).toBe(12_000_000n);
    expect(parseAda("0")).toBeNull();
    expect(parseAda("0.0000001")).toBeNull();
    expect(parseAda("-1")).toBeNull();
    expect(parseAda("1e3")).toBeNull();
  });

  it("parses positive whole numbers", () => {
    expect(parsePositiveInt("27")).toBe(27n);
    expect(parsePositiveInt("0")).toBeNull();
    expect(parsePositiveInt("2.5")).toBeNull();
  });
});

describe("destination ids", () => {
  it("round-trips a site code through hex", () => {
    expect(destinationId("PRE-001")).toBe("5052452d303031");
    expect(destinationLabel("5052452d303031")).toBe("PRE-001");
  });

  it("shows non-printable ids as hex", () => {
    expect(destinationLabel("00ff")).toBe("0x00ff");
  });

  it("shortens long strings", () => {
    expect(shorten("abcdefghijklmnopqrstuvwxyz", 4, 3)).toBe("abcd…xyz");
    expect(shorten("short", 4, 3)).toBe("short");
  });
});
