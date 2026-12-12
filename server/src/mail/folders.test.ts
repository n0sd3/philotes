import { describe, expect, it } from "vitest";
import type { AppError } from "../lib/errors.js";
import { assertCommandOk, assertLeftSource, assertSafeToRemove, assertUidValidity, decodeFolderId, encodeFolderId, resolveFolderRoles, sortFolders } from "./folders.js";
import type { MailClient } from "./sessions.js";

const codeOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return (error as AppError).code;
  }
  return null;
};

describe("folder ids", () => {
  it("round-trips any path, INBOX included", () => {
    expect(encodeFolderId("INBOX")).toBe("SU5CT1g");
    for (const path of ["INBOX", "[Gmail]/Todos os e-mails", "Itens Excluídos", "a/b.c", "Ünïcødé 📬"]) expect(decodeFolderId(encodeFolderId(path))).toBe(path);
  });

  it.each([
    ["not base64url", "a+b/"],
    ["empty path", ""],
    ["control character", encodeFolderId("In\r\nbox")],
    ["invalid UTF-8", Buffer.from([0xff, 0xfe]).toString("base64url")],
    ["over 500 characters", encodeFolderId("a".repeat(501))],
  ])("refuses %s as not found", (_name, id) => {
    expect(codeOf(() => decodeFolderId(id))).toBe("NOT_FOUND");
  });
});

describe("folder roles", () => {
  const roles = (rows: Array<{ path: string; specialUse?: string }>) => resolveFolderRoles(rows.map((r) => ({ delimiter: "/", ...r })));

  it("INBOX in any case is the inbox", () => {
    expect(roles([{ path: "inbox" }, { path: "INBOX" }])).toEqual(["inbox", "inbox"]);
  });

  it("SPECIAL-USE decides", () => {
    expect(roles([{ path: "Mail enviado", specialUse: "\\Sent" }, { path: "Papelera", specialUse: "\\Trash" }, { path: "[Gmail]/All Mail", specialUse: "\\All" }])).toEqual([
      "sent",
      "trash",
      "all",
    ]);
  });

  it("falls back to the exact last segment, ignoring case and accents, in the owner's languages", () => {
    expect(roles([{ path: "Sent Messages" }, { path: "itens excluidos" }, { path: "Lixo Eletrônico" }, { path: "Rascunhos" }, { path: "Archive" }])).toEqual([
      "sent",
      "trash",
      "junk",
      "drafts",
      "archive",
    ]);
    expect(roles([{ path: "Gesendet" }, { path: "CORBEILLE" }, { path: "Posta indesiderata" }])).toEqual(["sent", "trash", "junk"]);
  });

  it("never matches a substring", () => {
    expect(roles([{ path: "Sent Jokes" }, { path: "Old Trash Talk" }, { path: "Projects/Archive 2020" }])).toEqual(["other", "other", "other"]);
  });

  it("a role declared by SPECIAL-USE is never given by name to another folder", () => {
    expect(roles([{ path: "Sent" }, { path: "Enviados", specialUse: "\\Sent" }])).toEqual(["other", "sent"]);
  });

  it("two trash folders by name are ambiguous: neither is the trash", () => {
    expect(roles([{ path: "Trash" }, { path: "Lixeira" }, { path: "Spam" }])).toEqual(["other", "other", "junk"]);
    expect(roles([{ path: "Trash" }, { path: "Lixeira", specialUse: "\\Trash" }])).toEqual(["other", "trash"]);
  });

  it("orders by role, then path", () => {
    const sorted = sortFolders([
      { path: "b", role: "other" as const },
      { path: "Trash", role: "trash" as const },
      { path: "A", role: "other" as const },
      { path: "INBOX", role: "inbox" as const },
      { path: "Sent", role: "sent" as const },
    ]);
    expect(sorted.map((f) => f.path)).toEqual(["INBOX", "Sent", "Trash", "A", "b"]);
  });
});

describe("fail-closed checks", () => {
  const client = (caps: string[], search?: unknown) =>
    ({ capabilities: new Map(caps.map((c) => [c, true])), search: async () => search }) as unknown as MailClient;

  it("a different UIDVALIDITY changes nothing", () => {
    expect(codeOf(() => assertUidValidity({ uidValidity: 7n }, "8"))).toBe("MAIL_UIDVALIDITY_CHANGED");
    expect(codeOf(() => assertUidValidity({ uidValidity: 7n }, "7"))).toBeNull();
  });

  it("moving needs MOVE or UIDPLUS; deleting for good needs UIDPLUS", () => {
    expect(codeOf(() => assertSafeToRemove(client(["MOVE"]), { needsMove: true }))).toBeNull();
    expect(codeOf(() => assertSafeToRemove(client(["UIDPLUS"]), { needsMove: true }))).toBeNull();
    expect(codeOf(() => assertSafeToRemove(client([]), { needsMove: true }))).toBe("MAIL_UNSUPPORTED_OPERATION");
    expect(codeOf(() => assertSafeToRemove(client(["MOVE"]), { needsMove: false }))).toBe("MAIL_UNSUPPORTED_OPERATION");
    expect(codeOf(() => assertSafeToRemove(client(["UIDPLUS"]), { needsMove: false }))).toBeNull();
  });

  it("a command that returned false is a failure", () => {
    expect(codeOf(() => assertCommandOk(false))).toBe("MAIL_COMMAND_FAILED");
    expect(codeOf(() => assertCommandOk({ uidMap: new Map() }))).toBeNull();
  });

  it("without MOVE, uids still in the source (or an unknown answer) are a failure", async () => {
    await expect(assertLeftSource(client(["MOVE"], [1]), [1])).resolves.toBeUndefined();
    await expect(assertLeftSource(client(["UIDPLUS"], []), [1])).resolves.toBeUndefined();
    await expect(assertLeftSource(client(["UIDPLUS"], [1]), [1])).rejects.toMatchObject({ code: "MAIL_COMMAND_FAILED" });
    await expect(assertLeftSource(client(["UIDPLUS"], false), [1])).rejects.toMatchObject({ code: "MAIL_COMMAND_FAILED" });
  });
});
