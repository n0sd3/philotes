import type { AiCapabilityState, AiSettings } from "@philotes/shared";

const off = { available: false, model: null, reason: "off" as const };

export function settings(over: Partial<AiSettings> = {}): AiSettings {
  return {
    mode: "off",
    local: { models: { text: null, image: null, audio: null, embed: null }, build: "cpu" },
    external: null,
    capabilities: { text: off, image: off, audio: off, embed: off },
    ...over,
  };
}

export const usable = (model: string): AiCapabilityState => ({ available: true, model, reason: null });
