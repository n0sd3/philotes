import { describe, expect, it } from "vitest";
import { AppError } from "../lib/errors.js";
import { classifyImapError, classifySmtpError, mapCommandError } from "./errors.js";
import { endpointsFor, imapOptions, imapUserCandidates, sentCopyRule, smtpOptions } from "./providers.js";

const DEV = { imap: { host: "mail.test", port: 3143, security: "plain" as const }, smtp: { host: "mail.test", port: 3025, security: "plain" as const } };

describe("provider registry", () => {
  it("has the two providers' public hosts, always encrypted", () => {
    expect(endpointsFor("icloud", null)).toEqual({
      imap: { host: "imap.mail.me.com", port: 993, security: "tls" },
      smtp: { host: "smtp.mail.me.com", port: 587, security: "starttls" },
    });
    expect(endpointsFor("gmail", DEV)).toEqual({
      imap: { host: "imap.gmail.com", port: 993, security: "tls" },
      smtp: { host: "smtp.gmail.com", port: 465, security: "tls" },
    });
  });

  it("offers dev only with the development endpoints", () => {
    expect(endpointsFor("dev", null)).toBeNull();
    expect(endpointsFor("dev", DEV)).toBe(DEV);
  });

  it("tries the iCloud local part first, then the address; others log in with the address", () => {
    expect(imapUserCandidates("icloud", "ana@icloud.com")).toEqual(["ana", "ana@icloud.com"]);
    expect(imapUserCandidates("gmail", "ana@gmail.com")).toEqual(["ana@gmail.com"]);
    expect(imapUserCandidates("dev", "ana@example.com")).toEqual(["ana@example.com"]);
  });

  it("Gmail keeps its own sent copy; iCloud and dev are probed", () => {
    expect([sentCopyRule("gmail"), sentCopyRule("icloud"), sentCopyRule("dev")]).toEqual(["provider", "probe", "probe"]);
  });

  it("verifies certificates and requires STARTTLS when it is the rule", () => {
    const auth = { user: "u", pass: "p" };
    const starttls = imapOptions({ host: "imap.example", port: 143, security: "starttls" }, auth, {});
    expect(starttls).toMatchObject({ secure: false, doSTARTTLS: true, tls: { rejectUnauthorized: true, servername: "imap.example" }, logger: false, disableAutoIdle: true });
    expect(imapOptions({ host: "imap.example", port: 993, security: "tls" }, auth, {})).toMatchObject({ secure: true });
    expect(imapOptions({ host: "127.0.0.1", port: 143, security: "plain" }, auth, {})).toMatchObject({ secure: false, doSTARTTLS: false });
    expect(imapOptions({ host: "127.0.0.1", port: 143, security: "plain" }, auth, {}).tls).not.toHaveProperty("servername");
    const smtp = smtpOptions({ host: "smtp.example", port: 587, security: "starttls" }, auth, { connectMs: 1, socketMs: 2 });
    expect(smtp).toMatchObject({ secure: false, requireTLS: true, tls: { rejectUnauthorized: true }, connectionTimeout: 1, socketTimeout: 2 });
    expect(smtp).not.toHaveProperty("ignoreTLS");
  });
});

describe("failure codes", () => {
  it.each([
    [{ authenticationFailed: true, responseText: "secret words" }, "icloud", { code: "AUTH_FAILED", hint: "icloud_use_app_specific_password" }],
    [{ authenticationFailed: true, responseText: "Application-specific password required" }, "gmail", { code: "AUTH_FAILED", hint: "gmail_app_password_required" }],
    [{ authenticationFailed: true, responseText: "Please log in via your web browser" }, "gmail", { code: "POLICY_BLOCKED", hint: "gmail_web_login_required" }],
    [{ responseText: "Too many simultaneous connections" }, "gmail", { code: "RATE_LIMITED", hint: null }],
    [{ code: "DEPTH_ZERO_SELF_SIGNED_CERT" }, "dev", { code: "TLS_FAILED", hint: null }],
    [{ code: "ClosedAfterConnectTLS" }, "dev", { code: "TLS_FAILED", hint: null }],
    [{ code: "ECONNREFUSED" }, "dev", { code: "HOST_UNREACHABLE", hint: null }],
    [{ code: "NoConnection" }, "dev", { code: "HOST_UNREACHABLE", hint: null }],
    [new Error("weird"), "dev", { code: "UNKNOWN", hint: null }],
  ] as const)("IMAP %j on %s", (error, provider, expected) => {
    expect(classifyImapError(error, provider)).toEqual(expected);
  });

  it("iCloud SMTP refusing a non-iCloud user says to use the iCloud address", () => {
    expect(classifySmtpError({ code: "EAUTH" }, "icloud", "ana@example.com")).toEqual({ code: "AUTH_FAILED", hint: "icloud_use_icloud_address" });
    expect(classifySmtpError({ code: "EAUTH" }, "icloud", "ana@me.com")).toEqual({ code: "AUTH_FAILED", hint: "icloud_use_app_specific_password" });
    expect(classifySmtpError({ code: "ESOCKET", message: "self-signed certificate" }, "dev", "a")).toEqual({ code: "TLS_FAILED", hint: null });
  });

  it("a server NO keeps only its response code, never its text", () => {
    const mapped = mapCommandError({ responseStatus: "NO", serverResponseCode: "OVERQUOTA", responseText: "ana@example.com is over quota" }, "dev");
    expect(mapped).toBeInstanceOf(AppError);
    expect(mapped.code).toBe("MAIL_COMMAND_FAILED");
    expect(mapped.details).toEqual({ code: "OVERQUOTA" });
    expect(JSON.stringify(mapped)).not.toContain("ana@example.com");
    expect(mapCommandError({ responseStatus: "NO", mailboxMissing: true }, "dev").code).toBe("MAIL_NOT_FOUND");
    expect(mapCommandError({ code: "LiteralTooLarge" }, "dev").code).toBe("MAIL_TOO_LARGE");
    expect(mapCommandError({ code: "EConnectionClosed" }, "dev")).toMatchObject({ code: "MAIL_UNAVAILABLE", details: { code: "HOST_UNREACHABLE" } });
  });
});
