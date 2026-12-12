// Seeds the throwaway DAV server of tools/check.sh with a few calendars, events and cards for ana@example.com, so
// the calendar and the contacts import can be looked at in a browser. Development only; never point it at iCloud.
//   PHILOTES_WITH_DAV=1 tools/check.sh run node server/scripts/dav-seed.mjs
// With SEED_DATABASE=<name>, that database is also dropped and created again on the throwaway Postgres, empty.
import pg from "pg";

if (process.env.SEED_DATABASE) {
  if (!/^[a-z_][a-z0-9_]*$/.test(process.env.SEED_DATABASE) || !process.env.TEST_DATABASE_URL) throw new Error("SEED_DATABASE needs a plain name and TEST_DATABASE_URL");
  const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await client.connect();
  await client.query(`drop database if exists ${process.env.SEED_DATABASE} with (force)`);
  await client.query(`create database ${process.env.SEED_DATABASE}`);
  await client.end();
}

const base = process.env.TEST_DAV_URL;
if (!base) throw new Error("TEST_DAV_URL is not set; run through PHILOTES_WITH_DAV=1 tools/check.sh run");
const user = "ana@example.com";
const auth = `Basic ${Buffer.from(`${user}:${process.env.TEST_DAV_PASSWORD || "philotes-dev-only"}`).toString("base64")}`;
const home = `${base.replace(/\/+$/, "")}/${user}/`;

async function send(method, path, body, headers = {}) {
  const res = await fetch(`${home}${path}`, { method, headers: { authorization: auth, ...headers }, body });
  if (![200, 201, 204].includes(res.status)) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
}

const calendar = (slug, name, color, components = ["VEVENT"]) =>
  send(
    "MKCALENDAR",
    `${slug}/`,
    `<?xml version="1.0"?><c:mkcalendar xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:ic="http://apple.com/ns/ical/"><d:set><d:prop><d:displayname>${name}</d:displayname><ic:calendar-color>${color}</ic:calendar-color><c:supported-calendar-component-set>${components.map((c) => `<c:comp name="${c}"/>`).join("")}</c:supported-calendar-component-set></d:prop></d:set></c:mkcalendar>`,
    { "content-type": "application/xml" },
  );

const now = new Date();
const ym = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
const day = (d) => `${ym}${String(d).padStart(2, "0")}`;
const ics = (uid, ...lines) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Seed//Seed//EN", "BEGIN:VEVENT", `UID:${uid}`, "DTSTAMP:20260101T000000Z", ...lines, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
const event = (cal, uid, ...lines) => send("PUT", `${cal}/${uid}.ics`, ics(uid, ...lines), { "content-type": "text/calendar; charset=utf-8" });

await calendar("home", "Home", "#1BADF8FF");
await calendar("work", "Work", "#FF2968FF");
await calendar("tasks", "Tasks", "#CC73E1FF", ["VTODO"]);

await event("home", "seed-dentist", "SUMMARY:Dentist", "LOCATION:Clinic on Main Street", "DESCRIPTION:Bring the insurance card", `DTSTART;TZID=Europe/Berlin:${day(3)}T090000`, `DTEND;TZID=Europe/Berlin:${day(3)}T100000`, "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT30M", "DESCRIPTION:Dentist", "END:VALARM");
await event("home", "seed-trip", "SUMMARY:Weekend trip", `DTSTART;VALUE=DATE:${day(12)}`, `DTEND;VALUE=DATE:${day(15)}`);
await event("home", "seed-choir", "SUMMARY:Choir rehearsal", `DTSTART;TZID=Europe/Berlin:${day(1)}T190000`, `DTEND;TZID=Europe/Berlin:${day(1)}T210000`, "RRULE:FREQ=WEEKLY", `EXDATE;TZID=Europe/Berlin:${day(15)}T190000`);
await event("home", "seed-birthday", "SUMMARY:Bruno's birthday", `DTSTART;VALUE=DATE:${day(20)}`, `DTEND;VALUE=DATE:${day(21)}`, "RRULE:FREQ=YEARLY");
await event("work", "seed-call", "SUMMARY:Call with the New York office", `DTSTART;TZID=America/New_York:${day(9)}T110000`, `DTEND;TZID=America/New_York:${day(9)}T120000`);
await event("work", "seed-review", "SUMMARY:Quarterly review", `DTSTART;TZID=Europe/Berlin:${day(17)}T140000`, `DTEND;TZID=Europe/Berlin:${day(17)}T153000`, "ORGANIZER;CN=Bob:mailto:bob@example.com", "ATTENDEE;CN=Ana:mailto:ana@example.com");
await event("work", "seed-standup", "SUMMARY:Stand-up", `DTSTART;TZID=Europe/Berlin:${day(2)}T093000`, `DTEND;TZID=Europe/Berlin:${day(2)}T094500`, "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE");

await send(
  "MKCOL",
  "contacts/",
  `<?xml version="1.0"?><d:mkcol xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav"><d:set><d:prop><d:resourcetype><d:collection/><card:addressbook/></d:resourcetype><d:displayname>Contacts</d:displayname></d:prop></d:set></d:mkcol>`,
  { "content-type": "application/xml" },
);
const card = (name, ...lines) => send("PUT", `contacts/${name}.vcf`, ["BEGIN:VCARD", "VERSION:3.0", ...lines, "END:VCARD", ""].join("\r\n"), { "content-type": "text/vcard; charset=utf-8" });
await card("bruno", "UID:seed-bruno", "N:Costa;Bruno;;;", "FN:Bruno Costa", "TEL;type=CELL:+1 555 0101", "EMAIL;type=INTERNET:bruno@example.com", "BDAY:1990-04-02");
await card("carla", "UID:seed-carla", "N:Dias;Carla;;;", "FN:Carla Dias", "EMAIL;type=INTERNET:carla@example.com", "ORG:Example Corp;", "TITLE:Designer");
await card("diego", "UID:seed-diego", "N:Lima;Diego;;;", "FN:Diego Lima", "TEL;type=HOME:+1 555 0103", "ADR;type=HOME:;;1 Main Street;Springfield;;12345;USA");
await card("elena", "UID:seed-elena", "N:Rocha;Elena;;;", "FN:Elena Rocha", "NOTE:Met at the conference", "URL:https://example.com/elena");
await card("family", "UID:seed-family", "X-ADDRESSBOOKSERVER-KIND:group", "N:Family;;;;", "FN:Family", "X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:seed-bruno", "X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:seed-diego");

console.log("seeded ana@example.com: 3 calendars (one task list), 7 events, 5 cards (one of them a group)");
