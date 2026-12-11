// Low-level vCard text handling (RFC 6350 / RFC 2426): unfolding, content lines, parameters, escapes.
// Pure functions, no I/O.

export type VCardProperty = {
  /** `item1` in `item1.TEL`; lower-cased, empty when the property is not grouped. */
  group: string;
  /** Upper-cased property name. */
  name: string;
  /** Parameter name (upper-cased) to its values (comma-split, quotes removed). A bare `WORK` becomes `TYPE=work`. */
  params: Map<string, string[]>;
  /** Raw value, still escaped: structured values are split before unescaping. */
  raw: string;
};

/** Splits a file into logical lines: BOM removed, CRLF/LF/CR accepted, folded lines joined. */
export function unfold(text: string): string[] {
  const physical = text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  const lines: string[] = [];
  for (const line of physical) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && lines.length > 0) lines[lines.length - 1] += line.slice(1);
    else lines.push(line);
  }
  return lines.filter((line) => line.length > 0);
}

/** Index of the first colon outside double quotes (a parameter value may contain one), or -1. */
function colonOutsideQuotes(text: string): number {
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') quoted = !quoted;
    else if (!quoted && text[i] === ":") return i;
  }
  return -1;
}

function splitOutsideQuotes(text: string, separator: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') quoted = !quoted;
    else if (!quoted && text[i] === separator) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** Parses `[group.]NAME[;param...]:value`; null when the line has no colon or no name. */
export function parseProperty(line: string): VCardProperty | null {
  const colon = colonOutsideQuotes(line);
  if (colon <= 0) return null;
  const head = splitOutsideQuotes(line.slice(0, colon), ";");
  const [nameWithGroup = "", ...rawParams] = head;
  const dot = nameWithGroup.indexOf(".");
  const group = dot === -1 ? "" : nameWithGroup.slice(0, dot).toLowerCase();
  const name = (dot === -1 ? nameWithGroup : nameWithGroup.slice(dot + 1)).trim().toUpperCase();
  if (!name) return null;
  const params = new Map<string, string[]>();
  for (const param of rawParams) {
    const eq = param.indexOf("=");
    const key = (eq === -1 ? "TYPE" : param.slice(0, eq)).trim().toUpperCase();
    const value = eq === -1 ? param : param.slice(eq + 1);
    const values = (key === "TYPE" ? value.replace(/"/g, "").split(",") : splitOutsideQuotes(value, ","))
      .map((v) => v.trim().replace(/^"(.*)"$/, "$1"))
      .filter(Boolean);
    // Appended in place: copying the list for every parameter is quadratic on a crafted line.
    const list = params.get(key) ?? [];
    params.set(key, list);
    for (const v of values) list.push(key === "TYPE" ? v.toLowerCase() : v);
  }
  return { group, name, params, raw: line.slice(colon + 1) };
}

/** Splits at `separator` where it is not escaped with a backslash; the parts stay escaped. */
export function splitUnescaped(raw: string, separator: ";" | ","): string[] {
  const parts: string[] = [];
  let current = "";
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]!;
    if (c === "\\" && i + 1 < raw.length) {
      current += c + raw[++i];
    } else if (c === separator) {
      parts.push(current);
      current = "";
    } else {
      current += c;
    }
  }
  parts.push(current);
  return parts;
}

/** Undoes `\n`, `\,`, `\;` and `\\`; any other escaped character stands for itself. */
export function unescapeText(raw: string): string {
  return raw.replace(/\\(.)/gs, (_match, c: string) => (c === "n" || c === "N" ? "\n" : c));
}

/** Escapes a text value for writing. */
export function escapeText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,");
}

/** Folds a content line at 75 octets (continuation lines start with one space); never splits a character. */
export function foldLine(line: string): string {
  const parts: string[] = [];
  let current = "";
  let octets = 0;
  let limit = 75;
  for (const char of line) {
    const size = Buffer.byteLength(char);
    if (octets + size > limit) {
      parts.push(current);
      current = "";
      octets = 0;
      limit = 74; // the leading space of a continuation line counts
    }
    current += char;
    octets += size;
  }
  parts.push(current);
  return parts.join("\r\n ");
}
