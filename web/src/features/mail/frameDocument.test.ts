import { describe, expect, it } from "vitest";
import { buildFrameDocument, fitFrame, promoteRemoteImages } from "./frameDocument";

const HTML = '<p>Hi</p><img data-remote-src="https://img.example.com/a.png"><img data-remote-src="http://img.example.com/b.png"><img src="data:image/png;base64,AAAA">';

describe("buildFrameDocument", () => {
  it("blocks every request but data images until the owner asks", () => {
    const doc = buildFrameDocument(HTML, false);
    expect(doc).toContain("default-src 'none'; img-src data:; style-src 'unsafe-inline'");
    expect(doc).not.toMatch(/\ssrc="https:/);
    expect(doc).toContain('<base target="_blank">');
    // White paper in dark mode too.
    expect(doc).toContain("background:#ffffff");
  });

  it("moves only https remote images to src when images are loaded, and widens the policy", () => {
    const doc = buildFrameDocument(HTML, true);
    expect(doc).toContain("img-src data: https:");
    expect(doc).toContain('src="https://img.example.com/a.png"');
    expect(doc).not.toContain("http://img.example.com/b.png");
    expect(doc).not.toContain("data-remote-src");
  });
});

describe("promoteRemoteImages", () => {
  it("leaves a message without remote images as it is", () => {
    expect(promoteRemoteImages("<p>Hi</p>")).toBe("<p>Hi</p>");
  });
});

describe("fitFrame", () => {
  it("keeps a narrow message at the pane's width and scales a wider one down, never below 0.3", () => {
    expect(fitFrame(600, 400, 900)).toEqual({ width: 600, height: 900, scale: 1 });
    expect(fitFrame(600, 1200, 900)).toEqual({ width: 1200, height: 900, scale: 0.5 });
    expect(fitFrame(300, 3000, 900).scale).toBe(0.3);
  });
});
