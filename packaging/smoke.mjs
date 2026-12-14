// Smoke test of an unpacked portable folder on the system it was built for, run with the folder's own Node:
//   <folder>/runtime/node packaging/smoke.mjs <folder>
// It starts Philotes the way the launcher does and checks what a first user would meet: the start, the web app,
// creating the owner, a second start, the quit route, the data surviving a restart and a kill, and the launcher
// itself. Exit 0 = every check passed. The folder must be fresh (no data/): it is never run over real data.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const folder = resolve(process.argv[2] ?? "");
const win = process.platform === "win32";
const node = join(folder, "runtime", win ? "node.exe" : "node");
const main = join(folder, "app", "server", "dist", "main.js");
const data = join(folder, "data");
const lock = join(data, "philotes.lock");
if (!existsSync(node) || !existsSync(main)) {
  console.error(`usage: <folder>/runtime/node packaging/smoke.mjs <folder>   (no Philotes folder at ${folder})`);
  process.exit(2);
}
if (existsSync(data)) {
  console.error(`${data} exists: the smoke test only runs on a freshly unpacked folder`);
  process.exit(2);
}

let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};
const OWNER = { displayName: "Smoke Owner", email: "owner@example.test", password: "correct horse battery" };
const WRITE_HEADERS = { "x-philotes-request": "1" };
// What a launcher gives the server: the data folder, and none of the machine's own settings.
const env = { ...process.env, DATA_DIR: data, PHILOTES_OPEN_BROWSER: "0" };
for (const name of ["DATABASE_URL", "SECRET_KEY", "HOST", "PORT", "NODE_ENV", "NODE_OPTIONS", "TRUST_PROXY", "WEB_DIST"]) delete env[name];

function start(command = node, args = [main]) {
  const began = Date.now();
  const child = spawn(command, args, { cwd: folder, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  let ended = false;
  const exited = new Promise((done) => child.once("exit", (code, signal) => ((ended = true), done(code ?? signal))));
  /** The URL of the line "Philotes is running at ..." (a server of its own, not "already running"), or null after 2 minutes. */
  const url = async () => {
    while (Date.now() - began < 120_000) {
      const found = /Philotes is running at (http:\/\/\S+)/.exec(output)?.[1];
      if (found) return found;
      if (ended) return null;
      await new Promise((r) => setTimeout(r, 200));
    }
    return null;
  };
  return { child, exited, url, output: () => output, ms: () => Date.now() - began };
}
const within = (promise, ms) => Promise.race([promise, new Promise((r) => setTimeout(() => r("timeout"), ms))]);
const call = async (url, path, { method = "GET", cookie, body } = {}) => {
  const response = await fetch(new URL(path, url), {
    method,
    // No content type without a body: the server refuses an empty JSON body.
    headers: { ...(method === "GET" ? {} : WRITE_HEADERS), ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON (the web app's HTML)
  }
  return { status: response.status, json, text, cookie: response.headers.getSetCookie()[0]?.split(";")[0] };
};
const tail = (run) => run.output().split("\n").slice(-12).join("\n");

try {
  console.log(`== ${process.platform}-${process.arch}, node ${process.version}, folder ${folder}`);
  const first = start();
  const url = await first.url();
  check(!!url, `first start prints its address (${first.ms()} ms)`);
  if (!url) throw new Error(`the server did not start:\n${tail(first)}`);
  check(/^http:\/\/127\.0\.0\.1:37\d\d$/.test(url), `it listens on this computer only: ${url}`);
  check((await call(url, "/api/v1/health")).status === 200, "health answers 200");
  check(/<div id="root"/.test((await call(url, "/")).text), "the web app is served");
  check((await call(url, "/api/v1/setup/status")).json?.needsSetup === true, "a fresh folder asks for the owner");
  const setup = await call(url, "/api/v1/setup", { method: "POST", body: OWNER });
  check(setup.status === 201 && !!setup.cookie, `the owner is created (${setup.status})`);
  const info = (await call(url, "/api/v1/system/info", { cookie: setup.cookie })).json;
  check(info?.mode === "embedded" && info?.canShutdown === true, `system info: mode ${info?.mode}, version ${info?.version}`);
  check(resolve(info?.dataDir ?? "") === data, "the data folder is the one inside the folder");
  check(existsSync(join(data, "secret.key")) && existsSync(join(data, "db", "PG_VERSION")), "data/ holds the key and the database");

  const second = start();
  check((await within(second.exited, 60_000)) === 0 && /already running/.test(second.output()), "a second start says it is already running and exits 0");

  check((await call(url, "/api/v1/system/shutdown", { method: "POST", cookie: setup.cookie })).status === 202, "the quit route answers 202");
  check((await within(first.exited, 20_000)) === 0, "the server then exits 0");
  check(!existsSync(lock), "and leaves no lock file");

  const again = start();
  const url2 = await again.url();
  check(!!url2, `second run starts (${again.ms()} ms)`);
  if (!url2) throw new Error(`the server did not start again:\n${tail(again)}`);
  check((await call(url2, "/api/v1/setup/status")).json?.needsSetup === false, "the owner is still there");
  check((await call(url2, "/api/v1/auth/login", { method: "POST", body: { email: OWNER.email, password: OWNER.password } })).status === 200, "and can sign in");
  again.child.kill("SIGKILL");
  await within(again.exited, 20_000);
  check(existsSync(lock), "a killed server leaves its lock behind");

  // The launcher itself, over the lock the kill left: it must take the dead lock over and start.
  const launcher = win ? start(process.env.ComSpec ?? "cmd.exe", ["/d", "/c", "Philotes.cmd"]) : start(join(folder, process.platform === "darwin" ? "Philotes.command" : "philotes.sh"), []);
  const url3 = await launcher.url();
  check(!!url3, `the launcher starts it after the kill (${launcher.ms()} ms)`);
  if (!url3) throw new Error(`the launcher did not start the server:\n${tail(launcher)}`);
  const login = await call(url3, "/api/v1/auth/login", { method: "POST", body: { email: OWNER.email, password: OWNER.password } });
  check(login.status === 200 && !!login.cookie, "the data survived the kill (sign-in works)");
  check((await call(url3, "/api/v1/system/shutdown", { method: "POST", cookie: login.cookie })).status === 202, "quit through the launcher's server");
  check((await within(launcher.exited, 30_000)) === 0, "the launcher exits 0");
  check(!existsSync(lock), "no lock file is left");
} catch (error) {
  check(false, error.message);
}
console.log(failures ? `SMOKE FAILED: ${failures}` : "SMOKE OK");
process.exit(failures ? 1 : 0);
