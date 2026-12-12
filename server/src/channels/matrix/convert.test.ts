// Pure rules of the Matrix channel: markup both ways, event conversion, room descriptors, file names.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { convertEvent, coordinatesOf, type EventContext, htmlToMarks, instagramShareUrl, type MatrixEvent } from "./inbound.js";
import { safeExtension, storedFileName } from "./media.js";
import { ghostId, ghostSuffix, isBridgeBot, NETWORKS } from "./networks.js";
import { convertToM4a, editContent, instagramWireText, marksToHtml, mediaCapOf, msgtypeOf, needsM4a, textContent } from "./outbound.js";
import { chatKeyOf, describeRoom, groupName, handleOfIdentifiers, isPlaceholderName, phoneOfIdentifiers } from "./rooms.js";

const SERVER = "philotes.test";
const ME = "@philotes_0001:philotes.test";
const SELF = "@telegram_999:philotes.test";
const GHOST = "@telegram_100:philotes.test";
const OTHER = "@telegram_200:philotes.test";
const ctx: EventContext = { network: NETWORKS.telegram, userId: ME, selfGhost: SELF };
const igCtx: EventContext = { network: NETWORKS.instagram, userId: ME, selfGhost: null };

const ev = (over: Partial<MatrixEvent> & { content?: MatrixEvent["content"] }): MatrixEvent => ({
  type: "m.room.message",
  event_id: "$e1",
  sender: GHOST,
  origin_server_ts: 1_700_000_000_000,
  ...over,
});

describe("HTML from the bridges into marks", () => {
  it.each([
    ["bold, italic, strike", "<strong>a</strong> <em>b</em> <del>c</del>", "*a* _b_ ~c~"],
    ["b, i, s and underline dropped", "<b>a</b> <i>b</i> <s>c</s> <u>d</u>", "*a* _b_ ~c~ d"],
    ["line breaks and paragraphs", "one<br>two<p>three</p><p>four</p>", "one\ntwo\nthree\nfour"],
    ["inline code keeps marks literal", "<code>*x* &lt;y&gt;</code>", "`*x* <y>`"],
    ["code block", "<pre><code>line 1\nline 2\n</code></pre>", "```\nline 1\nline 2\n```"],
    ["quote", "<blockquote>first<br>second</blockquote>after", "> first\n> second\nafter"],
    ["mention keeps the name", '<a href="https://matrix.to/#/@telegram_100:philotes.test">Ana</a> hi', "Ana hi"],
    ["link with its own text", '<a href="https://example.com">https://example.com</a>', "https://example.com"],
    ["link with a label", '<a href="https://example.com/x">the site</a>', "the site (https://example.com/x)"],
    ["shortened URL label takes the full href", '<a href="https://example.com/a?b=1">https://example.com/a</a>', "https://example.com/a?b=1"],
    ["reply fallback removed", "<mx-reply><blockquote>old</blockquote></mx-reply>new", "new"],
    ["custom emoji become their alt", '<img alt=":wave:" src="mxc://philotes.test/x">', ":wave:"],
    ["entities", "a &amp; b &#39;c&#39; &#x1F600;", "a & b 'c' 😀"],
    ["out-of-range entity dropped", "x&#1114112;y", "xy"],
  ])("%s", (_name, html, marks) => {
    expect(htmlToMarks(html)).toBe(marks);
  });
});

describe("marks into HTML for Telegram and Discord", () => {
  it.each([
    ["bold, italic, strike", "*a* _b_ ~c~", "<strong>a</strong> <em>b</em> <del>c</del>"],
    ["not marks inside words or arithmetic", "5*2*3 and snake_case_name and a * b", "5*2*3 and snake_case_name and a * b"],
    ["inline code is escaped and not formatted", "`*x* <y>`", "<code>*x* &lt;y&gt;</code>"],
    ["code block", "```\nlet a = 1 < 2\n```", "<pre><code>let a = 1 &lt; 2\n</code></pre>"],
    ["quote lines become one quote", "> one\n> two\nafter", "<blockquote>one<br>two</blockquote>after"],
    ["links stay raw", "see https://example.com/a_b_c*d*", "see https://example.com/a_b_c*d*"],
    ["line breaks", "a\nb", "a<br>b"],
    ["digits are not taken for placeholders", "*1* 2 3", "<strong>1</strong> 2 3"],
  ])("%s", (_name, marks, html) => {
    expect(marksToHtml(marks)).toBe(html);
  });

  it("sends HTML only where the network formats from it, and only when there is formatting", () => {
    expect(textContent(NETWORKS.telegram, "plain <text>")).toEqual({ msgtype: "m.text", body: "plain <text>" });
    expect(textContent(NETWORKS.telegram, "*hi*")).toEqual({ msgtype: "m.text", body: "*hi*", format: "org.matrix.custom.html", formatted_body: "<strong>hi</strong>" });
    expect(textContent(NETWORKS.messenger, "*hi*")).toEqual({ msgtype: "m.text", body: "*hi*" });
  });

  it("Instagram's wire text drops the marks its server mangles (trap 8)", () => {
    expect(instagramWireText("```code```\n> quote\n~gone~ *bold* _it_")).toBe("code\n| quote\ngone *bold* _it_");
    expect(textContent(NETWORKS.instagram, "> a ~b~")).toEqual({ msgtype: "m.text", body: "| a b" });
  });

  it("an edit carries the new content and a fallback body", () => {
    expect(editContent(NETWORKS.telegram, "$t", "new *x*")).toEqual({
      msgtype: "m.text",
      body: "* new *x*",
      "m.new_content": { msgtype: "m.text", body: "new *x*", format: "org.matrix.custom.html", formatted_body: "new <strong>x</strong>" },
      "m.relates_to": { rel_type: "m.replace", event_id: "$t" },
    });
  });
});

describe("media rules", () => {
  it("msgtype by mime", () => {
    expect(["image/png", "video/mp4", "audio/ogg; codecs=opus", "application/pdf"].map(msgtypeOf)).toEqual(["m.image", "m.video", "m.audio", "m.file"]);
  });

  it("caps per network", () => {
    expect(mediaCapOf(NETWORKS.instagram, "image/jpeg")).toBe(8 * 1024 * 1024);
    expect(mediaCapOf(NETWORKS.instagram, "video/mp4")).toBe(25 * 1024 * 1024);
    expect(mediaCapOf(NETWORKS.discord, "application/pdf")).toBe(10 * 1024 * 1024);
    expect(mediaCapOf(NETWORKS.telegram, "image/png")).toBe(50 * 1024 * 1024);
  });

  it("only Instagram converts audio, and only what it does not take", () => {
    expect(needsM4a(NETWORKS.instagram, "audio/ogg; codecs=opus")).toBe(true);
    expect(needsM4a(NETWORKS.instagram, "audio/mp4")).toBe(false);
    expect(needsM4a(NETWORKS.instagram, "video/mp4")).toBe(false);
    expect(needsM4a(NETWORKS.telegram, "audio/ogg")).toBe(false);
  });

  it("a stored file's extension comes from the mime, never from the sender's name (trap 11)", () => {
    expect(safeExtension("image/png", "evil.html")).toBe(".png");
    expect(safeExtension("application/octet-stream", "report.pdf")).toBe(".pdf");
    expect(safeExtension("application/octet-stream", "page.html")).toBe(".bin");
    expect(safeExtension("text/html", "page.html")).toBe(".bin");
    expect(safeExtension(null, null)).toBe(".bin");
    expect(safeExtension("image/svg+xml", "x.svg")).toBe(".bin");
    expect(storedFileName("image/png", "photo.html")).toBe("photo.png");
    expect(storedFileName("text/html", null)).toBe("file.bin");
  });
});

const hasFfmpeg = !spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).error;

/** One second of silence as 8 kHz mono 16-bit PCM WAV. */
function silenceWav(): Buffer {
  const data = Buffer.alloc(16_000);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(16_000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

describe("audio for Instagram", () => {
  it.skipIf(!hasFfmpeg)("converts to an m4a (MP4 container) file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "philotes-wav-"));
    try {
      writeFileSync(join(dir, "in.wav"), silenceWav());
      const out = await convertToM4a(join(dir, "in.wav"));
      expect(readFileSync(out.path).subarray(4, 8).toString()).toBe("ftyp");
      rmSync(out.dir, { recursive: true, force: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("ghost ids", () => {
  it("prefix per network, bridge bots excluded", () => {
    expect(ghostSuffix(NETWORKS.telegram, GHOST)).toBe("100");
    expect(ghostSuffix(NETWORKS.instagram, GHOST)).toBeNull();
    expect(ghostSuffix(NETWORKS.messenger, "@facebook_7:philotes.test")).toBe("7");
    expect(ghostId(NETWORKS.discord, "123", SERVER)).toBe("@discord_123:philotes.test");
    expect(isBridgeBot("@telegrambot:philotes.test")).toBe(true);
    expect(isBridgeBot(GHOST)).toBe(false);
  });

  it("identifiers from a search result", () => {
    expect(phoneOfIdentifiers(["tel:+5511900000001", "telegram:ana"])).toBe("+5511900000001");
    expect(handleOfIdentifiers(["tel:+5511900000001", "telegram:ana"])).toBe("ana");
    expect(handleOfIdentifiers(undefined)).toBeNull();
  });
});

describe("Matrix events into messages (trap 7)", () => {
  it("text from a ghost", () => {
    const out = convertEvent(ev({ content: { msgtype: "m.text", body: "hello" } }), ctx);
    expect(out).toMatchObject({ type: "message", id: "$e1", fromMe: false, kind: "text", body: "hello", clientId: null, quotedId: null });
    expect(out).not.toHaveProperty("ack");
  });

  it("a reply carries its quote and loses the fallback", () => {
    const out = convertEvent(ev({ content: { msgtype: "m.text", body: "> old\n\nnew", "m.relates_to": { "m.in_reply_to": { event_id: "$old" } } } }), ctx);
    expect(out).toMatchObject({ body: "new", quotedId: "$old" });
  });

  it("our own echo carries the clientId and no media; from the phone it is sent already (ack 2)", () => {
    const echo = convertEvent(ev({ sender: ME, unsigned: { transaction_id: "client-1" }, content: { msgtype: "m.image", body: "a.png", url: "mxc://philotes.test/a" } }), ctx);
    expect(echo).toMatchObject({ fromMe: true, clientId: "client-1" });
    expect(echo).not.toHaveProperty("media");
    expect(echo).not.toHaveProperty("ack");
    const phone = convertEvent(ev({ sender: SELF, content: { msgtype: "m.text", body: "from the phone" } }), ctx);
    expect(phone).toMatchObject({ fromMe: true, clientId: null, ack: 2 });
  });

  it.each([
    ["state events", ev({ type: "m.room.member", state_key: GHOST, content: { membership: "join" } }), null],
    ["caption echo", ev({ sender: ME, unsigned: { transaction_id: "caption~c1" }, content: { msgtype: "m.text", body: "x" } }), null],
    ["reaction echo by txn", ev({ sender: ME, type: "m.reaction", unsigned: { transaction_id: "react~1" }, content: {} }), null],
    ["our reaction from another device", ev({ sender: ME, type: "m.reaction", content: { "m.relates_to": { rel_type: "m.annotation", key: "👍", event_id: "$t" } } }), null],
    ["our own edit", ev({ sender: ME, content: { msgtype: "m.text", body: "* x", "m.new_content": { body: "x" }, "m.relates_to": { rel_type: "m.replace", event_id: "$t" } } }), null],
    ["encrypted (trap 5)", ev({ type: "m.room.encrypted", content: { algorithm: "m.megolm.v1.aes-sha2" } }), "warn"],
    ["bridge bot notice", ev({ sender: "@telegrambot:philotes.test", content: { msgtype: "m.notice", body: "Logged in" } }), "info"],
    ["media without url", ev({ content: { msgtype: "m.image", body: "a.png" } }), "warn"],
    ["encrypted media", ev({ content: { msgtype: "m.image", body: "a.png", file: { url: "mxc://x/y" } } }), "warn"],
    ["sticker without url", ev({ type: "m.sticker", content: { body: "🙂" } }), "warn"],
    ["unknown event type", ev({ type: "m.call.invite", content: {} }), null],
  ])("drops %s", (_name, event, level) => {
    const out = convertEvent(event, ctx);
    expect(out.type).toBe("drop");
    expect(out).toMatchObject({ level });
  });

  it("an edit from the contact, read through its HTML", () => {
    const out = convertEvent(
      ev({ content: { msgtype: "m.text", body: "* x", "m.new_content": { body: "*new*", format: "org.matrix.custom.html", formatted_body: "<b>new</b>" }, "m.relates_to": { rel_type: "m.replace", event_id: "$t" } } }),
      ctx,
    );
    expect(out).toMatchObject({ type: "edit", targetId: "$t", body: "*new*", fromMe: false });
  });

  it("a redaction (both room-version forms)", () => {
    expect(convertEvent(ev({ type: "m.room.redaction", redacts: "$t", content: {} }), ctx)).toEqual({ type: "delete", targetId: "$t", fromMe: false });
    expect(convertEvent(ev({ type: "m.room.redaction", sender: SELF, content: { redacts: "$t" } }), ctx)).toEqual({ type: "delete", targetId: "$t", fromMe: true });
  });

  it("a reaction from the contact", () => {
    const out = convertEvent(ev({ type: "m.reaction", content: { "m.relates_to": { rel_type: "m.annotation", key: "❤️", event_id: "$t" } } }), ctx);
    expect(out).toMatchObject({ type: "message", kind: "reaction", body: "❤️", quotedId: "$t" });
  });

  it("media: with filename the body is a caption (MSC2530), without it the body is the name", () => {
    const captioned = convertEvent(ev({ content: { msgtype: "m.image", body: "look", filename: "a.png", url: "mxc://philotes.test/a", info: { mimetype: "image/png" } } }), ctx);
    expect(captioned).toMatchObject({ kind: "image", body: "look", bodyWithoutMedia: "look", media: { mxc: "mxc://philotes.test/a", name: "a.png", mime: "image/png" } });
    const named = convertEvent(ev({ content: { msgtype: "m.file", body: "report.pdf", url: "mxc://philotes.test/r" } }), ctx);
    expect(named).toMatchObject({ kind: "document", body: null, bodyWithoutMedia: "report.pdf", media: { name: "report.pdf", mime: null } });
  });

  it("emote, location and unknown text types", () => {
    expect(convertEvent(ev({ content: { msgtype: "m.emote", body: "waves" } }), ctx)).toMatchObject({ kind: "text", body: "_waves_" });
    expect(convertEvent(ev({ content: { msgtype: "m.location", body: "Home", geo_uri: "geo:-23.5,-46.6;u=10" } }), ctx)).toMatchObject({ kind: "location", body: "Home\n-23.5, -46.6" });
    expect(convertEvent(ev({ content: { msgtype: "fi.mau.poll", body: "Poll: a or b?" } }), ctx)).toMatchObject({ kind: "unsupported", body: "Poll: a or b?" });
    expect(coordinatesOf("geo:91,0")).toBeNull();
  });

  it("Instagram: a shared post becomes a clean link; a card of ours is not stored again; GIF hints convert (trap 9)", () => {
    const gif = convertEvent(ev({ sender: "@instagram_1:philotes.test", content: { msgtype: "m.video", body: "gif.mp4", url: "mxc://philotes.test/g", info: { mimetype: "video/mp4", "fi.mau.gif": true, "fi.mau.loop": true, "fi.mau.autoplay": true } as never } }), igCtx);
    expect(gif).toMatchObject({ kind: "video", media: { mxc: "mxc://philotes.test/g" } });
    const share = convertEvent(ev({ sender: "@instagram_1:philotes.test", content: { msgtype: "m.image", body: "", url: "mxc://philotes.test/p", external_url: "https://instagram.com/p/ABC/?igsh=track" } }), igCtx);
    expect(share).toMatchObject({ body: "https://www.instagram.com/p/ABC/" });
    expect(instagramShareUrl("https://evil.example/instagram.com/p")).toBeNull();
    const card = { msgtype: "m.text", body: "x", "fi.mau.meta.unsupported_slide_content": { xma: { header_title_text: "Title" } } };
    expect(convertEvent(ev({ sender: ME, content: card }), igCtx).type).toBe("drop");
    expect(convertEvent(ev({ sender: "@instagram_1:philotes.test", content: card }), igCtx)).toMatchObject({ body: "Title" });
  });
});

describe("room descriptors", () => {
  const member = (mxid: string, membership = "join", displayname?: string): MatrixEvent => ({
    type: "m.room.member",
    state_key: mxid,
    sender: mxid,
    content: { membership, ...(displayname && { displayname }) },
  });

  it("one ghost is a one-to-one chat keyed by the ghost; the own ghost, bots and our user are not participants (trap 1)", () => {
    const room = describeRoom("!r", [member(ME), member(SELF), member("@telegrambot:philotes.test"), member(GHOST, "join", "Ana")], ctx)!;
    expect(room).toMatchObject({ isGroup: false, participants: [{ mxid: GHOST, name: "Ana" }] });
    expect(chatKeyOf(room)).toBe(GHOST);
  });

  it("an incremental batch adds to the cached members (trap 17); a group stays a group", () => {
    const one = describeRoom("!g", [member(GHOST, "join", "Ana")], ctx)!;
    const two = describeRoom("!g", [member(OTHER, "join", "Bia")], ctx, one)!;
    expect(two.isGroup).toBe(true);
    expect(chatKeyOf(two)).toBe("!g");
    expect(groupName(two)).toBe("Ana, Bia");
    const left = describeRoom("!g", [member(OTHER, "leave")], ctx, two)!;
    expect(left).toMatchObject({ isGroup: true, participants: [{ mxid: GHOST }] });
    expect(describeRoom("!g", [member(GHOST, "leave")], ctx, left)).toBeUndefined();
  });

  it("a room without ghosts is not a chat; names that are only the id are placeholders", () => {
    expect(describeRoom("!x", [member(ME)], ctx)).toBeUndefined();
    expect(isPlaceholderName(GHOST, GHOST)).toBe(true);
    expect(isPlaceholderName("telegram_100", GHOST)).toBe(true);
    expect(isPlaceholderName("Ana", GHOST)).toBe(false);
  });
});
