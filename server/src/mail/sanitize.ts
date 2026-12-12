// E-mail HTML comes from third parties: nothing in it may run or reach outside. The output is a fragment with
// content tags only; links open outside without a referrer; remote images are blocked (tracking) and counted;
// only raster `data:` images and `cid:` images resolved by the caller survive.
import sanitizeHtml from "sanitize-html";
import { MAIL_LIMITS } from "./providers.js";

export type SanitizedMailHtml = {
  html: string;
  remoteImageCount: number;
  truncated: boolean;
  /** Content-IDs of the inline images the HTML really shows (the screen does not list them again). */
  embeddedIds: string[];
};

type Options = {
  /** Content-ID (lower case, without <>) → data URI of the inline part. */
  inlineImages?: Map<string, string>;
  /** For output that was already capped once (the stabilising passes): its `data:` images may exceed the cap. */
  skipInputCap?: boolean;
};

const SAFE_DATA_IMAGE = /^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i;
const REMOTE = /^\s*(https?:)?\/\//i;
// Only https is ever fetched: http and protocol-relative sources are upgraded before the owner may load them.
const toHttps = (src: string) => src.replace(/^\s*(?:https?:)?\/\//i, "https://");
const LOADABLE_REMOTE = /^https:\/\/[^\s"'<>]+$/i;
const MAX_REMOTE_URL = 2048;

const NUMBER = /^-?\d+(\.\d+)?(px|em|rem|%|pt)?$/;
const COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d\s,.%]+\)|hsla?\([\d\s,.%]+\)|[a-z]+)$/i;
const SAFE_STYLES = {
  color: [COLOR],
  "background-color": [COLOR],
  "font-size": [NUMBER],
  "font-weight": [/^(normal|bold|bolder|lighter|[1-9]00)$/],
  "font-style": [/^(normal|italic|oblique)$/],
  "font-family": [/^[\w\s,"'-]+$/],
  "text-align": [/^(left|right|center|justify)$/],
  "text-decoration": [/^(none|underline|line-through)$/],
  "line-height": [NUMBER],
  "vertical-align": [/^(top|middle|bottom|baseline)$/],
  width: [NUMBER],
  height: [NUMBER],
  "max-width": [NUMBER],
  margin: [/^[\d\s.a-z%-]+$/i],
  padding: [/^[\d\s.a-z%-]+$/i],
  border: [/^[\w\s#.,()%-]+$/],
  "border-collapse": [/^(collapse|separate)$/],
};

const ALLOWED_TAGS = [
  "a", "abbr", "b", "blockquote", "br", "caption", "center", "cite", "code", "col", "colgroup", "dd", "del", "div", "dl", "dt",
  "em", "font", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "img", "ins", "li", "ol", "p", "pre", "q", "s", "small", "span",
  "strike", "strong", "sub", "sup", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "u", "ul",
];
// Their text is dropped with them, never shown as text.
const NON_TEXT_TAGS = ["script", "style", "textarea", "option", "noscript", "iframe", "object", "embed", "title", "head"];
const CELL = ["colspan", "rowspan", "align", "valign", "width", "height", "bgcolor", "style"];

function sanitizeOnce(input: string, { inlineImages, skipInputCap }: Options): SanitizedMailHtml {
  let source = input || "";
  let truncated = false;
  if (!skipInputCap && source.length > MAIL_LIMITS.sanitizerInputMaxChars) {
    source = source.slice(0, MAIL_LIMITS.sanitizerInputMaxChars);
    truncated = true;
  }
  if (!source.trim()) return { html: "", remoteImageCount: 0, truncated, embeddedIds: [] };

  let remoteImageCount = 0;
  const embeddedIds = new Set<string>();
  const html = sanitizeHtml(source, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      a: ["href", "title", "target", "rel"],
      img: ["src", "data-remote-src", "alt", "title", "width", "height"],
      font: ["color", "size", "face"],
      td: CELL,
      th: CELL,
      tr: ["align", "valign", "bgcolor"],
      table: ["border", "cellpadding", "cellspacing", "width", "align", "bgcolor", "style"],
      col: ["span", "width"],
      colgroup: ["span"],
      ol: ["start", "type"],
      "*": ["style", "align", "dir"],
    },
    allowedStyles: { "*": SAFE_STYLES },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowedSchemesByTag: { img: ["data", "cid"] },
    allowProtocolRelative: false,
    disallowedTagsMode: "discard",
    nonTextTags: NON_TEXT_TAGS,
    parseStyleAttributes: true,
    transformTags: {
      // Runs before the attribute filter: this is where the original href/src is seen.
      a: (tagName, attribs) => {
        const href = (attribs.href ?? "").trim();
        const rest = { ...attribs };
        delete rest.href;
        delete rest.target;
        delete rest.rel;
        // Stable attribute order (href, target, rel last): sanitising the output again gives the same text.
        return {
          tagName,
          attribs: { ...rest, ...(/^(https?:|mailto:|tel:)/i.test(href) ? { href } : {}), target: "_blank", rel: "noopener noreferrer nofollow" },
        };
      },
      img: (tagName, attribs) => {
        const src = (attribs.src ?? "").trim();
        const rest = { ...attribs };
        delete rest.src;
        delete rest.srcset;
        // Only this function sets it: whatever the e-mail wrote there never reaches the screen.
        delete rest["data-remote-src"];
        if (REMOTE.test(src)) {
          remoteImageCount += 1;
          const secure = toHttps(src);
          // Never in src: opening the message must not call outside. The screen moves it to src on request.
          return { tagName, attribs: LOADABLE_REMOTE.test(secure) && secure.length <= MAX_REMOTE_URL ? { ...rest, "data-remote-src": secure } : rest };
        }
        if (/^cid:/i.test(src)) {
          const cid = src.slice(4).replace(/^<|>$/g, "").trim().toLowerCase();
          const dataUri = inlineImages?.get(cid);
          if (dataUri && SAFE_DATA_IMAGE.test(dataUri)) {
            embeddedIds.add(cid);
            return { tagName, attribs: { ...rest, src: dataUri } };
          }
          return { tagName, attribs: rest };
        }
        return { tagName, attribs: SAFE_DATA_IMAGE.test(src) ? { ...rest, src } : rest };
      },
    },
    // An image left without a source goes; a blocked remote one stays, waiting for the owner.
    exclusiveFilter: (frame) => frame.tag === "img" && !frame.attribs.src && !frame.attribs["data-remote-src"],
  });
  return { html: html.trim(), remoteImageCount, truncated, embeddedIds: [...embeddedIds] };
}

// Before sanitising the output again, the blocked source goes back to src (inside <img> tags only), so the next
// pass counts, blocks and republishes it instead of dropping the attribute it does not trust.
const RESTORE_REMOTE = /(\sdata-remote-src=)("[^"]*"|'[^']*')/gi;
const restoreRemoteSrc = (html: string) => html.replace(/<img\b[^>]*>/gi, (tag) => tag.replace(RESTORE_REMOTE, " src=$2"));

/**
 * Sanitises to a fixed point: `sanitizeMailHtml(output).html === output`. One pass is not enough: discarded tags
 * stay on the parser's stack and change where td/tr/li/p close; the next pass closes them elsewhere. Counts and
 * Content-IDs come from the first pass (the one that sees the original); the later ones only restructure.
 */
export function sanitizeMailHtml(input: string, options: Options = {}): SanitizedMailHtml {
  const first = sanitizeOnce(input, options);
  // The cost is superlinear on hostile HTML: above the large size only the verification pass runs.
  const limit = first.html.length > MAIL_LIMITS.sanitizerLargeChars ? 2 : MAIL_LIMITS.sanitizerPasses;
  let html = first.html;
  for (let pass = 1; pass < limit; pass++) {
    const next = sanitizeOnce(restoreRemoteSrc(html), { skipInputCap: true }).html;
    if (next === html) break;
    html = next;
  }
  return { ...first, html };
}

const BLOCK_END = /<\/(p|div|li|tr|h[1-6]|blockquote|pre|table|ul|ol|dt|dd)\s*>/gi;

/** Plain text of an HTML body: no tags, block ends and <br> as line breaks, blank-line runs collapsed. */
export function htmlToText(html: string): string {
  const source = (html || "").slice(0, MAIL_LIMITS.sanitizerInputMaxChars).replace(/\s+/g, " ").replace(/<br\b[^>]*>/gi, "\n").replace(BLOCK_END, "$&\n");
  const text = sanitizeHtml(source, { allowedTags: [], allowedAttributes: {}, nonTextTags: NON_TEXT_TAGS, disallowedTagsMode: "discard" })
    // The sanitiser escapes text; this is text, not HTML.
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
  return text
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAIL_LIMITS.textMaxChars);
}
