import { buildApp } from "./app.js";
import { loadConnectors } from "./channels/registry.js";
import { loadConfig } from "./config.js";
import { createDb, runMigrations } from "./db/client.js";
import { seed } from "./db/seed.js";
import { markInterruptedSends } from "./modules/conversations/service.js";
import { markInterruptedMailSends } from "./modules/mail/send.js";
import { startScheduler } from "./scheduler/index.js";

const config = loadConfig();
const { pool, db } = createDb(config.databaseUrl);
await runMigrations(db);
await seed(db);
// Before any request: only sends cut off by the previous run are still pending at this point.
await markInterruptedSends(db);
await markInterruptedMailSends(db);

const app = await buildApp({
  db,
  webDist: config.webDist,
  trustProxy: config.trustProxy,
  logLevel: config.logLevel,
  secretKey: config.secretKey,
  dataDir: config.dataDir,
  mediaMaxBytes: config.mediaMaxBytes,
  enableDemoChannel: config.enableDemoChannel,
  matrix: config.matrix,
  mailDev: config.mailDev,
  davDev: config.davDev,
});
pool.on("error", (error) => app.log.warn({ err: { message: error.message } }, "database connection lost"));
const stopScheduler = startScheduler({ pool, db, log: app.log, mail: app.mail });
await app.listen({ host: config.host, port: config.port });
await loadConnectors(app.log);
// In the background: a slow or failing connection must not delay the web app.
void app.channels.startAll().catch((error: Error) => app.log.error({ err: { message: error.message } }, "starting connections failed"));
if (!["127.0.0.1", "::1", "localhost"].includes(config.host) && !config.trustProxy) {
  app.log.warn(
    "Listening on a non-loopback address with TRUST_PROXY off. Behind a reverse proxy with HTTPS, set TRUST_PROXY=true: otherwise the session cookie loses the Secure flag and the login rate limit sees only the proxy's address. Ignore this if clients connect directly.",
  );
}

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    stopScheduler();
    await app.close();
    await pool.end();
    process.exit(0);
  });
}
