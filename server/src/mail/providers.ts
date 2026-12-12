// The mail providers Philotes knows, as constants: the owner never types a host. Because the hosts are fixed
// (and the dev host comes only from the environment), there is no outbound-host guard.
import { isIP } from "node:net";
import type { MailProvider } from "@philotes/shared";
import type { Readable } from "node:stream";
import { ImapFlow, type ImapFlowOptions } from "imapflow";
import { createTransport } from "nodemailer";

export type MailSecurity = "tls" | "starttls" | "plain";
export type MailEndpoint = { host: string; port: number; security: MailSecurity };
/** `plain` exists only for the development server: the registry type makes it impossible for real providers. */
type SecureEndpoint = MailEndpoint & { security: "tls" | "starttls" };
export type MailDevEndpoints = { imap: MailEndpoint; smtp: MailEndpoint };

/** probe: look for the copy in Sent and append it only when missing; provider: the provider keeps what its SMTP sends. */
export type SentCopyRule = "probe" | "provider";

type ProviderRule = { imapUser: "local_part_then_email" | "email"; sentCopy: SentCopyRule };

const REGISTRY = {
  icloud: {
    imap: { host: "imap.mail.me.com", port: 993, security: "tls" },
    smtp: { host: "smtp.mail.me.com", port: 587, security: "starttls" },
    imapUser: "local_part_then_email",
    sentCopy: "probe",
  },
  gmail: {
    imap: { host: "imap.gmail.com", port: 993, security: "tls" },
    smtp: { host: "smtp.gmail.com", port: 465, security: "tls" },
    imapUser: "email",
    sentCopy: "provider",
  },
} satisfies Record<Exclude<MailProvider, "dev">, ProviderRule & { imap: SecureEndpoint; smtp: SecureEndpoint }>;

const DEV_RULE: ProviderRule = { imapUser: "email", sentCopy: "probe" };

const ruleOf = (provider: MailProvider): ProviderRule => (provider === "dev" ? DEV_RULE : REGISTRY[provider]);

/** Both endpoints of a provider, or null for `dev` when the installation does not offer it. */
export function endpointsFor(provider: MailProvider, mailDev: MailDevEndpoints | null): MailDevEndpoints | null {
  if (provider === "dev") return mailDev;
  const { imap, smtp } = REGISTRY[provider];
  return { imap, smtp };
}

/** IMAP users to try, in order. iCloud logs in with the local part, and some accounts only with the full address. */
export function imapUserCandidates(provider: MailProvider, address: string): string[] {
  if (ruleOf(provider).imapUser === "email") return [address];
  return [...new Set([address.split("@")[0]!, address])];
}

export const sentCopyRule = (provider: MailProvider): SentCopyRule => ruleOf(provider).sentCopy;

/** Times and sizes of the mail code. The one mutable object: tests lower values, like CHANNEL_LIMITS. */
export const MAIL_LIMITS = {
  connectMs: 15_000,
  commandMs: 30_000,
  transferMs: 120_000,
  // Above the one-minute job on purpose: the new-mail STATUS reuses the open command connection.
  commandIdleMs: 150_000,
  transferIdleMs: 45_000,
  socketIdleMs: 300_000,
  probeMs: 20_000,
  // A server may ignore LOGOUT: past this the socket is closed, so a dropped connection never outlives its slot.
  logoutMs: 3_000,
  probePhaseMs: 10_000,
  smtpMs: 30_000,
  // A hostile server cannot make one literal or one response exhaust memory.
  maxLiteralBytes: 26 * 1024 * 1024,
  maxResponseBytes: 32 * 1024 * 1024,
  messageMaxBytes: 25 * 1024 * 1024,
  partialReadBytes: 512 * 1024,
  bodyPartMaxBytes: 4 * 1024 * 1024,
  textMaxChars: 500_000,
  inlineImageMaxBytes: 300 * 1024,
  inlineTotalMaxBytes: 2 * 1024 * 1024,
  sanitizerInputMaxChars: 1.5 * 1024 * 1024,
  sanitizerPasses: 5,
  sanitizerLargeChars: 500_000,
  attachmentMaxBytes: 25 * 1024 * 1024,
  memoEntries: 20,
  memoTtlMs: 120_000,
  memoMaxChars: 24_000_000,
  memoMessageMaxChars: 3_000_000,
  personMemoMs: 60_000,
  foldersMax: 300,
  foldersCounted: 40,
  folderListMs: 60_000,
  searchWindow: 2000,
  searchWindows: 20,
  searchPage: 20,
  actionUids: 100,
  personAddresses: 10,
  personWindowDays: 365,
  sentProbeTries: 4,
  sentProbeDelayMs: 1500,
  sendsInFlight: 2,
  payloadBytes: 400 * 1024,
  watchBudgetMs: 25_000,
  recheckMs: 30 * 60_000,
  authConfirmFailures: 3,
  authConfirmSpanMs: 10 * 60_000,
  authForgetMs: 60 * 60_000,
  sendRetentionDays: 7,
};

/** Certificates are always verified. */
export function tlsOptions(host: string) {
  return { rejectUnauthorized: true, minVersion: "TLSv1.2" as const, ...(isIP(host) ? {} : { servername: host }) };
}

/**
 * Options of one IMAP connection. STARTTLS is required, never opportunistic: left unset, imapflow logs in over
 * clear text when the server does not offer it. `plain` switches it off explicitly (the dev server offers STARTTLS
 * with a self-signed certificate, so an opportunistic upgrade would fail).
 */
export function imapOptions(
  endpoint: MailEndpoint,
  auth: { user: string; pass: string },
  extra: Pick<ImapFlowOptions, "verifyOnly" | "connectionTimeout" | "greetingTimeout" | "socketTimeout">,
): ImapFlowOptions {
  return {
    host: endpoint.host,
    port: endpoint.port,
    secure: endpoint.security === "tls",
    ...(endpoint.security === "tls" ? {} : { doSTARTTLS: endpoint.security === "starttls" }),
    tls: tlsOptions(endpoint.host),
    auth,
    logger: false,
    disableAutoIdle: true,
    maxLiteralSize: MAIL_LIMITS.maxLiteralBytes,
    maxResponseSize: MAIL_LIMITS.maxResponseBytes,
    ...extra,
  };
}

/** Options of one SMTP transport; same TLS rules as IMAP (`requireTLS` for STARTTLS, `ignoreTLS` only for plain). */
export function smtpOptions(endpoint: MailEndpoint, auth: { user: string; pass: string }, timeouts: { connectMs: number; socketMs: number }) {
  return {
    host: endpoint.host,
    port: endpoint.port,
    secure: endpoint.security === "tls",
    ...(endpoint.security === "starttls" ? { requireTLS: true } : {}),
    ...(endpoint.security === "plain" ? { ignoreTLS: true } : {}),
    tls: tlsOptions(endpoint.host),
    auth,
    connectionTimeout: timeouts.connectMs,
    greetingTimeout: timeouts.connectMs,
    socketTimeout: timeouts.socketMs,
    logger: false,
  };
}

/** The part of a nodemailer transport the mail code uses. */
export type SmtpTransport = {
  verify(): Promise<unknown>;
  sendMail(mail: { envelope: { from: string; to: string[] }; raw: Readable }): Promise<{ accepted: unknown[]; rejected: unknown[] }>;
  close(): void;
};

/** How connections are made; tests inject stubs. */
export type MailConnectors = {
  createImapClient(options: ImapFlowOptions): ImapFlow;
  createTransport(options: ReturnType<typeof smtpOptions>): SmtpTransport;
};

export const defaultConnectors: MailConnectors = {
  createImapClient: (options) => new ImapFlow(options),
  createTransport: (options) => createTransport(options),
};
