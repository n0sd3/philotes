import { describe, expect, it } from "vitest";
import { MAIL_LIMITS } from "./providers.js";
import { htmlToText, sanitizeMailHtml } from "./sanitize.js";

const clean = (html: string, inline?: Map<string, string>) => sanitizeMailHtml(html, inline ? { inlineImages: inline } : {});
const PNG = "data:image/png;base64,iVBORw0KGgo=";

describe("sanitizeMailHtml", () => {
  it("drops scripts, their text and every event handler", () => {
    const { html } = clean(`<p onclick="steal()">Hi<script>alert(1)</script></p><img src="${PNG}" onerror="x()"><svg onload="y()"><circle/></svg>`);
    expect(html).toBe(`<p>Hi</p><img src="${PNG}" />`);
  });

  it.each([
    ["javascript: link", `<a href="javascript:alert(1)">x</a>`],
    ["javascript: with entities", `<a href="jav&#x61;script:alert(1)">x</a>`],
    ["data: link", `<a href="data:text/html;base64,PHNjcmlwdD4=">x</a>`],
    ["vbscript: link", `<a href="vbscript:msgbox(1)">x</a>`],
  ])("keeps no href for a %s", (_name, input) => {
    expect(clean(input).html).toBe(`<a target="_blank" rel="noopener noreferrer nofollow">x</a>`);
  });

  it("opens allowed links outside without a referrer", () => {
    expect(clean(`<a href="https://example.com/a" target="_self" rel="opener">x</a>`).html).toBe(
      `<a href="https://example.com/a" target="_blank" rel="noopener noreferrer nofollow">x</a>`,
    );
    expect(clean(`<a href="mailto:ana@example.com">m</a>`).html).toContain(`href="mailto:ana@example.com"`);
  });

  it("removes CSS url(), expressions and styles that are not on the list", () => {
    const { html } = clean(
      `<div style="background-image:url(https://t.example/p.gif);color:red;behavior:url(x.htc);width:expression(alert(1));position:fixed">a</div>`,
    );
    expect(html).toBe(`<div style="color:red">a</div>`);
    expect(clean(`<style>body{background:url(https://t.example/p.gif)}</style><p>a</p>`).html).toBe("<p>a</p>");
  });

  it("holds remote images back and counts them, upgraded to https", () => {
    const result = clean(`<img src="http://t.example/a.png"><img src="//t.example/b.png"><img src="https://t.example/c.png" srcset="https://t.example/d.png 2x">`);
    expect(result.remoteImageCount).toBe(3);
    expect(result.html).not.toMatch(/\ssrc=/);
    expect(result.html).not.toContain("srcset");
    expect(result.html).toBe(
      `<img data-remote-src="https://t.example/a.png" /><img data-remote-src="https://t.example/b.png" /><img data-remote-src="https://t.example/c.png" />`,
    );
  });

  it("strips data-remote-src written by the e-mail itself", () => {
    const result = clean(`<img data-remote-src="https://t.example/sneaky.png" alt="a"><p data-remote-src="https://t.example/x">p</p>`);
    expect(result.html).toBe("<p>p</p>");
    expect(result.remoteImageCount).toBe(0);
  });

  it("drops a remote image whose URL is too long to load (still counted)", () => {
    const result = clean(`<img src="https://t.example/${"a".repeat(2100)}" alt="big">`);
    expect(result.remoteImageCount).toBe(1);
    expect(result.html).toBe("");
  });

  it("resolves cid: images from the inline map and reports them embedded", () => {
    const result = clean(`<img src="cid:Logo@Example"><img src="cid:missing@example">`, new Map([["logo@example", PNG]]));
    expect(result.html).toBe(`<img src="${PNG}" />`);
    expect(result.embeddedIds).toEqual(["logo@example"]);
  });

  it("keeps raster data: images and drops svg ones", () => {
    expect(clean(`<img src="${PNG}">`).html).toBe(`<img src="${PNG}" />`);
    expect(clean(`<img src="data:image/svg+xml;base64,PHN2Zz4=">`).html).toBe("");
  });

  it.each([
    ["form", `<form action="https://t.example"><input name="p" value="x"><button>go</button></form><p>after</p>`, "go<p>after</p>"],
    ["meta refresh", `<meta http-equiv="refresh" content="0;url=https://t.example"><p>a</p>`, "<p>a</p>"],
    ["base", `<base href="https://t.example/"><a href="x">x</a>`, `<a target="_blank" rel="noopener noreferrer nofollow">x</a>`],
    ["iframe", `<iframe src="https://t.example">text</iframe><p>a</p>`, "<p>a</p>"],
    ["object and embed", `<object data="x.swf">o</object><embed src="x.swf"><p>a</p>`, "<p>a</p>"],
    ["document wrapper", `<html><head><title>T</title></head><body><p>a</p></body></html>`, "<p>a</p>"],
  ])("drops %s", (_name, input, expected) => {
    expect(clean(input).html).toBe(expected);
  });

  it("is stable on nested and broken markup: sanitising the output gives the same output", () => {
    const inputs = [
      `<table><tr><td><p>a<td>b</table><li>c<p>d`,
      `<div><span><b>x</div></span>y<i>z`,
      `<p><svg><p><style><img src=x onerror=alert(1)></style></p></svg></p>`,
      `<a href="https://e.example"><b>x</a><font color=red>x`,
      `<<script>script>alert(1)<</script>/script>`,
      `<math><mi><table><mglyph><style><img src=x onerror=alert(1)>`,
    ];
    for (const input of inputs) {
      const once = clean(input).html;
      expect(clean(once).html).toBe(once);
      expect(once).not.toMatch(/<script|onerror|onload|javascript:/i);
    }
  });

  it("is stable with blocked remote images too, once the screen's own attribute is put back as the source", () => {
    const once = clean(`<a href="https://e.example"><img src="https://t.example/a.png"><td>x</a>`).html;
    expect(clean(once.replace("data-remote-src=", "src=")).html).toBe(once);
  });

  it("caps the input and says so", () => {
    const result = clean(`<p>${"a".repeat(MAIL_LIMITS.sanitizerInputMaxChars + 10)}</p>`);
    expect(result.truncated).toBe(true);
    expect(result.html.length).toBeLessThanOrEqual(MAIL_LIMITS.sanitizerInputMaxChars + 10);
    expect(clean("<p>short</p>").truncated).toBe(false);
  });

  it("returns an empty fragment for empty input", () => {
    expect(clean("")).toEqual({ html: "", remoteImageCount: 0, truncated: false, embeddedIds: [] });
  });
});

describe("htmlToText", () => {
  it("turns blocks and <br> into lines, drops hidden text and unescapes", () => {
    expect(htmlToText(`<p>Hello <b>Ana</b></p><p>a &lt; b &amp; c</p><script>x()</script><div>one<br>two</div>`)).toBe("Hello Ana\na < b & c\none\ntwo");
  });

  it("collapses runs of blank lines", () => {
    expect(htmlToText("<p>a</p><p></p><p></p><p></p><p>b</p>")).toBe("a\n\nb");
  });
});
