import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb, runMigrations } from "./db/client.js";
import { seed } from "./db/seed.js";
import { startScheduler } from "./scheduler/index.js";

const config = loadConfig();
const { pool, db } = createDb(config.databaseUrl);
await runMigrations(db);
await seed(db);

const app = await buildApp({ db, webDist: config.webDist, trustProxy: config.trustProxy, logLevel: config.logLevel });
const stopScheduler = startScheduler({ pool, db, log: app.log });
await app.listen({ host: config.host, port: config.port });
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
