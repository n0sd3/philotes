// WhatsApp-style text: *bold*, _italic_, ~strike~, `code`, ```monospace block``` and clickable web links.
// Everything is rendered as React text nodes, so no message text is ever parsed as HTML.
import { Box, Link } from "@mui/material";
import type { ReactNode } from "react";

const LINK = /https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'*_~]/g;
// A marker opens after the start, a space or an opening bracket, hugs non-space text and closes before the end,
// a space or punctuation, as WhatsApp does: "2*3*4" stays plain. The text is a contact's: the scan is linear and
// nesting is capped, so a hostile 64 KB line cannot hang or overflow the stack.
const MARKERS = new Set(["*", "_", "~", "`"]);
const OPENS_AFTER = /[\s([{"']/;
const CLOSES_BEFORE = /[\s.,!?;:)\]}"']/;
const SPACE = /\s/;
const MAX_DEPTH = 3;

function styled(marker: string, content: ReactNode[], key: string): ReactNode {
  if (marker === "*") return <strong key={key}>{content}</strong>;
  if (marker === "_") return <em key={key}>{content}</em>;
  if (marker === "~") return <s key={key}>{content}</s>;
  return (
    <Box component="code" key={key} sx={{ fontFamily: "monospace" }}>
      {content}
    </Box>
  );
}

function inline(text: string, key: string, depth = 0): ReactNode[] {
  if (depth > MAX_DEPTH) return links(text, key);
  // next[m][i]: the first position ≥ i where marker m can close (-1: none), so each opener finds its closer at once.
  const closerAt = (j: number) => j > 0 && !SPACE.test(text[j - 1]!) && (j + 1 === text.length || CLOSES_BEFORE.test(text[j + 1]!));
  const next: Record<string, Int32Array> = {};
  for (const marker of MARKERS) {
    const table = new Int32Array(text.length + 1).fill(-1);
    for (let j = text.length - 1; j >= 0; j--) table[j] = text[j] === marker && closerAt(j) ? j : table[j + 1]!;
    next[marker] = table;
  }
  const out: ReactNode[] = [];
  let plain = 0;
  let n = 0;
  for (let i = 0; i + 2 < text.length; i++) {
    const marker = text[i]!;
    if (!MARKERS.has(marker) || (i > 0 && !OPENS_AFTER.test(text[i - 1]!)) || SPACE.test(text[i + 1]!)) continue;
    const close = next[marker]![i + 2]!;
    if (close < 0) continue;
    const inner = text.slice(i + 1, close);
    out.push(...links(text.slice(plain, i), `${key}b${n}`));
    out.push(styled(marker, marker === "`" ? [inner] : inline(inner, `${key}i${n}`, depth + 1), `${key}m${n}`));
    n++;
    plain = close + 1;
    i = close;
  }
  out.push(...links(text.slice(plain), `${key}b${n}`));
  return out;
}

function links(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(LINK)) {
    if (match.index > last) out.push(text.slice(last, match.index));
    out.push(
      <Link key={`${key}l${match.index}`} href={match[0]} target="_blank" rel="noopener noreferrer" sx={{ color: "brand.text", overflowWrap: "anywhere" }}>
        {match[0]}
      </Link>,
    );
    last = match.index + match[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** The nodes of a message text; line breaks are kept by the bubble's `white-space: pre-wrap`. */
export function renderMarkup(text: string): ReactNode[] {
  return text.split(/```([\s\S]+?)```/).flatMap<ReactNode>((part, index) =>
    index % 2 === 1
      ? [
          <Box component="code" key={`c${index}`} sx={{ fontFamily: "monospace", display: "block" }}>
            {part}
          </Box>,
        ]
      : part.split("\n").flatMap((line, n) => [...(n > 0 ? ["\n"] : []), ...inline(line, `${index}.${n}`)]),
  );
}
