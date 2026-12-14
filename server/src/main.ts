import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { buildApp } from "./app.js";
import { loadConnectors } from "./channels/registry.js";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db/client.js";
import { seed } from "./db/seed.js";
import { listenOnFirstFree, localUrl, openBrowser, publishUrl, readOrCreateSecretKey, takeInstanceLock } from "./embedded/instance.js";
import { markInterruptedSends } from "./modules/conversations/service.js";
import { markInterruptedMailSends } from "./modules/mail/send.js";
import { startScheduler } from "./scheduler/index.js";

const config = loadConfig();
const embedded = config.mode === "embedded";

// Embedded mode: one process per data folder, decided before the database is opened.
let lock: { setUrl(url: string): void; release(): void } | null = null;
if (embedded) {
  mkdirSync(config.dataDir, { recursive: true });
  const taken = takeInstanceLock(config.dataDir);
  if (!taken.held) {
    console.log(
      taken.url
        ? `Philotes is already running at ${taken.url}`
        : `Philotes is already starting with this data folder (process ${taken.pid}): ${config.dataDir}`,
    );
    if (taken.url && config.openBrowser) openBrowser(taken.url);
    process.exit(0);
  }
  lock = taken;
  // Whatever ends the process from here on (a failed start included), the lock goes with it.
  process.on("exit", () => lock?.release());
}
const secretKey = config.secretKey ?? readOrCreateSecretKey(config.dataDir);

// Until the app exists a signal is only noted: the start finishes what it is writing (a new database takes a few
// seconds), then stops in order. Without this a Ctrl+C or a closed window during the first start kills the process
// in the middle of creating the database.
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const;
let stopRequested: string | null = null;
let onSignal = (signal: string): void => {
  stopRequested = signal;
};
for (const signal of SIGNALS) process.on(signal, () => onSignal(signal));

const database = await openDatabase(config.databaseUrl, join(config.dataDir, "db"));
const { db } = database;
const loopback = ["127.0.0.1", "::1", "localhost"].includes(config.host);
const app = await (async () => {
  await database.migrate();
  await seed(db);
  // Before any request: only sends cut off by the previous run are still pending at this point.
  await markInterruptedSends(db);
  await markInterruptedMailSends(db);
  return buildApp({
    db,
    mode: config.mode,
    shutdown: embedded ? () => void shutdown("request") : undefined,
    loopbackOnly: embedded && loopback,
    webDist: config.webDist,
    trustProxy: config.trustProxy,
    logLevel: config.logLevel,
    secretKey,
    dataDir: config.dataDir,
    mediaMaxBytes: config.mediaMaxBytes,
    enableDemoChannel: config.enableDemoChannel,
    matrix: config.matrix,
    mailDev: config.mailDev,
    davDev: config.davDev,
  });
})().catch(async (error: unknown) => {
  // A failed start still closes the database: the embedded one is a folder of files being written.
  await database.close().catch(() => undefined);
  throw error;
});
database.onConnectionError((error) => app.log.warn({ err: { message: error.message } }, "database connection lost"));
const stopScheduler = startScheduler({ db, tryExclusive: database.tryExclusive, log: app.log, mail: app.mail });

// Windows closes a console window with SIGHUP and kills the process about 10 s later: everything below has a
// deadline, and the database is closed even when the app did not finish closing (slow network calls).
const CLOSE_DEADLINE_MS = 7_000;
const DATABASE_DEADLINE_MS = 1_500;
const within = (ms: number, work: Promise<unknown>) =>
  Promise.race([work.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms))]);
let stopping = false;
async function shutdown(reason: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  app.log.info({ reason }, "shutting down");
  const closed = await within(
    CLOSE_DEADLINE_MS,
    (async () => {
      await stopScheduler();
      await app.close();
    })().catch((error: Error) => app.log.error({ err: { message: error.message } }, "closing the app failed")),
  );
  if (!closed) app.log.warn("the app did not close in time; closing the database anyway");
  if (!(await within(DATABASE_DEADLINE_MS, database.close().catch(() => undefined)))) app.log.warn("the database did not close in time");
  lock?.release();
  process.exit(0);
}
// SIGBREAK: Ctrl+Break on Windows. SIGHUP: the terminal (or the console window) went away.
onSignal = (signal) => void shutdown(signal);
if (stopRequested) await shutdown(stopRequested);

let port: number;
try {
  port = await listenOnFirstFree(app, config.host, config.ports);
} catch (error) {
  console.error(`Philotes could not start: ${(error as Error).message}`);
  await app.close().catch(() => undefined);
  await database.close().catch(() => undefined);
  process.exit(1);
}
if (embedded) {
  const url = localUrl(config.host, port);
  publishUrl(config.dataDir, lock!, url);
  console.log(`Philotes is running at ${url}`);
  if (config.openBrowser) openBrowser(url);
}
await loadConnectors(app.log, { dataDir: config.dataDir });
// In the background: starting the iCloud bridge waits for it to be ready.
void app.components.boot().catch((error: Error) => app.log.error({ err: { message: error.message } }, "starting components failed"));
// In the background: a slow or failing connection must not delay the web app.
void app.channels.startAll().catch((error: Error) => app.log.error({ err: { message: error.message } }, "starting connections failed"));
if (!loopback && embedded) {
  app.log.warn({ host: config.host }, "HOST is not a loopback address: Philotes is reachable from the network, without HTTPS. Unset HOST to keep it on this computer only.");
}
if (!loopback && !config.trustProxy) {
  app.log.warn(
    "Listening on a non-loopback address with TRUST_PROXY off. Behind a reverse proxy with HTTPS, set TRUST_PROXY=true: otherwise the session cookie loses the Secure flag and the login rate limit sees only the proxy's address. Ignore this if clients connect directly.",
  );
}
