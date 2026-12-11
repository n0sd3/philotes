// Imported first by main.tsx, before any schema exists: zod probes `new Function` when an object schema
// is created, and the page's Content-Security-Policy (no eval) makes the browser log that probe as a
// violation on every page.
import { z } from "zod";

z.config({ jitless: true });
