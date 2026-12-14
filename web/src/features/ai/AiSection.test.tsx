import type { AiSettingsInput } from "@philotes/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderPage } from "../../test/utils";
import { answer, item } from "../components/fixtures";
import { apiError, routeFetch } from "../icloud/routeFetch";
import AiSection from "./AiSection";
import { settings, usable } from "./fixtures";

const catalog = [
  item({ id: "llama", state: "installed" }),
  item({ id: "llama-prism", size: 2_000_000_000 }),
  item({ id: "gemma-4-e2b", kind: "model", state: "installed", size: 3_000_000_000, needs: ["llama"], ai: { capabilities: ["text", "image", "audio"], ramBytes: null } }),
  item({ id: "gemma-4-e4b", kind: "model", size: 5_000_000_000, needs: ["llama"], ai: { capabilities: ["text", "image", "audio"], ramBytes: null } }),
  item({ id: "bonsai-27b", kind: "model", size: 6_000_000_000, needs: ["llama-prism"], ai: { capabilities: ["text", "image"], ramBytes: null } }),
  item({ id: "whisper-large-v3-turbo", kind: "model", size: 1_000_000_000, needs: ["whisper"], ai: { capabilities: ["audio"], ramBytes: null } }),
];
const bodies = (fetchMock: ReturnType<typeof routeFetch>, method: string, path: string) =>
  fetchMock.mock.calls.filter(([url, init]) => String(url) === `/api/v1${path}` && init?.method === method).map(([, init]) => JSON.parse(String(init?.body ?? "null")) as unknown);
const order = (fetchMock: ReturnType<typeof routeFetch>) => fetchMock.mock.calls.filter(([, init]) => init?.method !== "GET").map(([url, init]) => `${init?.method} ${String(url).replace("/api/v1", "")}`);

describe("AiSection", () => {
  it("shows only the mode while AI is off, and switching to local saves the whole settings", async () => {
    const fetchMock = routeFetch([
      { path: "/ai/settings", reply: { body: settings() } },
      { path: "/components", reply: { body: answer(catalog) } },
      { method: "PUT", path: "/ai/settings", reply: (init) => ({ body: settings({ mode: JSON.parse(String(init?.body)).mode }) }) },
    ]);
    renderPage(<AiSection />);
    const user = userEvent.setup();
    expect(await screen.findByRole("radio", { name: "Off" })).toBeChecked();
    expect(screen.queryByText("Choose an option")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Test/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "On this computer" }));
    expect(await screen.findByText("Choose an option")).toBeInTheDocument();
    expect(bodies(fetchMock, "PUT", "/ai/settings")).toEqual([{ mode: "local", local: settings().local, external: null }]);
  });

  it("a tier click saves the choice, then installs its models in order", async () => {
    const fetchMock = routeFetch([
      { path: "/ai/settings", reply: { body: settings({ mode: "local" }) } },
      { path: "/components", reply: { body: answer(catalog) } },
      { method: "PUT", path: "/ai/settings", reply: (init) => ({ body: settings({ mode: "local", local: JSON.parse(String(init?.body)).local }) }) },
      { method: "POST", path: "/components/bonsai-27b/install", reply: { status: 202, body: answer(catalog) } },
      { method: "POST", path: "/components/whisper-large-v3-turbo/install", reply: { status: 202, body: answer(catalog) } },
    ]);
    renderPage(<AiSection />);
    const user = userEvent.setup();
    expect(await screen.findByText("Already installed.")).toBeInTheDocument();
    expect(screen.getByText("Downloads 5 GB.")).toBeInTheDocument();
    // Bonsai brings its runtime (2 GB) and Whisper its own model: 6 + 2 + 1 + the runtime Whisper needs (missing from this catalog).
    expect(screen.getByText("Downloads 9 GB.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Choose Same as the author's installation" }));
    await waitFor(() => expect(order(fetchMock)).toEqual(["PUT /ai/settings", "POST /components/bonsai-27b/install", "POST /components/whisper-large-v3-turbo/install"]));
    const [saved] = bodies(fetchMock, "PUT", "/ai/settings") as AiSettingsInput[];
    expect(saved.local.models).toEqual({ text: "bonsai-27b", image: "bonsai-27b", audio: "whisper-large-v3-turbo", embed: null });
  });

  it("a tier whose first model is unavailable here offers no button and says why", async () => {
    routeFetch([
      { path: "/ai/settings", reply: { body: settings({ mode: "local" }) } },
      { path: "/components", reply: { body: answer([item({ id: "gemma-4-e2b", kind: "model", state: "unavailable", unavailableReason: "no_build" })]) } },
    ]);
    renderPage(<AiSection />);
    expect((await screen.findAllByText("Not available on this system: there is no build for this system.")).length).toBe(3);
    expect(screen.queryByRole("button", { name: /^Choose/ })).not.toBeInTheDocument();
  });

  it("shows what serves each function, picks a model, and the Test button shows the answer and the time", async () => {
    const fetchMock = routeFetch([
      { path: "/ai/settings", reply: { body: settings({ mode: "local", capabilities: { text: usable("gemma-4-e2b"), image: usable("gemma-4-e2b"), audio: { available: false, model: null, reason: "no_model" }, embed: { available: false, model: null, reason: "no_model" } } }) } },
      { path: "/components", reply: { body: answer(catalog) } },
      { method: "POST", path: "/ai/test", reply: (init) => ({ body: { capability: JSON.parse(String(init?.body)).capability, model: "gemma-4-e2b", ms: 1234, text: "Brasília", embedding: null } }) },
      { method: "PUT", path: "/ai/settings", reply: { body: settings({ mode: "local" }) } },
    ]);
    renderPage(<AiSection />);
    const user = userEvent.setup();
    expect((await screen.findAllByText("No installed model does this.")).length).toBe(2);
    // Only functions that can be served are testable.
    expect(screen.getByRole("button", { name: "Test: Transcribe audio" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Test: Chat and text" }));
    expect(await screen.findByText("Answer in 1234 ms: Brasília")).toBeInTheDocument();
    expect(bodies(fetchMock, "POST", "/ai/test")).toEqual([{ capability: "text" }]);
    // Saving a model for a function sends the whole settings.
    await user.click(screen.getAllByRole("combobox", { name: "Model" })[0]);
    await user.click(await screen.findByRole("option", { name: "Gemma 4 E2B (Light)" }));
    await waitFor(() => expect(bodies(fetchMock, "PUT", "/ai/settings")).toHaveLength(1));
    expect((bodies(fetchMock, "PUT", "/ai/settings")[0] as AiSettingsInput).local.models.text).toBe("gemma-4-e2b");
  });

  it("a failed test says why in words", async () => {
    routeFetch([
      { path: "/ai/settings", reply: { body: settings({ mode: "local", capabilities: { text: usable("gemma-4-e2b"), image: usable("x"), audio: usable("x"), embed: usable("x") } }) } },
      { path: "/components", reply: { body: answer(catalog) } },
      { method: "POST", path: "/ai/test", reply: apiError(502, "AI_ENGINE_ERROR", { reason: "start_failed" }) },
    ]);
    renderPage(<AiSection />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Test: Chat and text" }));
    expect(await screen.findByText(/could not start/)).toBeInTheDocument();
  });

  it("saves an external server: address, key and model names, and never shows the key back", async () => {
    const fetchMock = routeFetch([
      { path: "/ai/settings", reply: { body: settings({ mode: "external", external: { url: "http://192.168.0.10:11434", hasKey: true, keyUnreadable: false, models: { text: "llama3", image: null, audio: null, embed: null } } }) } },
      { path: "/components", reply: { body: answer(catalog) } },
      { method: "PUT", path: "/ai/settings", reply: { body: settings({ mode: "external" }) } },
    ]);
    renderPage(<AiSection />);
    const user = userEvent.setup();
    const url = await screen.findByLabelText("Server address");
    expect(url).toHaveValue("http://192.168.0.10:11434");
    expect(screen.getByLabelText("Key (optional)")).toHaveValue("");
    expect(screen.getByText("A key is stored. Leave empty to keep it.")).toBeInTheDocument();
    // A public http address is refused before anything is sent.
    await user.clear(url);
    await user.type(url, "http://example.com");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/https outside the private network/)).toBeInTheDocument();
    expect(bodies(fetchMock, "PUT", "/ai/settings")).toEqual([]);
    await user.clear(url);
    await user.type(url, "http://192.168.0.20:11434");
    await user.type(screen.getByLabelText("Key (optional)"), "secret-key");
    await user.type(screen.getByLabelText("Describe images"), "llava");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies(fetchMock, "PUT", "/ai/settings")).toHaveLength(1));
    expect(bodies(fetchMock, "PUT", "/ai/settings")[0]).toMatchObject({
      mode: "external",
      external: { url: "http://192.168.0.20:11434", apiKey: "secret-key", models: { text: "llama3", image: "llava", audio: null, embed: null } },
    });
    await waitFor(() => expect(screen.getByLabelText("Key (optional)")).toHaveValue(""));
  });

  it("removing the stored key sends null; an untouched key is left out", async () => {
    const stored = settings({ mode: "external", external: { url: "http://192.168.0.10:11434", hasKey: true, keyUnreadable: true, models: { text: "a", image: null, audio: null, embed: null } } });
    const fetchMock = routeFetch([
      { path: "/ai/settings", reply: { body: stored } },
      { path: "/components", reply: { body: answer(catalog) } },
      { method: "PUT", path: "/ai/settings", reply: { body: stored } },
    ]);
    renderPage(<AiSection />);
    const user = userEvent.setup();
    expect(await screen.findByText(/stored key can no longer be read/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies(fetchMock, "PUT", "/ai/settings")).toHaveLength(1));
    expect((bodies(fetchMock, "PUT", "/ai/settings")[0] as { external: object }).external).not.toHaveProperty("apiKey");
    await user.click(screen.getByRole("button", { name: "Remove the stored key" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies(fetchMock, "PUT", "/ai/settings")).toHaveLength(2));
    expect(bodies(fetchMock, "PUT", "/ai/settings")[1]).toMatchObject({ external: { apiKey: null } });
  });

  it("offers the build choice only when a Vulkan runtime is installed", async () => {
    routeFetch([
      { path: "/ai/settings", reply: { body: settings({ mode: "local" }) } },
      { path: "/components", reply: { body: answer([...catalog, item({ id: "llama-vulkan", state: "installed" })]) } },
    ]);
    renderPage(<AiSection />);
    expect(await screen.findByLabelText("Model engine")).toBeInTheDocument();
  });

  it("shows an error with retry when the settings fail to load", async () => {
    routeFetch([
      { path: "/ai/settings", reply: apiError(500, "INTERNAL_ERROR") },
      { path: "/components", reply: { body: answer(catalog) } },
    ]);
    renderPage(<AiSection />);
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(within(screen.getByRole("alert")).getByText("Server error. Please try again shortly.")).toBeInTheDocument();
  });
});
