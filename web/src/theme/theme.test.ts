import { describe, expect, it } from "vitest";
import { contrast } from "./color";
import { createAppTheme, SM_DOWN } from "./createTheme";
import tokens from "./tokens.json";

describe.each(["light", "dark"] as const)("%s theme", (mode) => {
  const theme = createAppTheme(mode);
  const { palette } = theme;
  const surfaces = [palette.background.default, palette.background.paper, tokens.semantic[mode].bg.subtle];

  it("keeps text readable on every surface (4.5:1)", () => {
    for (const bg of surfaces) {
      expect(contrast(palette.text.primary, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(palette.text.secondary, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(palette.brand.text, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(palette.error.main, bg)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(palette.brand.text, palette.brand.tint)).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps the brand fill, its hover and the focus ring in contrast", () => {
    expect(contrast(palette.primary.contrastText, palette.primary.main)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.primary.contrastText, palette.primary.light)).toBeGreaterThanOrEqual(4.5);
    for (const bg of surfaces) expect(contrast(palette.brand.focus, bg)).toBeGreaterThanOrEqual(3);
  });

  it("sizes controls: 40px fields and buttons, 44px targets below 600px", () => {
    const baseline = theme.components?.MuiCssBaseline?.styleOverrides as Record<string, Record<string, unknown>>;
    expect(baseline[":root"]).toEqual({ "--ph-field-h": "2.5rem" });
    expect(baseline[SM_DOWN]).toEqual({ ":root": { "--ph-field-h": "2.75rem" } });
    const button = theme.components?.MuiButton?.styleOverrides as Record<string, Record<string, unknown>>;
    expect(button.sizeMedium?.minHeight).toBe("40px");
    expect((button.root?.[SM_DOWN] as Record<string, unknown>).minHeight).toBe("44px");
    const iconButton = theme.components?.MuiIconButton?.styleOverrides as Record<string, Record<string, unknown>>;
    expect(iconButton.root?.[SM_DOWN]).toEqual({ minWidth: "44px", minHeight: "44px" });
  });
});

it("keeps the top bar's dark palette readable", () => {
  const bar = createAppTheme("dark").palette;
  expect(contrast(bar.text.secondary, bar.background.default)).toBeGreaterThanOrEqual(4.5);
});
