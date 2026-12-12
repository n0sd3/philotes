import type { MailSendInput } from "@philotes/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import { Composer } from "./Composer";
import { account, ACCOUNT_ID, INBOX, message } from "./fixtures";
import type { ComposeSpec } from "./types";

const SEND = `/mail/accounts/${ACCOUNT_ID}/send`;
const ok = { messageId: "<x@example.com>", rejected: [], sentCopy: "provider", duplicate: false };
const failed = (code: string, status = 502) => ({ method: "POST", path: SEND, status, body: { error: { code, message: "x" } } });

function setup(spec: ComposeSpec, routes: Parameters<typeof mockApi>[0] = [{ method: "POST", path: SEND, status: 201, body: ok }]) {
  const fetchMock = mockApi(routes);
  const onSent = vi.fn();
  const onClose = vi.fn();
  const view = renderPage(<Composer spec={spec} accounts={[account()]} onClose={onClose} onSent={onSent} />);
  // Every send, as the form the screen posted.
  const sends = () =>
    fetchMock.mock.calls
      .filter(([u, init]) => String(u) === `/api/v1${SEND}` && init?.method === "POST")
      .map(([, init]) => {
        const form = init!.body as FormData;
        expect(form).toBeInstanceOf(FormData);
        // `payload` is the first field: the server refuses a file ahead of it.
        expect([...form.keys()][0]).toBe("payload");
        return { payload: JSON.parse(String(form.get("payload"))) as MailSendInput, files: form.getAll("attachments") as File[] };
      });
  return { fetchMock, onSent, onClose, sends, ...view };
}

const NEW: ComposeSpec = { mode: "new", account: account() };
const type = (name: string, text: string) => userEvent.type(screen.getByRole("combobox", { name }), text);

describe("Composer", () => {
  it("will not send without a recipient or with an address that is not valid", async () => {
    const { sends } = setup(NEW);
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Add at least one recipient.")).toBeInTheDocument();
    await type("To", "not-an-address,");
    expect(await screen.findByText("Fix or remove the addresses in red.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(sends()).toHaveLength(0);
  });

  it("makes chips from typed and pasted addresses and sends plain text with a client key", async () => {
    const { sends, onSent } = setup(NEW);
    await type("To", "ana@example.com, Bob <bob@example.com>,");
    await userEvent.type(screen.getByRole("textbox", { name: "Subject" }), "Hello");
    await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "Body");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    const [{ payload }] = sends();
    expect(payload).toMatchObject({ mode: "new", to: [{ name: "", address: "ana@example.com" }, { name: "Bob", address: "bob@example.com" }], cc: [], bcc: [], subject: "Hello", text: "Body" });
    expect(payload.clientId).toMatch(/^[A-Za-z0-9_.:-]{1,64}$/);
    expect(payload.source).toBeUndefined();
  });

  it("starts a reply from the original: recipient, subject, a quote under the cursor and the source reference", async () => {
    const source = message(9, { subject: "Lunch", text: "Shall we?", date: "2027-03-14T11:55:00.000Z" });
    const { sends, onSent } = setup({ mode: "reply", account: account(), source });
    expect(screen.getByRole("textbox", { name: "Subject" })).toHaveValue("Re: Lunch");
    const body = screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    expect(body.value).toContain("> Shall we?");
    expect(body.value).toMatch(/^\n\nOn .*Ana Example <ana@example.com> wrote:/);
    expect(body.selectionStart).toBe(0);
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    expect(sends()[0]!.payload).toMatchObject({ mode: "reply", to: [{ address: "ana@example.com" }], source: { folderId: INBOX, uidValidity: "100", uid: 9 } });
  });

  it("keeps the same send key when the same message is sent again after a failure, and makes a new one after an edit", async () => {
    const { sends, onSent } = setup(NEW, [failed("MAIL_SEND_FAILED")]);
    await type("To", "ana@example.com,");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(/The message was not sent/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sends()).toHaveLength(2));
    expect(sends()[1]!.payload.clientId).toBe(sends()[0]!.payload.clientId);

    await userEvent.type(screen.getByRole("textbox", { name: "Subject" }), "Edited");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sends()).toHaveLength(3));
    expect(sends()[2]!.payload.clientId).not.toBe(sends()[0]!.payload.clientId);
    expect(onSent).not.toHaveBeenCalled();
  });

  it("keeps no body or file in the mutation cache once a send failed", async () => {
    const { queryClient } = setup(NEW, [failed("MAIL_SEND_FAILED")]);
    await type("To", "ana@example.com,");
    await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "confidential body");
    await userEvent.upload(screen.getByTestId("mail-attach"), new File(["secret"], "secret.pdf"));
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    // The error stays on screen (the composer copies it); the payload does not stay behind it.
    expect(await screen.findByText(/The message was not sent/)).toBeInTheDocument();
    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toEqual([]));
  });

  it("shows that it is sending for the whole wait, and a second submit sends nothing", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { fetchMock, sends, onSent } = setup(NEW);
    const answer = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => {
      await gate;
      return answer(input, init);
    });
    await type("To", "ana@example.com,");
    await userEvent.type(screen.getByRole("textbox", { name: "Subject" }), "Hello");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("status")).toHaveTextContent(/Sending/);
    await userEvent.type(screen.getByRole("textbox", { name: "Subject" }), "{Enter}");
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    release();
    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
    expect(sends()).toHaveLength(1);
  });

  it("says honestly that an uncertain send may have gone out, and asks before sending again with a new key", async () => {
    const { sends, onSent } = setup(NEW, [failed("MAIL_SEND_UNCERTAIN")]);
    await type("To", "ana@example.com,");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("The message may have been sent. Look in Sent before sending it again.")).toBeInTheDocument();
    expect(onSent).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    const ask = await screen.findByRole("dialog", { name: "Send again?" });
    expect(sends()).toHaveLength(1);
    await userEvent.click(within(ask).getByRole("button", { name: "Send again" }));
    await waitFor(() => expect(sends()).toHaveLength(2));
    expect(sends()[1]!.payload.clientId).not.toBe(sends()[0]!.payload.clientId);
  });

  it("shows the caps for attachments, refuses a message over them, and sends the files after the payload", async () => {
    const { sends, onSent } = setup(NEW);
    await type("To", "ana@example.com,");
    const picker = screen.getByTestId("mail-attach");
    expect(screen.getByText(/0 of 10 files/)).toBeInTheDocument();
    const big = new File([new Uint8Array(1)], "big.bin");
    Object.defineProperty(big, "size", { value: 16 * 1024 * 1024 });
    await userEvent.upload(picker, big);
    expect(screen.getByText(/big\.bin/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(sends()).toHaveLength(0);
    await userEvent.click(within(screen.getByText(/big\.bin/).closest("div")!).getByTestId("CancelIcon"));
    await userEvent.upload(picker, new File(["abc"], "note.txt", { type: "text/plain" }));
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    expect(sends()[0]!.files.map((f) => f.name)).toEqual(["note.txt"]);
  });

  it("closes at once when nothing was typed", async () => {
    const { onClose } = setup(NEW);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the text when the owner decides not to discard", async () => {
    const { onClose } = setup(NEW);
    await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "draft");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Discard changes?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Message", hidden: true })).toHaveValue("draft");
  });
});
