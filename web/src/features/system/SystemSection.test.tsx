import { onlineManager } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { renderPage } from "../../test/utils";
import { apiError, routeFetch } from "../icloud/routeFetch";
import SystemSection from "./SystemSection";

afterEach(() => onlineManager.setOnline(true));
const posts = (fetchMock: ReturnType<typeof routeFetch>) => fetchMock.mock.calls.filter(([, init]) => init?.method === "POST").map(([url]) => String(url));

describe("SystemSection", () => {
  it("portable mode: shows the data folder and quits only after a confirmation, then the stopped screen", async () => {
    const fetchMock = routeFetch([
      { path: "/system/info", reply: { body: { mode: "embedded", version: "0.9.0", dataDir: "/home/ana/Philotes/data", canShutdown: true } } },
      { method: "POST", path: "/system/shutdown", reply: { status: 202, body: null } },
    ]);
    renderPage(<SystemSection />);
    const user = userEvent.setup();
    expect(await screen.findByText("Portable folder, with the embedded database")).toBeInTheDocument();
    expect(screen.getByText("0.9.0")).toBeInTheDocument();
    expect(screen.getByText("/home/ana/Philotes/data")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Quit Philotes" }));
    const dialog = await screen.findByRole("dialog");
    expect(posts(fetchMock)).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "Quit" }));
    expect(await screen.findByRole("heading", { name: "Philotes has stopped" })).toBeInTheDocument();
    expect(screen.getByText("You can close this window now.")).toBeInTheDocument();
    expect(posts(fetchMock)).toEqual(["/api/v1/system/shutdown"]);
    expect(onlineManager.isOnline()).toBe(false);
    expect(screen.queryByRole("button", { name: "Quit Philotes" })).not.toBeInTheDocument();
  });

  it("Docker mode has no quit button and no data folder", async () => {
    routeFetch([{ path: "/system/info", reply: { body: { mode: "postgres", version: "0.9.0", canShutdown: false } } }]);
    renderPage(<SystemSection />);
    expect(await screen.findByText("Docker, with PostgreSQL")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Quit Philotes" })).not.toBeInTheDocument();
    expect(screen.queryByText("Data folder")).not.toBeInTheDocument();
  });

  it("a refused shutdown keeps the page and says why", async () => {
    routeFetch([
      { path: "/system/info", reply: { body: { mode: "embedded", version: "0.9.0", dataDir: "/d", canShutdown: true } } },
      { method: "POST", path: "/system/shutdown", reply: apiError(404, "NOT_FOUND") },
    ]);
    renderPage(<SystemSection />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Quit Philotes" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Quit" }));
    expect(await screen.findByText("Not found.")).toBeInTheDocument();
    expect(onlineManager.isOnline()).toBe(true);
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Philotes has stopped" })).not.toBeInTheDocument());
  });

  it("shows an error with retry when the info fails", async () => {
    routeFetch([{ path: "/system/info", reply: apiError(500, "INTERNAL_ERROR") }]);
    renderPage(<SystemSection />);
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
