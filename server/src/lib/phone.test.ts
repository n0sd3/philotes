import { describe, expect, it } from "vitest";
import { phoneDigits, phoneMatchVariants } from "./phone.js";

describe("phoneMatchVariants", () => {
  it("matches Brazilian mobiles with and without the ninth digit and the country code", () => {
    expect(phoneMatchVariants("5511990000001").sort()).toEqual(["11990000001", "1190000001", "551190000001", "5511990000001"].sort());
    expect(phoneMatchVariants("551180000001")).toEqual(expect.arrayContaining(["5511980000001", "11980000001", "1180000001"]));
    expect(phoneMatchVariants(phoneDigits("(11) 98000-0001")!)).toContain("551180000001");
  });

  it("leaves landlines and foreign numbers alone", () => {
    expect(phoneMatchVariants("551130000001")).toEqual(["551130000001", "1130000001"]);
    expect(phoneMatchVariants("14155550100")).toEqual(["14155550100"]);
  });
});
