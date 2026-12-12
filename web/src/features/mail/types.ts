import type { MailAccount, MailFolder, MailMessage, MailSendMode } from "@philotes/shared";

/** What opens the composer: a new message, or a reply or forward of `source`. */
export type ComposeSpec = { mode: MailSendMode; account: MailAccount; source?: MailMessage };

export type Notice = { severity: "success" | "warning" | "info"; text: string };

/** What the page hands to its panes. */
export type MailCtx = {
  account: MailAccount;
  accounts: MailAccount[];
  folders: MailFolder[];
  folderId: string;
  folder: MailFolder | undefined;
  /** Phone layout: one pane at a time, the reader's actions behind a menu. */
  narrow: boolean;
  /** The search typed in the list (`?q=`). */
  q: string;
  compose: (spec: ComposeSpec) => void;
  /** The folder was renumbered on the server: close what is open, reload, say so. */
  onUidValidityChanged: () => void;
  /** Back to the folder's list (after the open message moved away, or the back button). */
  leave: () => void;
  notify: (notice: Notice) => void;
};
