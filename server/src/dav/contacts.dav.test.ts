// The contacts import against a real CardDAV server (Radicale): every card is read, nothing is created before the
// owner applies, a second import offers only new cards and reports a changed one, and Apple's side is never written.
import { beforeEach, describe, expect, it } from "vitest";
import { people } from "../db/schema.js";
import { DAV_PASSWORD, DAV_SERVER, davUser, vcardOf } from "../test/dav.js";
import { useTestApp, type Inject } from "../test/helpers.js";
import { listCards, multigetCards } from "./carddav.js";

const USER = "bob@example.com";
const bob = davUser(USER);
const ctx = useTestApp({ davDev: DAV_SERVER });
let owner: Inject;

beforeEach(async () => {
  await bob.clearHome();
  owner = (await ctx.signUpOwner()).inject;
});

async function addAccount() {
  const res = await owner({ method: "POST", url: "/api/v1/icloud/accounts", payload: { provider: "dev", appleId: USER, password: DAV_PASSWORD } });
  expect(res.statusCode, res.body).toBe(201);
  return (res.json() as { id: string }).id;
}

const preview = async (id: string) => {
  const res = await owner({ method: "POST", url: `/api/v1/icloud/accounts/${id}/contacts/preview` });
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
};

describe("contacts import", () => {
  it("reads every card, creates nothing before apply, and leaves the address book unchanged", async () => {
    const book = await bob.makeAddressBook();
    const names = Array.from({ length: 60 }, (_, i) => [`First${i}`, `Last${i}`] as const);
    for (const [i, [first, last]] of names.entries()) await bob.put(`${book}/c${i}.vcf`, vcardOf(`U-${i}`, first, last, `EMAIL:person${i}@example.com`), "text/vcard");
    await bob.put(
      `${book}/group.vcf`,
      ["BEGIN:VCARD", "VERSION:3.0", "UID:G-1", "X-ADDRESSBOOKSERVER-KIND:group", "FN:Choir", "N:Choir;;;;", "X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:U-0", "END:VCARD", ""].join("\r\n"),
      "text/vcard",
    );
    const id = await addAccount();
    const before = await bob.markers(`${book}/`);
    expect(before.ctag ?? before.syncToken).toBeTruthy();

    const first = await preview(id);
    expect(first.complete).toBe(true);
    expect(first.counts).toMatchObject({ cards: 61, new: 60, rejected: 0 });
    expect(first.groupsToCreate).toEqual(["Choir"]);
    expect(await ctx.db.$count(people)).toBe(0);

    const applied = await owner({ method: "POST", url: `/api/v1/icloud/accounts/${id}/contacts/import`, payload: { token: first.token } });
    expect(applied.json()).toMatchObject({ created: { people: 60, groups: 1 } });
    expect(await ctx.db.$count(people)).toBe(60);
    // Reading and importing wrote nothing to the server.
    expect(await bob.markers(`${book}/`)).toEqual(before);
  });

  it("a second import offers only new cards and reports a changed one", async () => {
    const book = await bob.makeAddressBook();
    await bob.put(`${book}/ana.vcf`, vcardOf("A-1", "Ana", "Silva", "TEL:+1 555 0100"), "text/vcard");
    await bob.put(`${book}/bruno.vcf`, vcardOf("B-2", "Bruno", "Costa"), "text/vcard");
    const id = await addAccount();
    const first = await preview(id);
    await owner({ method: "POST", url: `/api/v1/icloud/accounts/${id}/contacts/import`, payload: { token: first.token } });

    await bob.put(`${book}/ana.vcf`, vcardOf("A-1", "Ana", "Silva", "TEL:+1 555 0199"), "text/vcard");
    await bob.put(`${book}/carla.vcf`, vcardOf("C-3", "Carla", "Dias"), "text/vcard");
    const second = await preview(id);
    expect(second.counts).toMatchObject({ cards: 3, new: 1, changed: 1, unchanged: 1, removed: 0 });
    expect(second.people.map((p: { displayName: string }) => p.displayName)).toEqual(["Carla Dias"]);
    expect(second.changed).toEqual([{ person: expect.objectContaining({ displayName: "Ana Silva" }), fields: ["phone"] }]);

    const result = await owner({ method: "POST", url: `/api/v1/icloud/accounts/${id}/contacts/import`, payload: { token: second.token } });
    expect(result.json()).toMatchObject({ created: { people: 1 }, changedAcknowledged: 1 });
    expect((await preview(id)).counts).toMatchObject({ new: 0, changed: 0, unchanged: 3 });
  });

  it("a book that cannot be read is an error, never an empty list", async () => {
    const book = await bob.makeAddressBook();
    await bob.put(`${book}/ana.vcf`, vcardOf("A-1", "Ana", "Silva"), "text/vcard");
    const ctxDav = { provider: "dev" as const, davDev: DAV_SERVER, fetch: globalThis.fetch, user: USER, password: DAV_PASSWORD };
    const listed = await listCards(ctxDav, `${bob.home}${book}/`);
    expect(listed.cards).toHaveLength(1);
    await bob.remove(`${book}/`);
    await expect(listCards(ctxDav, `${bob.home}${book}/`)).rejects.toMatchObject({ status: 404 });
    await expect(multigetCards(ctxDav, `${bob.home}${book}/`, listed.cards)).rejects.toMatchObject({ status: 404 });
  });
});
