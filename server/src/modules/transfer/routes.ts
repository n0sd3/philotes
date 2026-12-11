import { transferMaxContentBytes, transferImportInputSchema, transferPreviewInputSchema } from "@philotes/shared";
import type { FastifyInstance } from "fastify";
import * as service from "./service.js";

// The global body limit is 1 MiB; a contact export easily exceeds it, so only the two import routes raise it.
// The file travels inside a JSON string, so escaping makes the largest importable file somewhat smaller than this.
const IMPORT_BODY_LIMIT = transferMaxContentBytes;

const stamp = (now: Date) => now.toISOString().slice(0, 10);

export default async function transferRoutes(app: FastifyInstance): Promise<void> {
  app.post("/transfer/import/preview", { bodyLimit: IMPORT_BODY_LIMIT }, async (request) =>
    service.previewImport(app.db, transferPreviewInputSchema.parse(request.body)),
  );

  app.post("/transfer/import", { bodyLimit: IMPORT_BODY_LIMIT }, async (request) =>
    service.importFile(app.db, transferImportInputSchema.parse(request.body)),
  );

  app.get("/transfer/export/vcard", async (_request, reply) => {
    const now = new Date();
    return reply
      .header("content-type", "text/vcard; charset=utf-8")
      .header("content-disposition", `attachment; filename="philotes-contacts-${stamp(now)}.vcf"`)
      .send(await service.exportVCard(app.db, now));
  });

  app.get("/transfer/export/json", async (_request, reply) => {
    const now = new Date();
    return reply
      .header("content-disposition", `attachment; filename="philotes-backup-${stamp(now)}.json"`)
      .send(await service.exportJson(app.db, now));
  });
}
