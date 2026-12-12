// Certificates are always verified: the throwaway server's self-signed certificate is refused on implicit TLS and
// on STARTTLS, for IMAP and SMTP. The plain dev endpoints log in.
import { describe, expect, it } from "vitest";
import { MAIL_HOST, MAIL_PASSWORD, createMailbox } from "../test/mail.js";
import { probeImap, probeSmtp } from "./probe.js";
import { defaultConnectors } from "./providers.js";

describe("TLS against the throwaway server", () => {
  it("refuses the self-signed certificate and logs in on the plain dev ports", async () => {
    const address = await createMailbox("tls");
    const imap = (port: number, security: "tls" | "starttls" | "plain") => probeImap(defaultConnectors, "dev", { host: MAIL_HOST, port, security }, [address], MAIL_PASSWORD);
    const smtp = (port: number, security: "tls" | "starttls" | "plain") => probeSmtp(defaultConnectors, "dev", { host: MAIL_HOST, port, security }, address, MAIL_PASSWORD);
    expect(await imap(3993, "tls")).toMatchObject({ ok: false, code: "TLS_FAILED" });
    expect(await imap(3143, "starttls")).toMatchObject({ ok: false, code: "TLS_FAILED" });
    expect(await smtp(3465, "tls")).toMatchObject({ ok: false, code: "TLS_FAILED" });
    expect(await smtp(3025, "starttls")).toMatchObject({ ok: false, code: "TLS_FAILED" });
    expect(await imap(3143, "plain")).toMatchObject({ ok: true, user: address });
    expect(await smtp(3025, "plain")).toMatchObject({ ok: true });
  });
});
