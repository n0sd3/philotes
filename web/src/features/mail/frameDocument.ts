// The document inside the reader's sandboxed frame. The server's HTML is already sanitised; this is the second
// layer: a frame without scripts or same-origin, and a policy of its own that blocks every request but `data:`
// images until the owner asks for the remote ones.

/** Remote images wait in `data-remote-src` (the server writes it, https only); loading them moves them to `src`. */
export function promoteRemoteImages(html: string): string {
  // DOMParser makes an inert document: nothing in it runs or loads while it is edited.
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  for (const img of doc.querySelectorAll("img[data-remote-src]")) {
    const url = img.getAttribute("data-remote-src") ?? "";
    img.removeAttribute("data-remote-src");
    if (url.startsWith("https://")) img.setAttribute("src", url);
  }
  return doc.body.innerHTML;
}

const POLICY = "default-src 'none'; img-src data:; style-src 'unsafe-inline'";
const POLICY_WITH_IMAGES = "default-src 'none'; img-src data: https:; style-src 'unsafe-inline'";

// Fixed colours on purpose (docs/DESIGN.md, "Message reader"): e-mail is written for a light page, so the frame is
// white paper with dark text in dark mode too.
const PAPER_STYLE = `
html{background:#ffffff}
body{margin:0;padding:12px;background:#ffffff;color:#1a1a1a;font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;overflow-wrap:anywhere}
img{max-width:100%;height:auto}
a{color:#1a56b8}
blockquote{margin:0 0 0 4px;padding-left:12px}
pre{white-space:pre-wrap}
`;

/** The full `srcdoc` of a message's HTML. */
export function buildFrameDocument(html: string, loadImages: boolean): string {
  const body = loadImages ? promoteRemoteImages(html) : html;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${loadImages ? POLICY_WITH_IMAGES : POLICY}"><base target="_blank"><style>${PAPER_STYLE}</style></head><body>${body}</body></html>`;
}

/** The frame can only be as wide as the pane: a wider e-mail is scaled down, never below this. */
export const MIN_FRAME_SCALE = 0.3;

/** Size the frame must have to show a document of `contentWidth` x `contentHeight` in a pane `paneWidth` wide. */
export function fitFrame(paneWidth: number, contentWidth: number, contentHeight: number): { width: number; height: number; scale: number } {
  if (paneWidth <= 0 || contentWidth <= paneWidth) return { width: Math.max(paneWidth, 0), height: contentHeight, scale: 1 };
  const scale = Math.max(MIN_FRAME_SCALE, paneWidth / contentWidth);
  return { width: contentWidth, height: contentHeight, scale };
}

/**
 * Measures a document in a hidden copy of the frame (the visible one has no same-origin, so the page cannot read it).
 * Returns null where measuring is not possible (jsdom, a blocked frame): the caller falls back to a scrolling frame.
 */
export function measureDocument(srcdoc: string, paneWidth: number, host: HTMLElement): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const helper = document.createElement("iframe");
    helper.setAttribute("sandbox", "allow-same-origin");
    helper.setAttribute("aria-hidden", "true");
    helper.referrerPolicy = "no-referrer";
    helper.tabIndex = -1;
    helper.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;border:0;left:0;top:0;height:10px;width:${Math.max(paneWidth, 1)}px`;
    let done = false;
    const finish = (value: { width: number; height: number } | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      helper.remove();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 2000);
    helper.onload = () => {
      const root = helper.contentDocument?.documentElement;
      if (!root || root.scrollHeight === 0) return finish(null);
      const width = Math.max(root.scrollWidth, paneWidth);
      if (width > paneWidth) helper.style.width = `${width}px`;
      // A wider layout can be shorter: measure again at the width the content wants.
      requestAnimationFrame(() => finish({ width, height: helper.contentDocument?.documentElement.scrollHeight ?? root.scrollHeight }));
    };
    helper.srcdoc = srcdoc;
    host.appendChild(helper);
  });
}
