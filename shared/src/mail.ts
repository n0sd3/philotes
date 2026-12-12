// API contract of the "mail" feature (v0.4): the owner's mailboxes, read and written live over IMAP and SMTP.
// Nothing of a mailbox is stored: a message is addressed by account, folder, uid validity and uid.
import { z } from "zod";
import { idSchema } from "./common.js";
import { messageClientIdSchema } from "./conversations.js";

// ---- providers and accounts ----

/** "dev" exists only when the server was started with MAIL_DEV_HOST (never in production). */
export const mailProviders = ["icloud", "gmail", "dev"] as const;
export const mailProviderSchema = z.enum(mailProviders);
export type MailProvider = z.infer<typeof mailProviderSchema>;

/** auth_error: the provider refused the stored password (confirmed) or it cannot be opened; nothing is asked of the provider until it heals. */
export const mailAccountStatuses = ["active", "auth_error"] as const;
export const mailAccountStatusSchema = z.enum(mailAccountStatuses);
export type MailAccountStatus = z.infer<typeof mailAccountStatusSchema>;

/** Why talking to the provider failed. Only these codes ever leave the server, never the provider's own text. */
export const mailFailureCodes = ["AUTH_FAILED", "TLS_FAILED", "HOST_UNREACHABLE", "POLICY_BLOCKED", "RATE_LIMITED", "UNKNOWN"] as const;
export const mailFailureCodeSchema = z.enum(mailFailureCodes);
export type MailFailureCode = z.infer<typeof mailFailureCodeSchema>;

/** A more precise reason for some failures, translated by the web. */
export const mailFailureHints = [
  "gmail_app_password_required",
  "gmail_web_login_required",
  "gmail_imap_disabled",
  "icloud_use_app_specific_password",
  "icloud_use_icloud_address",
] as const;
export const mailFailureHintSchema = z.enum(mailFailureHints);
export type MailFailureHint = z.infer<typeof mailFailureHintSchema>;

/** `lastErrorCode` of an account: a failure code, or SECRET_UNREADABLE when the sealed password cannot be opened (SECRET_KEY changed). */
export const mailAccountErrorCodes = [...mailFailureCodes, "SECRET_UNREADABLE"] as const;

/** One mailbox address. Strict on purpose: anything else is refused instead of being guessed at. */
export const mailAddressSchema = z
  .string()
  .trim()
  .max(254)
  .regex(/^[^\s@<>()[\]\\,;:"]{1,64}@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/, "Invalid e-mail address");

/** The password never leaves the server: no route returns it, not even masked. */
export const mailAccountSchema = z.object({
  id: idSchema,
  provider: mailProviderSchema,
  /** Lower case. */
  address: z.string(),
  status: mailAccountStatusSchema,
  lastErrorCode: z.enum(mailAccountErrorCodes).nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type MailAccount = z.infer<typeof mailAccountSchema>;

/** GET /mail/accounts: the accounts and the providers this installation offers. */
export type MailAccountList = { items: MailAccount[]; providers: MailProvider[] };

const mailPasswordSchema = z.string().min(1).max(512);

/** POST /mail/accounts. The login is tested (IMAP and SMTP) before anything is saved. */
export const mailAccountCreateInputSchema = z.object({
  provider: mailProviderSchema,
  address: mailAddressSchema,
  password: mailPasswordSchema,
});
export type MailAccountCreateInput = z.infer<typeof mailAccountCreateInputSchema>;

/** PATCH /mail/accounts/:id: a new app password, tested before it replaces the stored one. */
export const mailAccountPasswordInputSchema = z.object({ password: mailPasswordSchema });
export type MailAccountPasswordInput = z.infer<typeof mailAccountPasswordInputSchema>;

/** Outcome of one login test. */
export const mailProbeSchema = z.object({
  ok: z.boolean(),
  code: mailFailureCodeSchema.nullable(),
  hint: mailFailureHintSchema.nullable(),
});
export type MailProbe = z.infer<typeof mailProbeSchema>;

/** POST /mail/accounts/:id/test, and `details.test` of 400 MAIL_LOGIN_FAILED. */
export const mailLoginTestSchema = z.object({ imap: mailProbeSchema, smtp: mailProbeSchema });
export type MailLoginTest = z.infer<typeof mailLoginTestSchema>;

// ---- folders and messages ----

/** A folder path travels as base64url of its UTF-8 text: safe in a URL, whatever the folder is called. */
export const mailFolderIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,700}$/);
/** base64url("INBOX"): the one folder name the protocol fixes. */
export const MAIL_INBOX_FOLDER_ID = "SU5CT1g";
/** UIDVALIDITY of a folder, as decimal text (it does not fit every number type). */
export const mailUidValiditySchema = z.string().regex(/^\d{1,20}$/);
export const mailUidSchema = z.coerce.number().int().min(1).max(4294967295);
/** A MIME part number of a message, e.g. "2" or "1.3". */
export const mailPartSchema = z.string().regex(/^\d{1,4}(\.\d{1,4}){0,9}$/);

export const mailFolderRoles = ["inbox", "drafts", "sent", "archive", "junk", "trash", "all", "flagged", "important", "other"] as const;
export const mailFolderRoleSchema = z.enum(mailFolderRoles);
export type MailFolderRole = z.infer<typeof mailFolderRoleSchema>;

export const mailFolderSchema = z.object({
  id: mailFolderIdSchema,
  path: z.string(),
  /** Last segment of the path, as the server names it; the web translates folders with a role. */
  name: z.string(),
  role: mailFolderRoleSchema,
  /** Null when the server did not say (or the folder was not counted). */
  messages: z.number().int().nullable(),
  unseen: z.number().int().nullable(),
});
export type MailFolder = z.infer<typeof mailFolderSchema>;
export type MailFolderList = { items: MailFolder[] };

/** Counts of the folders an action touched, so the screen updates them without listing again. */
export const mailFolderCountSchema = z.object({
  folderId: mailFolderIdSchema,
  messages: z.number().int().nullable(),
  unseen: z.number().int().nullable(),
});
export type MailFolderCount = z.infer<typeof mailFolderCountSchema>;

export const mailAddressViewSchema = z.object({ name: z.string(), address: z.string() });
export type MailAddress = z.infer<typeof mailAddressViewSchema>;

/** One row of a folder list: headers, flags and structure only, never the body. */
export const mailListItemSchema = z.object({
  uid: z.number().int(),
  seen: z.boolean(),
  flagged: z.boolean(),
  answered: z.boolean(),
  forwarded: z.boolean(),
  draft: z.boolean(),
  subject: z.string(),
  from: mailAddressViewSchema.nullable(),
  to: z.array(mailAddressViewSchema),
  cc: z.array(mailAddressViewSchema),
  /** Date header; null when missing or unreadable. */
  date: z.iso.datetime().nullable(),
  size: z.number().int(),
  hasAttachments: z.boolean(),
});
export type MailListItem = z.infer<typeof mailListItemSchema>;

/** GET .../folders/:folderId/messages: `q` searches the folder (the newest first); without it, the folder from the newest. */
export const mailMessageListParamsSchema = z.object({
  /** `nextBefore` of the previous page. */
  before: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  q: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[^\p{Cc}]*$/u, "Control characters are not allowed")
    .optional(),
});
export type MailMessageListParams = z.infer<typeof mailMessageListParamsSchema>;

export const mailMessagePageSchema = z.object({
  folderId: mailFolderIdSchema,
  uidValidity: mailUidValiditySchema,
  /** Messages in the folder, or matches of a search that covered the whole folder; null when a search stopped early. */
  total: z.number().int().nullable(),
  /** Newest first. */
  items: z.array(mailListItemSchema),
  /** Cursor of the next (older) page; null at the end. */
  nextBefore: z.number().int().nullable(),
});
export type MailMessagePage = z.infer<typeof mailMessagePageSchema>;

export const mailAttachmentSchema = z.object({
  part: mailPartSchema,
  filename: z.string(),
  contentType: z.string(),
  /** As the server announces it (encoded size, roughly a third above the file). */
  size: z.number().int(),
  /** An image referenced by the body. */
  inline: z.boolean(),
  /** Already shown inside the body: the screen does not list it again. */
  embedded: z.boolean(),
});
export type MailAttachment = z.infer<typeof mailAttachmentSchema>;

/** A sender or recipient whose address is an e-mail contact point of exactly one person outside the trash. */
export const mailPersonLinkSchema = z.object({ address: z.string(), personId: idSchema, displayName: z.string() });
export type MailPersonLink = z.infer<typeof mailPersonLinkSchema>;

/** GET .../messages/:uidValidity/:uid */
export const mailMessageSchema = mailListItemSchema.extend({
  folderId: mailFolderIdSchema,
  uidValidity: mailUidValiditySchema,
  /** Only the server's own copy shows it (sent and drafts). */
  bcc: z.array(mailAddressViewSchema),
  replyTo: z.array(mailAddressViewSchema),
  /** Plain text: the text part, or text derived from the HTML. Never empty when there is HTML. */
  text: z.string(),
  /** Sanitised fragment, or "". Remote images are inert (`data-remote-src`), inline images are `data:` URIs. */
  html: z.string(),
  remoteImageCount: z.number().int(),
  /** The body was cut at a size limit. */
  truncated: z.boolean(),
  attachments: z.array(mailAttachmentSchema),
  people: z.array(mailPersonLinkSchema),
});
export type MailMessage = z.infer<typeof mailMessageSchema>;

// ---- actions on messages (one or several, by uid, in one folder) ----

export const MAIL_MAX_UIDS = 100;
const mailUidsSchema = z.array(mailUidSchema).min(1).max(MAIL_MAX_UIDS);

/** The only flags the owner sets by hand; \Answered and $Forwarded are set by sending. */
export const mailFlagNames = ["seen", "flagged"] as const;
export const mailFlagNameSchema = z.enum(mailFlagNames);
export type MailFlagName = z.infer<typeof mailFlagNameSchema>;

/** POST .../folders/:folderId/flags */
export const mailFlagsInputSchema = z
  .object({
    uidValidity: mailUidValiditySchema,
    uids: mailUidsSchema,
    add: z.array(mailFlagNameSchema).max(2).default([]),
    remove: z.array(mailFlagNameSchema).max(2).default([]),
  })
  .refine((v) => v.add.length + v.remove.length > 0, { message: "Nothing to change", path: ["add"] });
export type MailFlagsInput = z.input<typeof mailFlagsInputSchema>;
export type MailFlagsResult = { updated: number; counts: MailFolderCount[] };

/** Destinations the owner may name by role. "archive" is the archive folder, or Gmail's All Mail. */
export const mailMoveRoles = ["archive", "trash", "junk", "inbox"] as const;

/** POST .../folders/:folderId/move */
export const mailMoveInputSchema = z.object({
  uidValidity: mailUidValiditySchema,
  uids: mailUidsSchema,
  to: z.union([z.object({ role: z.enum(mailMoveRoles) }).strict(), z.object({ folderId: mailFolderIdSchema }).strict()]),
});
export type MailMoveInput = z.infer<typeof mailMoveInputSchema>;
export type MailMoveResult = { moved: number; destination: { folderId: string; role: MailFolderRole }; counts: MailFolderCount[] };

/** POST .../folders/:folderId/delete: to the trash, or for good when the folder is the trash. */
export const mailDeleteInputSchema = z.object({ uidValidity: mailUidValiditySchema, uids: mailUidsSchema });
export type MailDeleteInput = z.infer<typeof mailDeleteInputSchema>;
export type MailDeleteResult = { deleted: number; permanent: boolean; counts: MailFolderCount[] };

// ---- sending ----

/** Checked by the web before sending and enforced by the server. */
export const MAIL_SEND_LIMITS = {
  recipients: 100,
  subjectChars: 200,
  textChars: 200_000,
  files: 10,
  /** All attachments of one message together. */
  attachmentBytes: 15 * 1024 * 1024,
} as const;

export const mailSendModes = ["new", "reply", "replyAll", "forward"] as const;
export const mailSendModeSchema = z.enum(mailSendModes);
export type MailSendMode = z.infer<typeof mailSendModeSchema>;

export const mailRecipientSchema = z.object({
  name: z
    .string()
    .trim()
    .max(120)
    .regex(/^[^\p{Cc}]*$/u, "Control characters are not allowed")
    .default(""),
  address: mailAddressSchema,
});
export type MailRecipient = z.input<typeof mailRecipientSchema>;

/** The message a reply or forward comes from. Its threading headers are read live from the server, never sent by the client. */
export const mailMessageRefSchema = z.object({
  folderId: mailFolderIdSchema,
  uidValidity: mailUidValiditySchema,
  uid: mailUidSchema,
});
export type MailMessageRef = z.infer<typeof mailMessageRefSchema>;

/** The `payload` field (JSON) of POST /mail/accounts/:id/send; the files follow as `attachments` parts. */
export const mailSendInputSchema = z
  .object({
    clientId: messageClientIdSchema,
    mode: mailSendModeSchema,
    to: z.array(mailRecipientSchema).min(1),
    cc: z.array(mailRecipientSchema).default([]),
    bcc: z.array(mailRecipientSchema).default([]),
    subject: z
      .string()
      .trim()
      .max(MAIL_SEND_LIMITS.subjectChars)
      .regex(/^[^\p{Cc}]*$/u, "Control characters are not allowed")
      .default(""),
    /** Plain text; the web adds the quote of a reply and the block of a forward. */
    text: z.string().max(MAIL_SEND_LIMITS.textChars),
    source: mailMessageRefSchema.optional(),
  })
  .refine((v) => v.to.length + v.cc.length + v.bcc.length <= MAIL_SEND_LIMITS.recipients, {
    message: "Too many recipients",
    path: ["to"],
  })
  .refine((v) => (v.mode === "new") === !v.source, { message: "A reply or forward needs its source; a new message has none", path: ["source"] });
export type MailSendInput = z.input<typeof mailSendInputSchema>;

/** Where the copy in Sent came from: kept by the provider, appended by us, no Sent folder, or the copy failed (the message went). */
export const mailSentCopies = ["provider", "appended", "skipped", "failed"] as const;

export const mailSendResultSchema = z.object({
  messageId: z.string(),
  /** Addresses the SMTP server refused while accepting the others. */
  rejected: z.array(z.string()),
  sentCopy: z.enum(mailSentCopies),
  /** True when this clientId was already sent: nothing went out again. */
  duplicate: z.boolean(),
});
export type MailSendResult = z.infer<typeof mailSendResultSchema>;

// ---- a person's e-mail and the unread count ----

/** GET /people/:id/email */
export const personMailParamsSchema = z.object({ limit: z.coerce.number().int().min(1).max(25).default(10) });
export type PersonMailParams = z.infer<typeof personMailParamsSchema>;

export const personMailItemSchema = z.object({
  accountId: idSchema,
  folderId: mailFolderIdSchema,
  folderRole: mailFolderRoleSchema,
  uidValidity: mailUidValiditySchema,
  uid: z.number().int(),
  subject: z.string(),
  from: mailAddressViewSchema.nullable(),
  to: z.array(mailAddressViewSchema),
  date: z.iso.datetime().nullable(),
  seen: z.boolean(),
  hasAttachments: z.boolean(),
  /** "in": sent by one of the person's addresses; "out": anything else (sent to them). */
  direction: z.enum(["in", "out"]),
});
export type PersonMailItem = z.infer<typeof personMailItemSchema>;

/** Newest first. An account that could not be searched is listed in `failures` (a MAIL_* error code); the others still answer. */
export type PersonMailList = { items: PersonMailItem[]; failures: Array<{ accountId: string; code: string }> };

/** GET /mail/unread: unread messages in each active account's inbox, as last seen by the new-mail job (null = not seen yet). */
export type MailUnread = { total: number; accounts: Array<{ accountId: string; unseen: number | null }> };
