// Pure protocol pieces: the note HTML builder and the reminder ids. The routes are tested in modules/apple.
import { describe, expect, it } from "vitest";
import { BRIDGE_LIMITS, logPath } from "./client.js";
import { noteHtml } from "./noteHtml.js";
import { fromReminderId, toReminderId } from "./reminderIds.js";

const run = (length: number, more: Record<string, unknown> = {}) => ({ length, ...more });

describe("noteHtml", () => {
  it.each([
    ["italic, underline, strike", "abc", [run(1, { italic: true }), run(1, { underline: true }), run(1, { strike: true })], "<div><em>a</em><u>b</u><s>c</s></div>"],
    ["a data: link is text", "x", [run(1, { link: "data:text/html,<script>1</script>" })], "<div>x</div>"],
    ["a javascript: link is text", "x", [run(1, { link: " javascript:alert(1)" })], "<div>x</div>"],
    ["mailto and tel links", "ab", [run(1, { link: "mailto:a@example.test" }), run(1, { link: "tel:+15550100" })], '<div><a href="mailto:a@example.test" target="_blank" rel="noopener noreferrer nofollow">a</a><a href="tel:+15550100" target="_blank" rel="noopener noreferrer nofollow">b</a></div>'],
    ["runs that do not add up: plain text", "<b>x</b>\ny", [run(3, { bold: true })], "<div>&lt;b&gt;x&lt;/b&gt;</div><div>y</div>"],
    ["a run that is not readable: plain text", "ab", [run(1), { length: "1" }], "<div>ab</div>"],
    ["an empty line", "a\n\nb", [run(5)], "<div>a</div><div><br /></div><div>b</div>"],
    ["numbering per indent, reset by another line", "a\nb\nc\nd\ne", [run(2, { style: 102 }), run(2, { style: 102, indent: 1 }), run(2, { style: 102 }), run(2, { style: 0 }), run(1, { style: 102 })], '<div>1. a</div><div style="margin:0 0 0 24px">1. b</div><div>2. c</div><h1>d</h1><div>1. e</div>'],
    ["an unchecked item and a dash", "a\nb", [run(2, { style: 103, checked: false }), run(1, { style: 101 })], "<div>☐ a</div><div>– b</div>"],
    ["subheading", "a", [run(1, { style: 2 })], "<h3>a</h3>"],
    ["an unknown style is a plain line", "a", [run(1, { style: 7 })], "<div>a</div>"],
  ])("%s", (_what, body, runs, html) => {
    expect(noteHtml(body, runs).html).toBe(html);
  });

  it("counts every attachment placeholder, with or without runs", () => {
    expect(noteHtml("a￼b￼", null)).toMatchObject({ html: "<div>a📎b📎</div>", attachmentCount: 2 });
    expect(noteHtml("￼", [run(1, { attachment: "A1" })]).attachmentCount).toBe(1);
  });

  it("too many runs: plain text", () => {
    const max = BRIDGE_LIMITS.noteHtmlMaxRuns;
    BRIDGE_LIMITS.noteHtmlMaxRuns = 2;
    try {
      expect(noteHtml("abc", [run(1, { bold: true }), run(1), run(1)]).html).toBe("<div>abc</div>");
    } finally {
      BRIDGE_LIMITS.noteHtmlMaxRuns = max;
    }
  });
});

describe("reminder ids", () => {
  it("round-trips the bridge's ids, slash included", () => {
    for (const id of ["Reminder/6F1C2D3E-4A5B-4C6D-8E7F-901234567890", "é/ü", "x"]) expect(fromReminderId(toReminderId(id))).toBe(id);
  });

  it.each([["", "NOT_FOUND"], ["a+b", "NOT_FOUND"], ["x".repeat(173), "NOT_FOUND"], [toReminderId("a,b"), "APPLE_NOT_FOUND"], [toReminderId("a\nb"), "APPLE_NOT_FOUND"], [toReminderId("x".repeat(129)), "APPLE_NOT_FOUND"], ["eB", "APPLE_NOT_FOUND"]])("refuses %j with %s", (id, code) => {
    expect(() => fromReminderId(id)).toThrow(expect.objectContaining({ statusCode: 404, code }));
  });
});

describe("logPath", () => {
  it("keeps the bridge's words and hides every id and the query", () => {
    expect(logPath("/reminders/Reminder%2F0001?x=1")).toBe("/reminders/:id");
    expect(logPath("/notes/ABC/move")).toBe("/notes/:id/move");
    expect(logPath("/reminders/batch?ids=a,b")).toBe("/reminders/batch");
    expect(logPath("/login/code")).toBe("/login/code");
  });
});
