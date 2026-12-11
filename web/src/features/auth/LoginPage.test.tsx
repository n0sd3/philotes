import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import LoginPage from "./LoginPage";

const account = {
  id: "01900000-0000-7000-8000-000000000001",
  displayName: "Test Owner",
  email: "owner@example.test",
  locale: "en",
  timezone: "UTC",
  theme: "system",
  createdAt: "2026-01-01T00:00:00.000Z",
};
const signedOut = [
  { path: "/setup/status", body: { needsSetup: false } },
  { path: "/auth/me", status: 401, body: { error: { code: "UNAUTHENTICATED", message: "Sign in required" } } },
];

async function fillAndSubmit(password: string) {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText(/e-mail/i), "Owner@Example.test");
  await user.type(screen.getByLabelText(/password/i), password);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("LoginPage", () => {
  it("signs in with the CSRF header and goes to the app", async () => {
    const fetchMock = mockApi([...signedOut, { method: "POST", path: "/auth/login", body: account }]);
    renderPage(<LoginPage />, "/login");
    await fillAndSubmit("correct horse battery");

    expect(await screen.findByText("navigated:/")).toBeInTheDocument();
    const [, init] = fetchMock.mock.calls.find(([url]) => String(url) === "/api/v1/auth/login")!;
    expect(init?.headers).toMatchObject({ "x-philotes-request": "1" });
    expect(JSON.parse(String(init?.body))).toEqual({ email: "owner@example.test", password: "correct horse battery" });
  });

  it("shows the error for wrong credentials", async () => {
    mockApi([
      ...signedOut,
      {
        method: "POST",
        path: "/auth/login",
        status: 401,
        body: { error: { code: "INVALID_CREDENTIALS", message: "Wrong e-mail or password" } },
      },
    ]);
    renderPage(<LoginPage />, "/login");
    await fillAndSubmit("wrong");
    expect(await screen.findByText("Wrong e-mail or password.")).toBeInTheDocument();
  });

  it("sends a first visit to /setup", async () => {
    mockApi([{ path: "/setup/status", body: { needsSetup: true } }]);
    renderPage(<LoginPage />, "/login");
    await waitFor(() => expect(screen.getByText("navigated:/setup")).toBeInTheDocument());
  });
});
