// One SMTP delivery of a message already built. The envelope says who receives it (Bcc exists only there).
import type { MailProvider } from "@philotes/shared";
import { Readable } from "node:stream";
import { AppError } from "../lib/errors.js";
import { classifySmtpError } from "./errors.js";
import { MAIL_LIMITS, type MailConnectors, type MailEndpoint, smtpOptions } from "./providers.js";

export type SmtpAccount = { provider: MailProvider; endpoint: MailEndpoint; user: string; password: string };

/**
 * Sends `raw`. nodemailer reads the body only while writing DATA, so the end of the source stream means the
 * whole body went to the connection. A failure after that without an SMTP reply (drop, timeout) may have been
 * accepted: it is uncertain, and sending again could duplicate the e-mail. A 4xx/5xx reply is a refusal.
 */
export async function sendRawMessage(
  connectors: MailConnectors,
  account: SmtpAccount,
  envelope: { from: string; to: string[] },
  raw: Buffer,
): Promise<{ accepted: string[]; rejected: string[] }> {
  const transport = connectors.createTransport(smtpOptions(account.endpoint, { user: account.user, pass: account.password }, { connectMs: MAIL_LIMITS.smtpMs, socketMs: MAIL_LIMITS.smtpMs }));
  const source = Readable.from([raw]);
  let bodySent = false;
  source.once("end", () => {
    bodySent = true;
  });
  try {
    const info = await transport.sendMail({ envelope, raw: source });
    return { accepted: info.accepted.map(String), rejected: info.rejected.map(String) };
  } catch (error) {
    if (bodySent && typeof (error as { responseCode?: unknown })?.responseCode !== "number") {
      throw new AppError(502, "MAIL_SEND_UNCERTAIN", "The message may have been sent; it will not be sent again");
    }
    const classified = classifySmtpError(error, account.provider, account.user);
    throw new AppError(502, "MAIL_SEND_FAILED", "The message was not sent", { code: classified.code, ...(classified.hint ? { hint: classified.hint } : {}) });
  } finally {
    transport.close();
  }
}
