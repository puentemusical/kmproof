import { describe, expect, it } from "vitest";

import { keyHashOf } from "./keys";

const FUNDER = "addr_test1qzansucpxs762svurprzv5053h3ysnq2mhssfuxt37fml7asja4cay88aje506nryulsvf6ketp72lf8752s6fqqgcjqk298gr";
const FUNDER_KEY = "bb387301343da5419c18462651f48de2484c0adde104f0cb8f93bffb";

describe("keyHashOf", () => {
  it("reads the payment key of a preprod address", () => {
    expect(keyHashOf(FUNDER)).toBe(FUNDER_KEY);
    expect(keyHashOf(`  ${FUNDER} `)).toBe(FUNDER_KEY);
  });

  it("accepts a bare key hash", () => {
    expect(keyHashOf(FUNDER_KEY.toUpperCase())).toBe(FUNDER_KEY);
  });

  it("refuses script addresses and junk", () => {
    expect(keyHashOf("addr_test1wqh7afwykn744nccat4a83jct4ueas4eesan0qy82ph2rfcwpdp6j")).toBeNull();
    expect(keyHashOf("hello")).toBeNull();
    expect(keyHashOf("")).toBeNull();
  });
});
