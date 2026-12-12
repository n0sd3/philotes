import type { MailAccount, MailFolder, MailListItem, MailMessage, MailMessagePage } from "@philotes/shared";

export const ACCOUNT_ID = "01900000-0000-7000-8000-0000000000a1";
export const OTHER_ACCOUNT_ID = "01900000-0000-7000-8000-0000000000a2";
export const PERSON_ID = "01900000-0000-7000-8000-0000000000b1";
// base64url("INBOX"), base64url("Sent") and base64url("Trash").
export const INBOX = "SU5CT1g";
export const SENT = "U2VudA";
export const TRASH = "VHJhc2g";

export const account = (over: Partial<MailAccount> = {}): MailAccount => ({
  id: ACCOUNT_ID,
  provider: "icloud",
  address: "me@example.com",
  status: "active",
  lastErrorCode: null,
  createdAt: "2027-03-01T10:00:00.000Z",
  updatedAt: "2027-03-01T10:00:00.000Z",
  ...over,
});

export const folder = (over: Partial<MailFolder> = {}): MailFolder => ({ id: INBOX, path: "INBOX", name: "INBOX", role: "inbox", messages: 3, unseen: 2, ...over });

export const FOLDERS: MailFolder[] = [
  folder(),
  folder({ id: SENT, path: "Sent", name: "Sent", role: "sent", messages: 1, unseen: 0 }),
  folder({ id: TRASH, path: "Trash", name: "Trash", role: "trash", messages: 0, unseen: 0 }),
];

export const listItem = (uid: number, over: Partial<MailListItem> = {}): MailListItem => ({
  uid,
  seen: true,
  flagged: false,
  answered: false,
  forwarded: false,
  draft: false,
  subject: `Subject ${uid}`,
  from: { name: "Ana Example", address: "ana@example.com" },
  to: [{ name: "", address: "me@example.com" }],
  cc: [],
  date: "2027-03-14T11:55:00.000Z",
  size: 1000,
  hasAttachments: false,
  ...over,
});

export const page = (items: MailListItem[], over: Partial<MailMessagePage> = {}): MailMessagePage => ({
  folderId: INBOX,
  uidValidity: "100",
  total: items.length,
  items,
  nextBefore: null,
  ...over,
});

export const message = (uid: number, over: Partial<MailMessage> = {}): MailMessage => ({
  ...listItem(uid),
  folderId: INBOX,
  uidValidity: "100",
  bcc: [],
  replyTo: [],
  text: "Hello there",
  html: "",
  remoteImageCount: 0,
  truncated: false,
  attachments: [],
  people: [],
  ...over,
});
