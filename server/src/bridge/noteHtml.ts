// The bridge sends a note as plain text plus formatting runs, never HTML. Philotes builds the HTML here, escaping
// every character of the text, then runs it through the mail sanitiser: no markup of the bridge ever reaches the
// screen, and the sanitiser stays the last barrier.
import { sanitizeMailHtml } from "../mail/sanitize.js";
import { BRIDGE_LIMITS } from "./client.js";
import { isObject } from "./shapes.js";

type Run = {
  length: number;
  style: number | null;
  indent: number;
  checked: boolean;
  start: number | null;
  quote: boolean;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  link: string | null;
};

const ATTACHMENT = "￼";
const SAFE_LINK = /^(https?:|mailto:|tel:)/i;
const int = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);

function readRun(raw: unknown): Run | null {
  if (!isObject(raw)) return null;
  const length = int(raw.length);
  if (length === null) return null;
  return {
    length,
    style: int(raw.style),
    indent: Math.min(int(raw.indent) ?? 0, 8),
    checked: raw.checked === true,
    start: int(raw.start),
    quote: raw.quote === true,
    bold: raw.bold === true,
    italic: raw.italic === true,
    underline: raw.underline === true,
    strike: raw.strike === true,
    link: typeof raw.link === "string" && raw.link.length <= 2048 ? raw.link : null,
  };
}

/** The runs, only when they are readable and cover the text exactly; otherwise null (plain text). */
function readRuns(raw: unknown, body: string): Run[] | null {
  if (!Array.isArray(raw) || raw.length > BRIDGE_LIMITS.noteHtmlMaxRuns) return null;
  const runs: Run[] = [];
  let total = 0;
  for (const item of raw) {
    const run = readRun(item);
    if (!run) return null;
    total += run.length;
    runs.push(run);
  }
  return total === body.length ? runs : null;
}

const escapeText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttr = (s: string) => escapeText(s).replace(/"/g, "&quot;");

type Line = { html: string; style: number | null; indent: number; quote: boolean; checked: boolean; start: number | null };

/** Splits the text into lines (a final `\n` ends the last line; it opens no new one). */
function lineRanges(body: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let from = 0;
  for (;;) {
    const at = body.indexOf("\n", from);
    if (at === -1) {
      if (from < body.length || ranges.length === 0) ranges.push([from, body.length]);
      return ranges;
    }
    ranges.push([from, at]);
    from = at + 1;
    if (from === body.length) return ranges;
  }
}

export function noteHtml(body: string, rawRuns: unknown): { html: string; attachmentCount: number; truncated: boolean } {
  const runs = readRuns(rawRuns, body);
  let attachmentCount = 0;
  // Run index by unit: runs are walked once, in order.
  const runOf: Run[] = runs ? new Array<Run>(body.length) : [];
  if (runs) {
    let at = 0;
    for (const run of runs) for (let i = 0; i < run.length; i++) runOf[at++] = run;
  }

  const inline = (from: number, to: number): string => {
    let out = "";
    let i = from;
    while (i < to) {
      const run = runs ? runOf[i] : undefined;
      let j = i + 1;
      while (j < to && (!runs || runOf[j] === run)) j++;
      let piece = "";
      for (const ch of body.slice(i, j)) {
        if (ch === ATTACHMENT) {
          attachmentCount += 1;
          piece += "📎";
        } else piece += escapeText(ch);
      }
      if (run) {
        if (run.bold) piece = `<strong>${piece}</strong>`;
        if (run.italic) piece = `<em>${piece}</em>`;
        if (run.underline) piece = `<u>${piece}</u>`;
        if (run.strike) piece = `<s>${piece}</s>`;
        if (run.link && SAFE_LINK.test(run.link.trim())) piece = `<a href="${escapeAttr(run.link.trim())}">${piece}</a>`;
      }
      out += piece;
      i = j;
    }
    return out;
  };

  const lines: Line[] = lineRanges(body).map(([from, to]) => {
    // A line's paragraph setting is the one of the run that covers its last unit (its `\n`, or its last character).
    const last = to < body.length ? to : to - 1;
    const run = runs && last >= from ? runOf[last] : undefined;
    return {
      html: inline(from, to),
      style: run?.style ?? null,
      indent: run?.indent ?? 0,
      quote: run?.quote ?? false,
      checked: run?.checked ?? false,
      start: run?.start ?? null,
    };
  });

  let html = "";
  let inQuote = false;
  let inPre = false;
  // Numbered lines: the next number at each indent; any other line ends every sequence.
  const numbers = new Map<number, number>();
  for (const line of lines) {
    const pre = line.style === 4;
    if (inPre && (!pre || line.quote !== inQuote)) {
      html += "</pre>";
      inPre = false;
    }
    if (line.quote !== inQuote) {
      html += line.quote ? "<blockquote>" : "</blockquote>";
      inQuote = line.quote;
    }
    if (pre) {
      html += inPre ? `\n${line.html}` : `<pre>${line.html}`;
      inPre = true;
      numbers.clear();
      continue;
    }
    const margin = line.indent > 0 ? ` style="margin: 0 0 0 ${24 * line.indent}px"` : "";
    const content = line.html || "<br>";
    if (line.style === 102) {
      for (const depth of [...numbers.keys()]) if (depth > line.indent) numbers.delete(depth);
      const n = numbers.get(line.indent) ?? line.start ?? 1;
      numbers.set(line.indent, n + 1);
      html += `<div${margin}>${n}. ${line.html}</div>`;
      continue;
    }
    numbers.clear();
    if (line.style === 0) html += `<h1${margin}>${content}</h1>`;
    else if (line.style === 1) html += `<h2${margin}>${content}</h2>`;
    else if (line.style === 2) html += `<h3${margin}>${content}</h3>`;
    else if (line.style === 100) html += `<div${margin}>• ${line.html}</div>`;
    else if (line.style === 101) html += `<div${margin}>– ${line.html}</div>`;
    else if (line.style === 103) html += `<div${margin}>${line.checked ? "☑" : "☐"} ${line.html}</div>`;
    else html += `<div${margin}>${content}</div>`;
  }
  if (inPre) html += "</pre>";
  if (inQuote) html += "</blockquote>";

  const sanitized = sanitizeMailHtml(html);
  return { html: sanitized.html, attachmentCount, truncated: sanitized.truncated };
}
