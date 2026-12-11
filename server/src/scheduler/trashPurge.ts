// Deletes for good what has been in the trash for more than 30 days. Idempotent: a second run finds nothing.
import { purgeTrash, retentionCutoff } from "../modules/trash/service.js";
import type { Job } from "./jobs.js";

export const trashPurgeJob: Job = {
  name: "trashPurge",
  async run({ db, log, now }) {
    const removed = await purgeTrash(db, retentionCutoff(now));
    if (removed.people + removed.journal > 0) log.info(removed, "trash purged");
  },
};
