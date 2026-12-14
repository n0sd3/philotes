import type { ComponentItem } from "@philotes/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderPage } from "../../test/utils";
import { apiError, routeFetch } from "../icloud/routeFetch";
import ComponentsSection from "./ComponentsSection";
import { answer, item } from "./fixtures";

const calls = (fetchMock: ReturnType<typeof routeFetch>, method: string) => fetchMock.mock.calls.filter(([, init]) => (init?.method ?? "GET") === method).map(([url]) => String(url));

describe("ComponentsSection", () => {
  it("groups the catalog and shows each state, licence, size and reason", async () => {
    routeFetch([
      {
        path: "/components",
        reply: {
          body: answer([
            item({ id: "llama", size: 1_500_000_000, untested: true }),
            item({ id: "whisper", state: "unavailable", unavailableReason: "no_macos_build", size: null }),
            item({ id: "ffmpeg", group: "tools", kind: "tool", state: "installed", neededBy: ["whisper-large-v3-turbo"] }),
            item({ id: "whatsapp-connector", group: "whatsapp", kind: "connector", state: "included" }),
            item({ id: "icloud-bridge", group: "apple", state: "restart_needed" }),
          ]),
        },
      },
    ]);
    renderPage(<ComponentsSection />);
    expect(await screen.findByText("Local AI")).toBeInTheDocument();
    for (const group of ["WhatsApp", "Apple and iCloud", "Tools"]) expect(screen.getByText(group)).toBeInTheDocument();
    expect(screen.getByText(/1\.0 · 1\.5 GB/)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "MIT" })[0]).toHaveAttribute("href", "https://example.com/mit");
    expect(screen.getByText("untested")).toBeInTheDocument();
    expect(screen.getByText("Free space: 10 GB.", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("Not available on this system: no build is published for macOS.")).toBeInTheDocument();
    expect(screen.getByText("Already part of this installation.")).toBeInTheDocument();
    expect(screen.getByText("Installed. Restart Philotes to use it.")).toBeInTheDocument();
    // Unavailable and included parts have no dead buttons; an installed part another one needs cannot be removed.
    expect(screen.queryByRole("button", { name: /whisper\.cpp/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /WhatsApp connector/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove ffmpeg" })).not.toBeInTheDocument();
    expect(screen.getByText(/In use by: Whisper large-v3-turbo/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove iCloud bridge" })).toBeInTheDocument();
  });

  it("shows a skeleton while loading and an error with retry", async () => {
    let fail = true;
    routeFetch([{ path: "/components", reply: () => (fail ? apiError(500, "INTERNAL_ERROR") : { body: answer([item({ id: "llama" })]) }) }]);
    renderPage(<ComponentsSection />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
    expect(await screen.findByText("Server error. Please try again shortly.")).toBeInTheDocument();
    fail = false;
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("llama.cpp (processor)")).toBeInTheDocument();
  });

  it("says so when the catalog is empty", async () => {
    routeFetch([{ path: "/components", reply: { body: answer([]) } }]);
    renderPage(<ComponentsSection />);
    expect(await screen.findByText("No components available.")).toBeInTheDocument();
  });

  it("installs on a click only, follows the progress events and ends installed", async () => {
    let current: ComponentItem = item({ id: "llama" });
    const fetchMock = routeFetch([
      { path: "/components", reply: () => ({ body: answer([current]) }) },
      {
        method: "POST",
        path: "/components/llama/install",
        reply: () => {
          current = item({ id: "llama", state: "installing", progress: { phase: "download", receivedBytes: 250_000_000, totalBytes: 1_000_000_000 } });
          return { status: 202, body: answer([current]) };
        },
      },
    ]);
    const { queryClient } = renderPage(<ComponentsSection />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Install llama.cpp (processor)" }));
    expect(await screen.findByText("Downloading: 250 MB of 1 GB")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Progress: llama.cpp (processor)" })).toHaveAttribute("aria-valuenow", "25");
    expect(calls(fetchMock, "POST")).toEqual(["/api/v1/components/llama/install"]);

    // The `component` event makes the page refetch: a later phase, then installed.
    current = item({ id: "llama", state: "installing", progress: { phase: "unpack", receivedBytes: 1_000_000_000, totalBytes: 1_000_000_000 } });
    await queryClient.invalidateQueries({ queryKey: ["components"] });
    expect(await screen.findByText("Unpacking: 1 GB of 1 GB")).toBeInTheDocument();
    current = item({ id: "llama", state: "installed" });
    await queryClient.invalidateQueries({ queryKey: ["components"] });
    expect(await screen.findByText("Installed.")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove llama.cpp (processor)" })).toBeInTheDocument();
  });

  it("cancels a running install", async () => {
    const fetchMock = routeFetch([
      { path: "/components", reply: { body: answer([item({ id: "llama", state: "installing", progress: { phase: "download", receivedBytes: 1, totalBytes: null } })]) } },
      { method: "POST", path: "/components/llama/cancel", reply: { body: answer([item({ id: "llama" })]) } },
    ]);
    renderPage(<ComponentsSection />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Cancel installing llama.cpp (processor)" }));
    await waitFor(() => expect(calls(fetchMock, "POST")).toEqual(["/api/v1/components/llama/cancel"]));
    expect(await screen.findByRole("button", { name: "Install llama.cpp (processor)" })).toBeInTheDocument();
  });

  it("shows a failed install with its reason and offers to try again", async () => {
    routeFetch([{ path: "/components", reply: { body: answer([item({ id: "llama", state: "failed", failure: { reason: "hash_mismatch", at: "2027-03-01T10:00:00.000Z" } })]) } }]);
    renderPage(<ComponentsSection />);
    expect(await screen.findByText("Failed: the downloaded file does not match what is expected.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Install llama.cpp (processor)" })).toHaveTextContent("Try again");
  });

  it("shows the last lines of a program that stopped with an error", async () => {
    routeFetch([{ path: "/components", reply: { body: answer([item({ id: "gemma-4-e2b", kind: "model", state: "installed", process: { state: "failed", stderrTail: ["out of memory", "exit 1"] } })]) } }]);
    renderPage(<ComponentsSection />);
    expect(await screen.findByText("The program stopped with an error. Last lines:")).toBeInTheDocument();
    expect(screen.getByText(/out of memory/)).toBeInTheDocument();
  });

  it("explains a refused install in words", async () => {
    routeFetch([
      { path: "/components", reply: { body: answer([item({ id: "llama" })]) } },
      { method: "POST", path: "/components/llama/install", reply: apiError(507, "COMPONENT_NO_SPACE", { neededBytes: 4_000_000_000, freeBytes: 1_000_000_000 }) },
    ]);
    renderPage(<ComponentsSection />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Install llama.cpp (processor)" }));
    expect(await screen.findByText("Not enough disk space: 4 GB needed and 1 GB free.")).toBeInTheDocument();
  });

  it("shows the licences of the WhatsApp connector before it installs", async () => {
    const fetchMock = routeFetch([
      {
        path: "/components",
        reply: {
          body: answer([
            item({ id: "whatsapp-connector", group: "whatsapp", kind: "connector", size: null, licences: [{ name: "GPL-3.0", url: "https://example.com/gpl", packages: ["libsignal", "libzapitu-rf"] }, { name: "MIT", url: null, packages: ["pino"] }] }),
          ]),
        },
      },
      { method: "POST", path: "/components/whatsapp-connector/install", reply: { status: 202, body: answer([item({ id: "whatsapp-connector", state: "queued" })]) } },
    ]);
    renderPage(<ComponentsSection />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Install WhatsApp connector" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("link", { name: "GPL-3.0" })).toHaveAttribute("href", "https://example.com/gpl");
    expect(within(dialog).getByText("libsignal, libzapitu-rf")).toBeInTheDocument();
    expect(calls(fetchMock, "POST")).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "Install" }));
    await waitFor(() => expect(calls(fetchMock, "POST")).toEqual(["/api/v1/components/whatsapp-connector/install"]));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByText("Waiting to install.")).toBeInTheDocument();
  });

  it("asks before removing, and the bridge's checkbox reaches the request", async () => {
    const fetchMock = routeFetch([
      { path: "/components", reply: { body: answer([item({ id: "ffmpeg", group: "tools", kind: "tool", state: "installed" }), item({ id: "icloud-bridge", group: "apple", kind: "service", state: "installed", bridgeLink: "managed" })]) } },
      { method: "DELETE", path: "/components/ffmpeg", reply: { body: answer([item({ id: "ffmpeg", group: "tools" }), item({ id: "icloud-bridge", group: "apple", kind: "service", state: "installed", bridgeLink: "managed" })]) } },
      { method: "DELETE", path: "/components/icloud-bridge?deleteData=true", reply: { body: answer([item({ id: "icloud-bridge", group: "apple" })]) } },
    ]);
    renderPage(<ComponentsSection />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Remove ffmpeg" }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(calls(fetchMock, "DELETE")).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(calls(fetchMock, "DELETE")).toEqual(["/api/v1/components/ffmpeg"]));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Remove iCloud bridge" }));
    dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("checkbox", { name: "also delete the bridge's data" }));
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(calls(fetchMock, "DELETE")).toContain("/api/v1/components/icloud-bridge?deleteData=true"));
  });

  it("names the components in the way when a removal is refused", async () => {
    routeFetch([
      { path: "/components", reply: { body: answer([item({ id: "llama", state: "installed" })]) } },
      { method: "DELETE", path: "/components/llama", reply: apiError(409, "COMPONENT_NEEDED", { neededBy: ["gemma-4-e2b"] }) },
    ]);
    renderPage(<ComponentsSection />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Remove llama.cpp (processor)" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Other components depend on this one: Gemma 4 E2B (Light). Remove those first.")).toBeInTheDocument();
  });
});
