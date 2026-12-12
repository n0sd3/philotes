import pg from "pg";
import { expect, it } from "vitest";
import { useTestApp } from "../test/helpers.js";

const ctx = useTestApp();

it("survives the server closing an idle connection", async () => {
  const { rows } = await ctx.pool.query<{ pid: number }>("select pg_backend_pid() as pid");
  const admin = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await admin.connect();
  await admin.query("select pg_terminate_backend($1)", [rows[0]!.pid]);
  await admin.end();
  // Give the closed connection time to report its error; unhandled, it would fail the whole run.
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect((await ctx.pool.query("select 1 as one")).rows).toEqual([{ one: 1 }]);
});
