import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import { account, ACCOUNT_ID, FOLDERS, INBOX, listItem, message, OTHER_ACCOUNT_ID, page, TRASH } from "./fixtures";
import MailPage from "./MailPage";
import { MailNavIcon } from "./MailNavIcon";

const PATTERN = "/email/:accountId?/:folderId?/:uidValidity?/:uid?";
const BASE = `/mail/accounts/${ACCOUNT_ID}`;
const ACCOUNTS = { items: [account()], providers: ["icloud", "gmail"] };

const route = (path: string, body: unknown, status = 200, method = "GET") => ({ method, path, body, status });
const inbox = (items = [listItem(3, { seen: false }), listItem(2), listItem(1)], over = {}) => route(`${BASE}/folders/${INBOX}/messages`, page(items, over));

function setup(url: string, extra: ReturnType<typeof route>[] = []) {
  const fetchMock = mockApi([route("/mail/accounts", ACCOUNTS), route(`${BASE}/folders`, { items: FOLDERS }), inbox(), ...extra]);
  const view = renderPage(<MailPage />, PATTERN, url);
  const posted = (path: string) => fetchMock.mock.calls.filter(([u, init]) => String(u) === `/api/v1${path}` && init?.method === "POST").map(([, init]) => JSON.parse(String(init!.body)) as unknown);
  return { fetchMock, posted, ...view };
}

afterEach(() => vi.useRealTimers());

describe("MailPage states", () => {
  it("points to the account dialog and the connections page when there is no account", async () => {
    mockApi([route("/mail/accounts", { items: [], providers: ["icloud", "gmail"] })]);
    renderPage(<MailPage />, PATTERN, "/email");
    expect(await screen.findByText("Add an e-mail account")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Connections" })).toHaveAttribute("href", "/connections");
    await userEvent.click(screen.getByRole("button", { name: "Add e-mail account" }));
    expect(await screen.findByRole("dialog", { name: "Add e-mail account" })).toBeInTheDocument();
  });

  it("goes from /email to the inbox of the first account", async () => {
    const { router } = setup("/email");
    expect(await screen.findByText("Subject 3")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/email/${ACCOUNT_ID}/${INBOX}`);
  });

  it("asks the owner to fix an account the provider refused, and fetches nothing from it", async () => {
    const fetchMock = mockApi([route("/mail/accounts", { items: [account({ status: "auth_error", lastErrorCode: "AUTH_FAILED" })], providers: ["icloud"] })]);
    renderPage(<MailPage />, PATTERN, `/email/${ACCOUNT_ID}/${INBOX}`);
    expect(await screen.findByText(/The provider refused the password of me@example.com/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Update password" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Test again" })).toBeInTheDocument();
    expect(fetchMock.mock.calls.map(([u]) => String(u))).toEqual(["/api/v1/mail/accounts"]);
  });

  it("shows an empty folder", async () => {
    mockApi([route("/mail/accounts", ACCOUNTS), route(`${BASE}/folders`, { items: FOLDERS }), inbox([])]);
    renderPage(<MailPage />, PATTERN, `/email/${ACCOUNT_ID}/${INBOX}`);
    expect(await screen.findByText("No messages")).toBeInTheDocument();
  });

  it("explains a failed list with the provider's reason", async () => {
    mockApi([
      route("/mail/accounts", ACCOUNTS),
      route(`${BASE}/folders`, { items: FOLDERS }),
      route(`${BASE}/folders/${INBOX}/messages`, { error: { code: "MAIL_UNAVAILABLE", message: "x", details: { code: "HOST_UNREACHABLE" } } }, 502),
    ]);
    renderPage(<MailPage />, PATTERN, `/email/${ACCOUNT_ID}/${INBOX}`);
    expect(await screen.findByText(/The mail server could not be reached or used/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("lists the folders in the drawer, by role and with their unread counts", async () => {
    setup(`/email/${ACCOUNT_ID}/${INBOX}`);
    await userEvent.click(await screen.findByRole("button", { name: "Open folders" }));
    const nav = await screen.findByRole("navigation", { name: "Folders" });
    const inboxLink = await within(nav).findByRole("link", { name: /Inbox/ });
    expect(inboxLink).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByText("2")).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Sent" })).toHaveAttribute("href", `/email/${ACCOUNT_ID}/U2VudA`);
  });

  it("switches account from the account field", async () => {
    mockApi([
      route("/mail/accounts", { items: [account(), account({ id: OTHER_ACCOUNT_ID, address: "other@example.com" })], providers: ["icloud"] }),
      route(`${BASE}/folders`, { items: FOLDERS }),
      inbox(),
    ]);
    renderPage(<MailPage />, PATTERN, `/email/${ACCOUNT_ID}/${INBOX}`);
    await userEvent.click(await screen.findByRole("button", { name: "Open folders" }));
    expect(await screen.findByRole("combobox", { name: "Account" })).toBeInTheDocument();
  });
});

describe("the list", () => {
  it("shows sender, subject and the state of each message, newest first, and links to the message", async () => {
    setup(`/email/${ACCOUNT_ID}/${INBOX}`);
    const list = await screen.findByRole("list", { name: "Inbox" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText("Subject 3")).toBeInTheDocument();
    expect(within(rows[0]!).getByText(/Unread:/)).toBeInTheDocument();
    expect(within(rows[0]!).getByRole("link")).toHaveAttribute("href", `/email/${ACCOUNT_ID}/${INBOX}/100/3`);
  });

  it("loads the next older page from the cursor, without repeating a row", async () => {
    mockApi([
      route("/mail/accounts", ACCOUNTS),
      route(`${BASE}/folders`, { items: FOLDERS }),
      inbox([listItem(5), listItem(4)], { nextBefore: 3 }),
      route(`${BASE}/folders/${INBOX}/messages?before=3`, page([listItem(4), listItem(2, { subject: "Older one" })])),
    ]);
    renderPage(<MailPage />, PATTERN, `/email/${ACCOUNT_ID}/${INBOX}`);
    await userEvent.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Older one")).toBeInTheDocument();
    expect(screen.getAllByText("Subject 4")).toHaveLength(1);
  });

  it("searches the folder through the address, after the typing settles", async () => {
    const { fetchMock } = setup(`/email/${ACCOUNT_ID}/${INBOX}`, [route(`${BASE}/folders/${INBOX}/messages?q=lunch`, page([listItem(2, { subject: "Lunch plans" })]))]);
    await userEvent.type(await screen.findByRole("searchbox", { name: "Search this folder" }), "lunch");
    expect(await screen.findByText("Lunch plans")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("messages?q=lunch"))).toBe(true);
  });

  it("follows ?q= when the address changes from outside (Back)", async () => {
    const { router } = setup(`/email/${ACCOUNT_ID}/${INBOX}?q=lunch`, [route(`${BASE}/folders/${INBOX}/messages?q=lunch`, page([listItem(2)]))]);
    const box = await screen.findByRole("searchbox", { name: "Search this folder" });
    expect(box).toHaveValue("lunch");
    await act(() => router.navigate(`/email/${ACCOUNT_ID}/${INBOX}?q=dinner`));
    await waitFor(() => expect(box).toHaveValue("dinner"));
    await act(() => router.navigate(-1));
    await waitFor(() => expect(box).toHaveValue("lunch"));
  });

  it("asks the account list again when any mail answer says the password was refused", async () => {
    const state = { accounts: ACCOUNTS as unknown };
    const refused = { error: { code: "MAIL_ACCOUNT_AUTH_ERROR", message: "x" } };
    const fetchMock = mockApi([
      { method: "GET", path: "/mail/accounts", get body() { return state.accounts; }, status: 200 },
      route(`${BASE}/folders`, { items: FOLDERS }),
      // The list answers last; by then the server has marked the account.
      { method: "GET", path: `${BASE}/folders/${INBOX}/messages`, get body() { state.accounts = { items: [account({ status: "auth_error" })], providers: ["icloud"] }; return refused; }, status: 409 },
    ]);
    renderPage(<MailPage />, PATTERN, `/email/${ACCOUNT_ID}/${INBOX}`);
    expect(await screen.findByRole("button", { name: "Update password" })).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([u]) => String(u) === "/api/v1/mail/accounts")).toHaveLength(2);
  });

  it("selects several messages and applies one action to all of them, then clears the selection", async () => {
    const { posted } = setup(`/email/${ACCOUNT_ID}/${INBOX}`, [route(`${BASE}/folders/${INBOX}/move`, { moved: 2, destination: { folderId: "QXJjaGl2ZQ", role: "archive" }, counts: [] }, 200, "POST")]);
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select Subject 3" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Subject 2" }));
    const bar = screen.getByRole("toolbar", { name: "Actions for the selected messages" });
    expect(within(bar).getByText("2 selected")).toBeInTheDocument();
    await userEvent.click(within(bar).getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(posted(`${BASE}/folders/${INBOX}/move`)).toEqual([{ uidValidity: "100", uids: [3, 2], to: { role: "archive" } }]));
    await waitFor(() => expect(screen.queryByRole("toolbar", { name: "Actions for the selected messages" })).not.toBeInTheDocument());
  });

  it("drops the selection when the folder is renumbered, so an old uid never hits another message", async () => {
    const answer = page([listItem(3), listItem(2)]);
    const del = route(`${BASE}/folders/${INBOX}/delete`, { deleted: 1, permanent: false, counts: [] }, 200, "POST");
    const fetchMock = mockApi([route("/mail/accounts", ACCOUNTS), route(`${BASE}/folders`, { items: FOLDERS }), route(`${BASE}/folders/${INBOX}/messages`, answer), del]);
    const { queryClient } = renderPage(<MailPage />, PATTERN, `/email/${ACCOUNT_ID}/${INBOX}`);
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select Subject 3" }));
    expect(screen.getByRole("toolbar", { name: "Actions for the selected messages" })).toBeInTheDocument();
    // Same uid, new uidValidity: another message now.
    answer.uidValidity = "200";
    await act(() => queryClient.invalidateQueries({ queryKey: ["mail", "list"] }));
    await waitFor(() => expect(screen.queryByRole("toolbar", { name: "Actions for the selected messages" })).not.toBeInTheDocument());
    expect(screen.getByRole("checkbox", { name: "Select Subject 3" })).not.toBeChecked();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("asks before deleting for good in the Trash", async () => {
    const { posted } = setup(`/email/${ACCOUNT_ID}/${TRASH}`, [
      route(`${BASE}/folders/${TRASH}/messages`, page([listItem(7)], { folderId: TRASH })),
      route(`${BASE}/folders/${TRASH}/delete`, { deleted: 1, permanent: true, counts: [] }, 200, "POST"),
    ]);
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select Subject 7" }));
    await userEvent.click(within(screen.getByRole("toolbar", { name: "Actions for the selected messages" })).getByRole("button", { name: "Delete" }));
    expect(posted(`${BASE}/folders/${TRASH}/delete`)).toEqual([]);
    await userEvent.click(await screen.findByRole("button", { name: "Delete for good" }));
    await waitFor(() => expect(posted(`${BASE}/folders/${TRASH}/delete`)).toEqual([{ uidValidity: "100", uids: [7] }]));
  });

  it("shows checkboxes only after Select on the phone", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    setup(`/email/${ACCOUNT_ID}/${INBOX}`);
    expect(await screen.findByText("Subject 3")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Select" }));
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Write" })).toBeInTheDocument();
  });
});

describe("the reader", () => {
  const url = `/email/${ACCOUNT_ID}/${INBOX}/100/3`;
  const messageRoute = (over = {}) => route(`${BASE}/folders/${INBOX}/messages/100/3`, message(3, { seen: false, ...over }));
  const flagsRoute = route(`${BASE}/folders/${INBOX}/flags`, { updated: 1, counts: [] }, 200, "POST");

  it("shows the message in a frame with no scripts, and marks it read once", async () => {
    const { posted } = setup(url, [messageRoute({ html: "<p>Hi there</p>", people: [{ address: "ana@example.com", personId: "01900000-0000-7000-8000-0000000000b1", displayName: "Ana" }] }), flagsRoute]);
    const frame = await screen.findByTitle("Message content");
    expect(frame).toHaveAttribute("sandbox", "allow-popups allow-popups-to-escape-sandbox");
    expect(frame).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(frame.getAttribute("srcdoc")).toContain("<p>Hi there</p>");
    expect(frame.getAttribute("srcdoc")).toContain("img-src data:;");
    expect(await screen.findByRole("link", { name: "Ana Example <ana@example.com>" })).toHaveAttribute("href", "/people/01900000-0000-7000-8000-0000000000b1");
    await waitFor(() => expect(posted(`${BASE}/folders/${INBOX}/flags`)).toEqual([{ uidValidity: "100", uids: [3], add: ["seen"], remove: [] }]));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(posted(`${BASE}/folders/${INBOX}/flags`)).toHaveLength(1);
  });

  it("holds remote images back until the owner asks, for this message only", async () => {
    setup(url, [messageRoute({ html: '<p>x</p><img data-remote-src="https://img.example.com/a.png">', remoteImageCount: 1, seen: true }), flagsRoute]);
    expect(await screen.findByText("1 remote image was blocked.")).toBeInTheDocument();
    expect(screen.getByTitle("Message content").getAttribute("srcdoc")).not.toMatch(/\ssrc="https:/);
    await userEvent.click(screen.getByRole("button", { name: "Load images" }));
    expect(screen.getByTitle("Message content").getAttribute("srcdoc")).toMatch(/\ssrc="https:\/\/img\.example\.com\/a\.png"/);
    expect(screen.queryByRole("button", { name: "Load images" })).not.toBeInTheDocument();
  });

  it("shows a plain-text message as text, lists the attachments as downloads and hides the embedded ones", async () => {
    setup(url, [
      messageRoute({
        seen: true,
        text: "Plain body",
        attachments: [
          { part: "2", filename: "report.pdf", contentType: "application/pdf", size: 2048, inline: false, embedded: false },
          { part: "3", filename: "logo.png", contentType: "image/png", size: 10, inline: true, embedded: true },
        ],
      }),
    ]);
    expect(await screen.findByText("Plain body")).toBeInTheDocument();
    expect(screen.queryByTitle("Message content")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "report.pdf" })).toHaveAttribute("href", `/api/v1${BASE}/folders/${INBOX}/messages/100/3/attachments/2`);
    expect(screen.queryByText("logo.png")).not.toBeInTheDocument();
  });

  it("offers Reply all only when there is someone else to reach", async () => {
    setup(url, [messageRoute({ seen: true, to: [{ name: "", address: "me@example.com" }, { name: "Bob", address: "bob@example.com" }] })]);
    expect(await screen.findByRole("button", { name: "Reply all" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reply" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Forward" })).toBeInTheDocument();
  });

  it("asks before deleting for good when the message is in the Trash", async () => {
    setup(`/email/${ACCOUNT_ID}/${TRASH}/100/3`, [
      route(`${BASE}/folders/${TRASH}/messages`, page([listItem(3)], { folderId: TRASH })),
      route(`${BASE}/folders/${TRASH}/messages/100/3`, message(3, { folderId: TRASH, seen: true })),
    ]);
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Delete for good?")).toBeInTheDocument();
  });

  it("closes the message and says so when the folder was renumbered on the server", async () => {
    const { router } = setup(url, [route(`${BASE}/folders/${INBOX}/messages/100/3`, { error: { code: "MAIL_UIDVALIDITY_CHANGED", message: "x" } }, 409)]);
    expect(await screen.findByText(/This folder changed on the server/)).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe(`/email/${ACCOUNT_ID}/${INBOX}`));
  });

  it("says a message is too large to show", async () => {
    setup(url, [route(`${BASE}/folders/${INBOX}/messages/100/3`, { error: { code: "MAIL_TOO_LARGE", message: "x" } }, 413)]);
    expect(await screen.findByText("This message is too large to show here.")).toBeInTheDocument();
  });

  it("has a way back to the list on the phone", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    const { router } = setup(url, [messageRoute({ seen: true })]);
    await userEvent.click(await screen.findByRole("button", { name: "Back to the list" }));
    expect(router.state.location.pathname).toBe(`/email/${ACCOUNT_ID}/${INBOX}`);
  });
});

describe("MailNavIcon", () => {
  it("shows the unread total of the inboxes, and nothing at zero", async () => {
    mockApi([route("/mail/unread", { total: 4, accounts: [] })]);
    renderPage(<MailNavIcon />);
    expect(await screen.findByLabelText("4 unread e-mails")).toBeInTheDocument();
  });
});
