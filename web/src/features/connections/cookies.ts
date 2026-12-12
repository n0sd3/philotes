import type { ConnectionLoginCookie } from "@philotes/shared";

// What people paste when a bridge asks for browser cookies: "name=value" pairs, a JSON object, rows copied from the
// DevTools cookie table or a whole "Copy as cURL". Only the cookies the step declares leave this file: a cURL pasted
// whole carries user agents and other headers that must never reach the bridge, and a value with a line break could
// forge a header there.

/** Longer pastes are cut: nothing legitimate is this big, and the regexes below stay cheap. */
const MAX_PASTE = 200_000;

const cookieHeaderFromCurl = (text: string): string =>
  (/(?:-b|--cookie)\s+(['"])([\s\S]*?)\1/.exec(text) ?? /-H\s+(['"])cookie:\s*([\s\S]*?)\1/i.exec(text))?.[2] ?? "";

const usable = (value: unknown): value is string => typeof value === "string" && value !== "" && !/[\r\n\0]/.test(value);

function fromJson(text: string): Map<string, string> | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof json !== "object" || json === null) return null;
  const found = new Map<string, string>();
  // An exported list of cookies ([{name, value}]) is a JSON array.
  const entries: [string, unknown][] = Array.isArray(json)
    ? json.map((item: unknown) => (typeof item === "object" && item !== null ? [String((item as { name?: unknown }).name ?? ""), (item as { value?: unknown }).value] : ["", undefined]))
    : Object.entries(json);
  for (const [name, value] of entries) {
    const clean = typeof value === "number" ? String(value) : value;
    if (name && usable(clean)) found.set(name, clean);
  }
  return found;
}

function fromText(text: string): Map<string, string> {
  const found = new Map<string, string>();
  // A row of the DevTools table: "name<TAB>value<TAB>domain…".
  for (const line of text.split(/\r?\n/)) {
    const columns = line.split("\t");
    const name = columns[0]?.trim() ?? "";
    const value = columns[1]?.trim();
    if (columns.length > 1 && name && !name.includes("=") && usable(value)) found.set(name, value);
  }
  if (found.size > 0) return found;
  // Pairs separated by ; , spaces or lines (a cookie value holds none of them unless it is encoded).
  for (const pair of text.replace(/^cookie:\s*/i, "").split(/[;\s]+|,(?=\s*[\w.-]+=)/)) {
    const at = pair.indexOf("=");
    const name = at > 0 ? pair.slice(0, at).trim() : "";
    const value = pair.slice(at + 1).trim();
    if (name && usable(value)) found.set(name, value);
  }
  return found;
}

export type ParsedCookies = {
  /** Only the declared cookies that were found. */
  values: Record<string, string>;
  /** Required cookies with no value. */
  missing: string[];
  /** Several values, all identical: one cell was copied over and over. */
  sameValue: boolean;
};

export function parseCookies(text: string, fields: readonly ConnectionLoginCookie[]): ParsedCookies {
  let source = text.slice(0, MAX_PASTE).trim();
  if (/^curl[\s(]/i.test(source)) source = cookieHeaderFromCurl(source).trim();
  const found = source ? (fromJson(source) ?? fromText(source)) : new Map<string, string>();
  const values: Record<string, string> = {};
  for (const { id } of fields) {
    const value = found.get(id);
    if (value !== undefined) Object.defineProperty(values, id, { value, enumerable: true, writable: true, configurable: true });
  }
  const all = Object.values(values);
  return {
    values,
    missing: fields.filter((f) => f.required && !Object.hasOwn(values, f.id)).map((f) => f.id),
    sameValue: all.length > 1 && all.every((v) => v === all[0]),
  };
}
