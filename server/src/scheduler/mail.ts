// New mail in each inbox, self-heal of refused passwords and the purge of old send keys (mail/watch.ts).
import { runMailWatch } from "../mail/watch.js";
import type { Job } from "./jobs.js";

export const mailJob: Job = {
  name: "mail",
  async run({ mail, now }) {
    if (mail) await runMailWatch(mail, now);
  },
};
