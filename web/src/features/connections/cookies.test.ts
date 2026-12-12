import { describe, expect, it } from "vitest";
import { parseCookies } from "./cookies";

const fields = [
  { id: "sessionid", required: true },
  { id: "csrftoken", required: true },
  { id: "mid", required: false },
];

describe("parseCookies", () => {
  it.each([
    ["pairs with semicolons", "sessionid=abc; csrftoken=xyz"],
    ["pairs one per line", "sessionid=abc\ncsrftoken=xyz\n"],
    ["pairs with commas", "sessionid=abc, csrftoken=xyz"],
    ["a Cookie header", "Cookie: sessionid=abc; csrftoken=xyz"],
    ["a JSON object", '{"sessionid":"abc","csrftoken":"xyz"}'],
    ["a JSON list of cookies", '[{"name":"sessionid","value":"abc"},{"name":"csrftoken","value":"xyz"}]'],
    ["DevTools rows", "sessionid\tabc\t.example.com\t/\nrsftoken\tno\t\ncsrftoken\txyz\t.example.com\t/"],
    ["cURL with -b", "curl 'https://example.com/' -H 'accept: */*' -b 'sessionid=abc; csrftoken=xyz' --compressed"],
    ["cURL with a cookie header", `curl "https://example.com/" -H "Cookie: sessionid=abc; csrftoken=xyz" -H 'user-agent: x'`],
  ])("reads %s", (_name, text) => {
    expect(parseCookies(text, fields)).toEqual({ values: { sessionid: "abc", csrftoken: "xyz" }, missing: [], sameValue: false });
  });

  it("keeps only the declared cookies", () => {
    const { values } = parseCookies("sessionid=abc; csrftoken=xyz; tracking=1; user-agent=Mozilla", fields);
    expect(Object.keys(values).sort()).toEqual(["csrftoken", "sessionid"]);
  });

  it("lists missing required cookies, not optional ones", () => {
    expect(parseCookies("sessionid=abc", fields).missing).toEqual(["csrftoken"]);
    expect(parseCookies("", fields)).toEqual({ values: {}, missing: ["sessionid", "csrftoken"], sameValue: false });
  });

  it("flags one value copied into every cookie", () => {
    expect(parseCookies("sessionid=abc; csrftoken=abc", fields).sameValue).toBe(true);
    expect(parseCookies("sessionid=abc", fields).sameValue).toBe(false);
  });

  it("never produces a value with a line break or a NUL", () => {
    const hostile = '{"sessionid":"a\\r\\nX-Evil: 1","csrftoken":"ok\\u0000","mid":"fine"}';
    expect(parseCookies(hostile, fields).values).toEqual({ mid: "fine" });
  });

  it("cannot be poisoned through __proto__ or inherited names", () => {
    const parsed = parseCookies('{"__proto__":{"sessionid":"x"},"constructor":"y"}', [{ id: "constructor", required: false }, { id: "__proto__", required: false }]);
    expect(Object.getPrototypeOf(parsed.values)).toBe(Object.prototype);
    expect(parsed.values).toEqual({ constructor: "y" });
    expect(parseCookies("toString=1", [{ id: "toString", required: true }]).values).toEqual({ toString: "1" });
  });

  it("survives garbage, a huge paste and a cURL without cookies", () => {
    expect(parseCookies("curl https://example.com -H 'accept: */*'", fields).values).toEqual({});
    expect(parseCookies("}{][ \t\t=== ;;; ,,,", fields).values).toEqual({});
    expect(parseCookies("a=".repeat(500_000) + "sessionid=late", fields).values).toEqual({});
    const started = Date.now();
    parseCookies("curl '" + "-b ".repeat(50_000), fields);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("returns nothing when the step declares no cookies", () => {
    expect(parseCookies("sessionid=abc", []).values).toEqual({});
  });
});
