// Probe for packaging/verify-linux.sh, run with the BUNDLED node. usage: node probe.mjs <logfile>
// Waits (inside this process, up to 90 s) for "Philotes is running at <url>" in the log, then checks the API and the web app.
import { readFileSync } from "node:fs";
const log = process.argv[2];
const deadline = Date.now() + 90_000;
let url;
while (Date.now() < deadline && !url) {
  try { url = /Philotes is running at (http:\/\/\S+)/.exec(readFileSync(log, "utf8"))?.[1]; } catch { /* log not there yet */ }
  if (!url) await new Promise((r) => setTimeout(r, 500));
}
if (!url) { console.log("PROBE FAIL: no 'Philotes is running at' line in", log); process.exit(1); }
const health = await fetch(new URL("/api/v1/health", url));
const root = await fetch(url);
const html = await root.text();
console.log("PROBE url", url, "health", health.status, "root", root.status, /<div id="root"/.test(html) ? "has-app-root" : "NO-APP-ROOT");
process.exit(health.status === 200 && root.status === 200 && /<div id="root"/.test(html) ? 0 : 1);
