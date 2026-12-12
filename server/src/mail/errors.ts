// Every failure of a provider becomes a stable code (and at most a hint for the screen). The provider's own text
// never leaves this file: it can carry user names, internal hosts or the server's words.
import type { MailFailureCode, MailFailureHint, MailProvider } from "@philotes/shared";
import { AppError } from "../lib/errors.js";

export type Classified = { code: MailFailureCode; hint: MailFailureHint | null };

const NETWORK_CODES = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ETIMEDOUT",
  "ETIMEOUT",
  "CONNECT_TIMEOUT",
  "GREETING_TIMEOUT",
  "ECONNECTION",
  "EDNS",
  "EPIPE",
  "NoConnection",
  "EConnectionClosed",
  "StateLogout",
  "ClosedAfterConnectText",
]);

const TLS_CODES = new Set([
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "STARTTLS_INJECTION",
  "UPGRADE_TIMEOUT",
  "ETLS",
  "ClosedAfterConnectTLS",
]);

type Failure = {
  code?: string;
  message?: string;
  authenticationFailed?: boolean;
  tlsFailed?: boolean;
  responseStatus?: string;
  responseText?: string;
  response?: unknown;
  responseCode?: number;
  serverResponseCode?: string;
  mailboxMissing?: boolean;
};

const asFailure = (error: unknown): Failure => (error && typeof error === "object" ? (error as Failure) : {});

// Read only to choose a code or hint, never passed on.
const serverText = (e: Failure) => [e.responseText, typeof e.response === "string" ? e.response : ""].filter(Boolean).join(" ");

const looksLikeTls = (e: Failure) =>
  Boolean(e.tlsFailed) || (!!e.code && (TLS_CODES.has(e.code) || e.code.startsWith("ERR_SSL"))) || /self.signed|certificate|altname|ssl routines|tls/i.test(e.message ?? "");

const RATE_LIMIT_TEXT = /too many (simultaneous )?connections|rate limit|throttl|exceeded.*(limit|quota)/i;

function authHint(provider: MailProvider, text: string): MailFailureHint | null {
  if (provider === "gmail" && /application-specific password/i.test(text)) return "gmail_app_password_required";
  if (provider === "icloud") return "icloud_use_app_specific_password";
  return null;
}

function policyHint(provider: MailProvider, text: string): MailFailureHint | null {
  if (provider !== "gmail") return null;
  if (/log in via your web browser|web login required/i.test(text)) return "gmail_web_login_required";
  if (/imap access is disabled|imap.*not enabled|less secure/i.test(text)) return "gmail_imap_disabled";
  return null;
}

export function classifyImapError(error: unknown, provider: MailProvider): Classified {
  const e = asFailure(error);
  const text = serverText(e);
  // Before the generic refusal: some refusals say AUTHENTICATIONFAILED with the real reason in the text.
  const blocked = policyHint(provider, text);
  if (blocked) return { code: "POLICY_BLOCKED", hint: blocked };
  if (e.authenticationFailed) return { code: "AUTH_FAILED", hint: authHint(provider, text) };
  if (e.code === "ETHROTTLE" || RATE_LIMIT_TEXT.test(text)) return { code: "RATE_LIMITED", hint: null };
  if (looksLikeTls(e)) return { code: "TLS_FAILED", hint: null };
  if (e.code && NETWORK_CODES.has(e.code)) return { code: "HOST_UNREACHABLE", hint: null };
  return { code: "UNKNOWN", hint: null };
}

const APPLE_MAIL_DOMAINS = new Set(["icloud.com", "me.com", "mac.com"]);

export function classifySmtpError(error: unknown, provider: MailProvider, user: string): Classified {
  const e = asFailure(error);
  const text = serverText(e);
  if (e.code === "EAUTH") {
    // iCloud SMTP refuses any user but the mailbox address; "use an app-specific password" would mislead,
    // because the password is right.
    const domain = user.split("@")[1]?.toLowerCase();
    if (provider === "icloud" && !(domain && APPLE_MAIL_DOMAINS.has(domain))) return { code: "AUTH_FAILED", hint: "icloud_use_icloud_address" };
    return { code: "AUTH_FAILED", hint: authHint(provider, text) };
  }
  if (looksLikeTls(e)) return { code: "TLS_FAILED", hint: null };
  if (e.code && NETWORK_CODES.has(e.code)) return { code: "HOST_UNREACHABLE", hint: null };
  if (RATE_LIMIT_TEXT.test(text)) return { code: "RATE_LIMITED", hint: null };
  return { code: "UNKNOWN", hint: null };
}

const withDetails = (c: Classified) => ({ code: c.code, ...(c.hint ? { hint: c.hint } : {}) });

export const mailUnavailable = (c: Classified) => new AppError(502, "MAIL_UNAVAILABLE", "The mail provider could not be reached", withDetails(c));
export const mailAuthFailed = (c: Classified) => new AppError(409, "MAIL_AUTH_FAILED", "The mail provider refused the password", withDetails(c));
export const mailCommandFailed = (code?: string) =>
  new AppError(502, "MAIL_COMMAND_FAILED", "The mail server refused the command", code ? { code } : undefined);
export const mailTimeout = () => new AppError(504, "MAIL_TIMEOUT", "The mail server did not answer in time");
export const mailTooLarge = (size?: number) => new AppError(413, "MAIL_TOO_LARGE", "Too large", size === undefined ? undefined : { size });
export const mailNotFound = (what: "folder" | "message" | "attachment") => new AppError(404, "MAIL_NOT_FOUND", `The ${what} is not there`, { what });
export const uidValidityChanged = () => new AppError(409, "MAIL_UIDVALIDITY_CHANGED", "The folder changed on the server");
export const unsupportedOperation = () => new AppError(409, "MAIL_UNSUPPORTED_OPERATION", "The mail server cannot do this safely");

const OVERSIZED = new Set(["LiteralTooLarge", "ResponseTooLarge", "LineTooLarge", "TooManyTokens", "TooManyResponses"]);
export const isOversized = (error: unknown) => OVERSIZED.has(asFailure(error).code ?? "");

/** An error thrown while a command ran. A server NO/BAD keeps only its response code, never its text. */
export function mapCommandError(error: unknown, provider: MailProvider): AppError {
  if (error instanceof AppError) return error;
  const e = asFailure(error);
  if (isOversized(error)) return mailTooLarge();
  if (e.responseStatus) {
    if (e.mailboxMissing || /^NONEXISTENT$/i.test(e.serverResponseCode ?? "")) return mailNotFound("folder");
    return mailCommandFailed(e.serverResponseCode || e.responseStatus);
  }
  return mailUnavailable(classifyImapError(error, provider));
}
