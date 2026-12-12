import { describe, expect, it } from "vitest";

import { en } from "@/i18n/en";

import { NoCollateralError } from "./collateral";
import { describeError, isDeclined } from "./errors";

describe("isDeclined", () => {
  it("recognises a cancel in the wallet", () => {
    expect(isDeclined({ code: 2, info: "User declined to sign the transaction" })).toBe(true);
    expect(isDeclined(new Error("user declined sign tx"))).toBe(true);
    expect(isDeclined(new Error("the signer failed", { cause: { code: 2, info: "declined" } }))).toBe(true);
  });

  it("does not take a failure for a cancel", () => {
    expect(isDeclined(new Error("456693 lovelace are missing"))).toBe(false);
    expect(isDeclined(new Error("script evaluation failed"))).toBe(false);
  });
});

describe("describeError", () => {
  it("explains a missing collateral", () => {
    expect(describeError(new NoCollateralError(), en)).toBe(en.collateral.missingBody);
  });

  it("explains missing funds", () => {
    expect(describeError(new Error("456693 lovelace are missing"), en)).toBe(en.errors.funds);
  });
});
