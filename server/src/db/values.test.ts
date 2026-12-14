// The two database modes must hand the application the same JS values: this file runs in both
// (tools/check.sh test-server and test-server-embedded) with the same literal expectations.
import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { useTestApp } from "../test/helpers.js";
import { settings } from "./schema.js";

const ctx = useTestApp();

it("raw SQL through db.execute: int8 and numeric as strings, timestamps and dates as their text, json parsed", async () => {
  const { rows } = await ctx.db.execute(sql`
    select 9007199254740993::int8 as big, 5::int8 as small, count(*) as n, 7::int4 as i, 1.50::numeric as num,
           '2026-01-02T03:04:05.678Z'::timestamptz as ts, '2026-01-02'::date as d, '{"a":[1,"x"]}'::jsonb as j,
           array[1,2]::int8[] as arr, true as b
      from (values (1)) v`);
  expect(rows).toEqual([
    {
      big: "9007199254740993",
      small: "5",
      n: "1",
      i: 7,
      num: "1.50",
      ts: "2026-01-02 03:04:05.678+00",
      d: "2026-01-02",
      j: { a: [1, "x"] },
      arr: ["1", "2"],
      b: true,
    },
  ]);
});

it("raw SQL through the client: the same, with timestamps as Date", async () => {
  const { rows } = await ctx.pool.query("select 5::int8 as small, $1::timestamptz as ts", ["2026-01-02T03:04:05.678Z"]);
  expect(rows).toEqual([{ small: "5", ts: new Date("2026-01-02T03:04:05.678Z") }]);
});

it("typed queries: timestamps as Date, json parsed, counts as numbers", async () => {
  const at = new Date("2026-01-02T03:04:05.678Z");
  await ctx.db.insert(settings).values({ key: "k", value: { n: 1, list: ["a"] }, updatedAt: at });
  expect(await ctx.db.select().from(settings)).toEqual([{ key: "k", value: { n: 1, list: ["a"] }, updatedAt: at }]);
  expect(await ctx.db.$count(settings)).toBe(1);
  const [row] = await ctx.db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(settings);
  expect(row).toEqual({ n: 1 });
});
