// The brand colour, adjusted per mode so that it always keeps its contrast:
// text on a contained fill ≥ 4.5:1, brand as text/icon ≥ 4.5:1 on canvas, surface and subtle,
// focus ring ≥ 3:1, brand text on the selected tint ≥ 4.5:1, and the brand as a control shape (checked box, switch
// track, icon-only primary button) ≥ 3:1 on every surface. The hue is kept; only lightness moves.
import { contrast, desaturate, mix } from "./color";

const WHITE = "#ffffff";
const INK = "#181818";

export type Brand = {
  main: string;
  hover: string;
  active: string;
  contrastText: string;
  text: string;
  focus: string;
  control: string;
  tint: string;
};

/** Moves `start` toward `toward` in 1 % steps until `ok` holds. */
function walk(start: string, toward: string, ok: (c: string) => boolean): string {
  for (let t = 0; t <= 1.0001; t += 0.01) {
    const c = mix(start, toward, Math.min(t, 1));
    if (ok(c)) return c;
  }
  return toward;
}

const minContrast = (c: string, bgs: string[]) => Math.min(...bgs.map((b) => contrast(c, b)));

export function deriveBrand(
  input: string,
  mode: "light" | "dark",
  bg: { canvas: string; surface: string; subtle: string; raised: string },
): Brand {
  const base = mode === "dark" ? desaturate(input, 0.2) : input;
  const bgs = [bg.canvas, bg.surface, bg.subtle];

  // shortcut: the fill keeps the brand as is (the fixed brand passes 4.5:1 with white in both modes, pinned by
  // theme.test.ts); a lighter brand would need the fill walked toward black first.
  const main = base;
  const contrastText = contrast(base, WHITE) >= contrast(base, INK) ? WHITE : INK;
  const fillOk = (c: string) => contrast(c, contrastText) >= 4.5;
  const towardStrong = contrastText === WHITE ? "#000000" : WHITE;
  const hover = walk(mix(main, towardStrong, 0.1), towardStrong, fillOk);
  const active = walk(mix(main, towardStrong, 0.18), towardStrong, fillOk);

  const textTarget = mode === "light" ? "#000000" : WHITE;
  const tintOf = (c: string) => mix(bg.surface, c, mode === "light" ? 0.1 : 0.18);
  const text = walk(base, textTarget, (c) => minContrast(c, bgs) >= 4.5 && contrast(c, tintOf(c)) >= 4.5);
  const focus = walk(text, textTarget, (c) => minContrast(c, bgs) >= 3);
  // Dialogs and menus are raised: a checked box there must stand out as much as on the page.
  const control = walk(base, textTarget, (c) => minContrast(c, [...bgs, bg.raised]) >= 3);

  return { main, hover, active, contrastText, text, focus, control, tint: tintOf(text) };
}
