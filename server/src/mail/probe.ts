// Login tests that save nothing: an IMAP login that logs out at once (through the user candidates) and an SMTP
// verify. Results carry codes only, never the password or the server's text.
import type { MailProbe, MailProvider } from "@philotes/shared";
import { classifyImapError, classifySmtpError } from "./errors.js";
import { MAIL_LIMITS, type MailConnectors, type MailEndpoint, imapOptions, smtpOptions } from "./providers.js";

class ProbeTimeout extends Error {
  code = "ETIMEOUT";
}

async function withDeadline<T>(work: Promise<T>, onTimeout: () => void, ms: number = MAIL_LIMITS.probeMs): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          onTimeout();
          reject(new ProbeTimeout("timeout"));
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const safeClose = (target: { close(): void }) => {
  try {
    target.close();
  } catch {
    // already closed
  }
};

/** The first user that logs in; only an authentication refusal moves on to the next candidate. */
export async function probeImap(
  connectors: MailConnectors,
  provider: MailProvider,
  endpoint: MailEndpoint,
  users: string[],
  password: string,
): Promise<MailProbe & { user: string | null }> {
  let last: MailProbe = { ok: false, code: "UNKNOWN", hint: null };
  // One deadline for the whole call, not one per user candidate.
  const until = Date.now() + MAIL_LIMITS.probeMs;
  for (const user of users) {
    const client = connectors.createImapClient(
      imapOptions(endpoint, { user, pass: password }, { verifyOnly: true, connectionTimeout: MAIL_LIMITS.probePhaseMs, greetingTimeout: MAIL_LIMITS.probePhaseMs, socketTimeout: MAIL_LIMITS.probeMs }),
    );
    client.on("error", () => undefined);
    try {
      await withDeadline(client.connect(), () => safeClose(client), Math.max(1, until - Date.now()));
      safeClose(client);
      return { ok: true, code: null, hint: null, user };
    } catch (error) {
      safeClose(client);
      last = { ok: false, ...classifyImapError(error, provider) };
      if (last.code !== "AUTH_FAILED") break;
    }
  }
  return { ...last, user: null };
}

export async function probeSmtp(connectors: MailConnectors, provider: MailProvider, endpoint: MailEndpoint, user: string, password: string): Promise<MailProbe> {
  const transport = connectors.createTransport(smtpOptions(endpoint, { user, pass: password }, { connectMs: MAIL_LIMITS.probePhaseMs, socketMs: MAIL_LIMITS.probeMs }));
  try {
    await withDeadline(transport.verify(), () => safeClose(transport));
    return { ok: true, code: null, hint: null };
  } catch (error) {
    return { ok: false, ...classifySmtpError(error, provider, user) };
  } finally {
    safeClose(transport);
  }
}
