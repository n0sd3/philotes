import { describe, expect, it } from "vitest";
import { createAuthGate } from "./authGate.js";

const MIN = 60_000;

function gateAt() {
  let now = 0;
  const gate = createAuthGate(() => now);
  return { gate, at: (ms: number) => (now = ms) };
}

describe("auth-failure gate", () => {
  it("confirms only 3 refusals with the same secret spread over at least 10 minutes", () => {
    const { gate, at } = gateAt();
    at(0);
    expect(gate.recordFailure("a", "s1")).toBe(false);
    at(5 * MIN);
    expect(gate.recordFailure("a", "s1")).toBe(false);
    at(9 * MIN);
    expect(gate.recordFailure("a", "s1")).toBe(false);
    at(10 * MIN);
    expect(gate.recordFailure("a", "s1")).toBe(true);
  });

  it("three quick refusals are not enough", () => {
    const { gate, at } = gateAt();
    for (const t of [0, 1000, 2000, 3000]) {
      at(t);
      expect(gate.recordFailure("a", "s1")).toBe(false);
    }
  });

  it("an accepted login clears the count", () => {
    const { gate, at } = gateAt();
    at(0);
    gate.recordFailure("a", "s1");
    at(5 * MIN);
    gate.recordFailure("a", "s1");
    gate.recordSuccess("a", "s1");
    at(11 * MIN);
    expect(gate.recordFailure("a", "s1")).toBe(false);
  });

  it("a refusal with another secret starts over", () => {
    const { gate, at } = gateAt();
    at(0);
    gate.recordFailure("a", "s1");
    at(5 * MIN);
    gate.recordFailure("a", "s1");
    at(11 * MIN);
    expect(gate.recordFailure("a", "s2")).toBe(false);
  });

  it("a refusal more than 60 minutes after the previous one starts a new count", () => {
    const { gate, at } = gateAt();
    at(0);
    gate.recordFailure("a", "s1");
    at(5 * MIN);
    gate.recordFailure("a", "s1");
    at(66 * MIN);
    expect(gate.recordFailure("a", "s1")).toBe(false);
  });

  it("accounts are counted apart, and forget drops one", () => {
    const { gate, at } = gateAt();
    at(0);
    gate.recordFailure("a", "s");
    gate.recordFailure("b", "s");
    at(5 * MIN);
    gate.recordFailure("a", "s");
    gate.recordFailure("b", "s");
    gate.forget("a");
    at(10 * MIN);
    expect(gate.recordFailure("a", "s")).toBe(false);
    expect(gate.recordFailure("b", "s")).toBe(true);
  });
});
