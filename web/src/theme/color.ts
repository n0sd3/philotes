// sRGB parsing, mixing and WCAG 2.x contrast, without a dependency.

type Rgb = [number, number, number];

export function parseHex(input: string): Rgb | null {
  const m = /^#?([\da-f]{3}|[\da-f]{6})$/i.exec(input.trim());
  if (!m) return null;
  const h = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join("") : m[1]!;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
}

function rgbOf(hex: string): Rgb {
  const rgb = parseHex(hex);
  if (!rgb) throw new Error(`not a hex colour: ${hex}`);
  return rgb;
}

const toHex = (rgb: number[]) =>
  "#" + rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");

const channel = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

export function luminance(hex: string): number {
  const [r, g, b] = rgbOf(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Mixes `a` toward `b` in sRGB (t = 0 → a, t = 1 → b). */
export function mix(a: string, b: string, t: number): string {
  const A = rgbOf(a);
  const B = rgbOf(b);
  return toHex(A.map((v, i) => v + (B[i]! - v) * t));
}

/** Lowers the HSL saturation by `amount` (0–1). */
export function desaturate(hex: string, amount: number): string {
  const [r, g, b] = rgbOf(hex).map((v) => v / 255) as Rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return toHex([r, g, b].map((v) => v * 255));
  const s = (d / (1 - Math.abs(2 * l - 1))) * (1 - amount);
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const seg = h / 60;
  const x = c * (1 - Math.abs((seg % 2) - 1));
  const rgb = seg < 1 ? [c, x, 0] : seg < 2 ? [x, c, 0] : seg < 3 ? [0, c, x] : seg < 4 ? [0, x, c] : seg < 5 ? [x, 0, c] : [c, 0, x];
  const m = l - c / 2;
  return toHex(rgb.map((v) => (v + m) * 255));
}
