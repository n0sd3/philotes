// A small XML reader for WebDAV answers, and the 207 Multi-Status on top of it. The DAV server is untrusted input:
// - linear time, one pass (every index is consumed once);
// - namespaces resolved (prefixes, default namespace, inline redeclaration); an unbound prefix is an error;
// - only the five predefined entities and valid numeric character references; DOCTYPE and ENTITY are refused
//   (no entity expansion, no XXE);
// - the limits (length, depth, nodes) throw: a partial result is never returned, because "did not arrive" must
//   never read as "deleted". The one exception is a body cut at its END (`tolerateTruncation`): what closed is
//   kept and what stayed open is marked `truncated`, so the caller can drop it and know the answer is incomplete.
import { DavError } from "./http.js";
import { ICLOUD_LIMITS } from "./providers.js";

export class XmlError extends Error {
  constructor(readonly reason: "malformed" | "unbound_prefix" | "unknown_entity" | "invalid_char" | "doctype_forbidden" | "too_large" | "too_deep" | "too_many_nodes") {
    super(`XML ${reason}`);
    this.name = "XmlError";
  }
}

export type XmlElement = {
  /** Namespace URI ("" when none). */
  ns: string;
  /** Local name, without prefix. */
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  /** The element's own text (text and CDATA in order, without its children's). */
  text: string;
  /** The body ended before this element closed. */
  truncated?: true;
};

export type XmlLimits = { maxLength?: number; maxDepth?: number; maxNodes?: number; tolerateTruncation?: boolean };

// Control characters forbidden in XML 1.0 (below 0x20 except TAB, LF, CR) and the non-characters FFFE/FFFF.
// eslint-disable-next-line no-control-regex
const INVALID_RAW_CHAR = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/;
const NAME_START = /[A-Za-z_:]/;
const NAME_REST = /^[A-Za-z0-9_:.\-·À-�]*$/;
const PREDEFINED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

const isXmlCodePoint = (code: number) =>
  code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff);

function decodeEntities(raw: string): string {
  let amp = raw.indexOf("&");
  if (amp === -1) return raw;
  const parts: string[] = [];
  let last = 0;
  while (amp !== -1) {
    parts.push(raw.slice(last, amp));
    // A legitimate reference is short: without a ";" nearby it is malformed (and the search never scans the rest).
    let semi = -1;
    const limit = Math.min(raw.length, amp + 12);
    for (let i = amp + 1; i < limit; i++) {
      if (raw.charCodeAt(i) === 59) {
        semi = i;
        break;
      }
    }
    if (semi === -1) throw new XmlError("malformed");
    const body = raw.slice(amp + 1, semi);
    if (body.startsWith("#")) {
      const hex = body[1] === "x";
      const digits = body.slice(hex ? 2 : 1);
      if (!(hex ? /^[0-9A-Fa-f]+$/ : /^[0-9]+$/).test(digits)) throw new XmlError("malformed");
      const code = Number.parseInt(digits, hex ? 16 : 10);
      if (!isXmlCodePoint(code)) throw new XmlError("invalid_char");
      parts.push(String.fromCodePoint(code));
    } else if (Object.hasOwn(PREDEFINED, body)) {
      parts.push(PREDEFINED[body]!);
    } else {
      throw new XmlError(/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(body) ? "unknown_entity" : "malformed");
    }
    last = semi + 1;
    amp = raw.indexOf("&", last);
  }
  parts.push(raw.slice(last));
  return parts.join("");
}

function assertRawText(text: string): void {
  if (INVALID_RAW_CHAR.test(text)) throw new XmlError("invalid_char");
}

type Scope = { parent: Scope | null; prefixes: Map<string, string>; defaultNs: string | null };

function resolvePrefix(scope: Scope | null, prefix: string): string | null {
  for (let s = scope; s; s = s.parent) {
    const found = s.prefixes.get(prefix);
    if (found !== undefined) return found;
  }
  return null;
}

function resolveDefault(scope: Scope | null): string {
  for (let s = scope; s; s = s.parent) if (s.defaultNs !== null) return s.defaultNs;
  return "";
}

type Frame = { element: XmlElement; qname: string; scope: Scope; textParts: string[] };

/** The input ended inside a construct: with `tolerateTruncation` the reading stops, keeping what closed. */
class UnexpectedEnd extends XmlError {
  constructor() {
    super("malformed");
  }
}

const isSpace = (code: number) => code === 32 || code === 9 || code === 10 || code === 13;
const validName = (name: string) => name.length > 0 && NAME_START.test(name[0]!) && NAME_REST.test(name);

/** One pass over `input`; returns the root element. */
export function parseXml(input: string, limits: XmlLimits = {}): XmlElement {
  const maxLength = limits.maxLength ?? ICLOUD_LIMITS.responseMaxBytes;
  const maxDepth = limits.maxDepth ?? ICLOUD_LIMITS.xmlMaxDepth;
  const maxNodes = limits.maxNodes ?? ICLOUD_LIMITS.xmlMaxNodes;
  const tolerate = limits.tolerateTruncation === true;
  if (input.length > maxLength) throw new XmlError("too_large");

  const length = input.length;
  let pos = input.charCodeAt(0) === 0xfeff ? 1 : 0;
  const stack: Frame[] = [];
  let root: XmlElement | null = null;
  let nodes = 0;
  const closeFrame = () => {
    const frame = stack.pop()!;
    frame.element.text = frame.textParts.join("");
  };

  try {
    while (pos < length) {
      const lt = input.indexOf("<", pos);
      if (lt === -1) {
        if (stack.length && tolerate) throw new UnexpectedEnd();
        if (stack.length || input.slice(pos).trim() !== "") throw new XmlError("malformed");
        break;
      }
      if (lt > pos) {
        const raw = input.slice(pos, lt);
        if (stack.length === 0) {
          if (raw.trim() !== "") throw new XmlError("malformed");
        } else {
          assertRawText(raw);
          stack[stack.length - 1]!.textParts.push(decodeEntities(raw));
        }
      }
      pos = lt;

      if (input.startsWith("<!--", pos)) {
        const end = input.indexOf("-->", pos + 4);
        if (end === -1) throw new UnexpectedEnd();
        pos = end + 3;
      } else if (input.startsWith("<![CDATA[", pos)) {
        if (!stack.length) throw new XmlError("malformed");
        const end = input.indexOf("]]>", pos + 9);
        if (end === -1) throw new UnexpectedEnd();
        const data = input.slice(pos + 9, end);
        assertRawText(data);
        stack[stack.length - 1]!.textParts.push(data);
        pos = end + 3;
      } else if (input.startsWith("<?", pos)) {
        const end = input.indexOf("?>", pos + 2);
        if (end === -1) throw new UnexpectedEnd();
        pos = end + 2;
      } else if (input.startsWith("<!", pos)) {
        if (/^<!(DOCTYPE|ENTITY|ELEMENT|ATTLIST|NOTATION)/.test(input.slice(pos, pos + 12))) throw new XmlError("doctype_forbidden");
        throw new XmlError("malformed");
      } else if (input.charCodeAt(pos + 1) === 47) {
        const gt = input.indexOf(">", pos + 2);
        if (gt === -1) throw new UnexpectedEnd();
        if (!stack.length) throw new XmlError("malformed");
        if (input.slice(pos + 2, gt).trim() !== stack[stack.length - 1]!.qname) throw new XmlError("malformed");
        closeFrame();
        pos = gt + 1;
      } else {
        let cursor = pos + 1;
        while (cursor < length && !isSpace(input.charCodeAt(cursor)) && input.charCodeAt(cursor) !== 47 && input.charCodeAt(cursor) !== 62) cursor++;
        const qname = input.slice(pos + 1, cursor);
        if (!validName(qname)) {
          if (cursor >= length) throw new UnexpectedEnd();
          throw new XmlError("malformed");
        }
        const rawAttrs: Array<[string, string]> = [];
        const seen = new Set<string>();
        let selfClosing = false;
        let closed = false;
        while (cursor < length) {
          while (cursor < length && isSpace(input.charCodeAt(cursor))) cursor++;
          const code = input.charCodeAt(cursor);
          if (code === 62) {
            cursor++;
            closed = true;
            break;
          }
          if (code === 47) {
            if (cursor + 1 >= length) throw new UnexpectedEnd();
            if (input.charCodeAt(cursor + 1) !== 62) throw new XmlError("malformed");
            cursor += 2;
            selfClosing = true;
            closed = true;
            break;
          }
          const nameStart = cursor;
          while (cursor < length && !isSpace(input.charCodeAt(cursor)) && ![61, 62, 47, 60].includes(input.charCodeAt(cursor))) cursor++;
          const attrName = input.slice(nameStart, cursor);
          if (!validName(attrName) || seen.has(attrName)) throw new XmlError("malformed");
          seen.add(attrName);
          while (cursor < length && isSpace(input.charCodeAt(cursor))) cursor++;
          if (cursor >= length) throw new UnexpectedEnd();
          if (input.charCodeAt(cursor) !== 61) throw new XmlError("malformed");
          cursor++;
          while (cursor < length && isSpace(input.charCodeAt(cursor))) cursor++;
          if (cursor >= length) throw new UnexpectedEnd();
          const quote = input.charCodeAt(cursor);
          if (quote !== 34 && quote !== 39) throw new XmlError("malformed");
          const valueEnd = input.indexOf(input[cursor]!, cursor + 1);
          if (valueEnd === -1) throw new UnexpectedEnd();
          const rawValue = input.slice(cursor + 1, valueEnd);
          if (rawValue.includes("<")) throw new XmlError("malformed");
          assertRawText(rawValue);
          rawAttrs.push([attrName, decodeEntities(rawValue)]);
          cursor = valueEnd + 1;
        }
        if (!closed) throw new UnexpectedEnd();
        pos = cursor;

        if (root && !stack.length) throw new XmlError("malformed");
        if (++nodes > maxNodes) throw new XmlError("too_many_nodes");
        if (stack.length + 1 > maxDepth) throw new XmlError("too_deep");

        const scope: Scope = { parent: stack.length ? stack[stack.length - 1]!.scope : null, prefixes: new Map(), defaultNs: null };
        const attrs: Record<string, string> = {};
        for (const [name, value] of rawAttrs) {
          if (name === "xmlns") scope.defaultNs = value;
          else if (name.startsWith("xmlns:")) {
            if (value === "") throw new XmlError("malformed");
            scope.prefixes.set(name.slice(6), value);
          } else attrs[name] = value;
        }
        const colon = qname.indexOf(":");
        let ns: string;
        let local: string;
        if (colon === -1) {
          ns = resolveDefault(scope);
          local = qname;
        } else {
          local = qname.slice(colon + 1);
          const bound = resolvePrefix(scope, qname.slice(0, colon));
          if (bound === null) throw new XmlError("unbound_prefix");
          if (!local || local.includes(":")) throw new XmlError("malformed");
          ns = bound;
        }
        const element: XmlElement = { ns, name: local, attrs, children: [], text: "" };
        if (stack.length) stack[stack.length - 1]!.element.children.push(element);
        else root = element;
        stack.push({ element, qname, scope, textParts: [] });
        if (selfClosing) closeFrame();
      }
    }
  } catch (error) {
    if (!(tolerate && error instanceof UnexpectedEnd)) throw error;
  }

  if (!root) throw new XmlError("malformed");
  if (stack.length) {
    if (!tolerate) throw new XmlError("malformed");
    while (stack.length) {
      stack[stack.length - 1]!.element.truncated = true;
      closeFrame();
    }
  }
  return root;
}

export const DAV = "DAV:";
export const CALDAV = "urn:ietf:params:xml:ns:caldav";
export const CARDDAV = "urn:ietf:params:xml:ns:carddav";
export const CALSERVER = "http://calendarserver.org/ns/";
export const APPLE_ICAL = "http://apple.com/ns/ical/";

export const childrenNamed = (element: XmlElement | undefined, ns: string, name: string) =>
  (element?.children ?? []).filter((c) => c.ns === ns && c.name === name);
export const childNamed = (element: XmlElement | undefined, ns: string, name: string) =>
  element?.children.find((c) => c.ns === ns && c.name === name);

// ---- 207 Multi-Status (RFC 4918) ----

export type DavEntry = {
  href: string;
  /** A `<status>` directly on the response (a 404 of a multiget), when there is one. */
  status: number | null;
  propStatuses: number[];
  /** The `<prop>` elements of the 2xx propstats: only those properties exist. */
  props: XmlElement[];
};

export type Multistatus = {
  responses: DavEntry[];
  /** The body was cut, or the server said 507 (RFC 6578 §3.6): what is missing must never count as deleted. */
  incomplete: boolean;
};

const statusCode = (text: string | undefined): number | null => {
  const match = /(?:^|\s)(\d{3})(?:\s|$)/.exec(text ?? "");
  return match ? Number(match[1]) : null;
};

/** Strips `W/`: one server sends the same etag weak in a header and strong in PROPFIND, and If-Match with the weak form fails forever. */
export const normalizeEtag = (etag: string | null | undefined): string | null => {
  const value = (etag ?? "").trim().replace(/^W\//i, "");
  return value || null;
};

/** The first property `ns:name` among the response's 2xx properties. */
export const propOf = (entry: DavEntry, ns: string, name: string): XmlElement | undefined => {
  for (const prop of entry.props) {
    const found = childNamed(prop, ns, name);
    if (found) return found;
  }
  return undefined;
};

export const propText = (entry: DavEntry, ns: string, name: string): string | null => {
  const found = propOf(entry, ns, name);
  return found ? found.text.trim() : null;
};

/** The hrefs inside a property (current-user-principal, *-home-set). */
export const propHrefs = (entry: DavEntry, ns: string, name: string): string[] =>
  childrenNamed(propOf(entry, ns, name), DAV, "href")
    .map((h) => h.text.trim())
    .filter(Boolean);

export const hasResourceType = (entry: DavEntry, ns: string, name: string): boolean => !!childNamed(propOf(entry, DAV, "resourcetype"), ns, name);

/** Reads a multistatus; anything that is not one is `PROTOCOL`, never an empty answer. */
export function parseMultistatus(body: string): Multistatus {
  let root: XmlElement;
  try {
    root = parseXml(body, { tolerateTruncation: true });
  } catch (error) {
    if (error instanceof XmlError) throw new DavError("PROTOCOL", null);
    throw error;
  }
  if (root.ns !== DAV || root.name !== "multistatus") throw new DavError("PROTOCOL", null);
  let incomplete = !!root.truncated;
  const responses: DavEntry[] = [];
  for (const response of childrenNamed(root, DAV, "response")) {
    if (response.truncated) {
      incomplete = true;
      continue;
    }
    const href = childNamed(response, DAV, "href")?.text.trim();
    if (!href) throw new DavError("PROTOCOL", null);
    const props: XmlElement[] = [];
    const propStatuses: number[] = [];
    for (const propstat of childrenNamed(response, DAV, "propstat")) {
      const status = statusCode(childNamed(propstat, DAV, "status")?.text) ?? 200;
      propStatuses.push(status);
      const prop = childNamed(propstat, DAV, "prop");
      if (status >= 200 && status < 300 && prop) props.push(prop);
    }
    const status = statusCode(childNamed(response, DAV, "status")?.text);
    if (status === 507 || propStatuses.includes(507)) incomplete = true;
    responses.push({ href, status, propStatuses, props });
  }
  return { responses, incomplete };
}
