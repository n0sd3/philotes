import type { ComponentItem, ComponentsAnswer } from "@philotes/shared";

export function item(over: Partial<ComponentItem> & Pick<ComponentItem, "id">): ComponentItem {
  return {
    kind: "runtime",
    group: "ai",
    version: "1.0",
    licences: [{ name: "MIT", url: "https://example.com/mit", packages: [] }],
    size: 50_000_000,
    needs: [],
    neededBy: [],
    untested: false,
    state: "not_installed",
    unavailableReason: null,
    progress: null,
    failure: null,
    process: null,
    ai: null,
    bridgeLink: null,
    ...over,
  };
}

export const answer = (items: ComponentItem[], freeBytes: number | null = 10_000_000_000): ComponentsAnswer => ({ platform: "linux-x64", freeBytes, items });
