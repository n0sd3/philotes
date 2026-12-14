import type { AiCapabilityState, Message, MessageMedia } from "@philotes/shared";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderPage } from "../../test/utils";
import { message } from "../conversations/fixtures";
import { MessageBubble } from "../conversations/MessageBubble";
import { apiError, routeFetch } from "../icloud/routeFetch";
import { settings, usable } from "./fixtures";

const off: AiCapabilityState = { available: false, model: null, reason: "no_model" };
const media = (over: Partial<MessageMedia> = {}): MessageMedia => ({ id: "01900000-0000-7000-8000-0000000000f1", mime: "audio/ogg", size: 2048, name: null, width: null, height: null, durationMs: 3000, state: "ready", aiText: null, ...over });
const ACTIONS = { reply: false, react: false, copy: false, edit: false, delete: false, star: false };
const voice = (over: Partial<Message> = {}) => message({ kind: "audio", body: null, media: media(), ...over });
const show = (m: Message) => renderPage(<ul><li><MessageBubble message={m} actions={ACTIONS} isGroup={false} onAction={() => undefined} /></li></ul>);
const ai = (audio = usable("whisper"), image = usable("gemma-4-e2b")) => ({ path: "/ai/settings", reply: { body: settings({ mode: "local", capabilities: { text: off, image, audio, embed: off } }) } });

describe("AI text under a bubble", () => {
  it("offers Transcribe on a ready audio message and shows the result under it", async () => {
    const fetchMock = routeFetch([
      ai(),
      { method: "POST", path: `/ai/transcribe/${voice().conversationId}/wa-1`, reply: { body: { text: "Oi, tudo bem?" } } },
    ]);
    show(voice());
    await userEvent.setup().click(await screen.findByRole("button", { name: "Transcribe" }));
    expect(await screen.findByText("Oi, tudo bem?")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Transcribe" })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it("offers Describe on an image, with the same path shape", async () => {
    routeFetch([ai(), { method: "POST", path: `/ai/describe/${voice().conversationId}/wa-1`, reply: { body: { text: "Uma praia." } } }]);
    show(message({ kind: "image", body: null, media: media({ mime: "image/jpeg" }) }));
    await userEvent.setup().click(await screen.findByRole("button", { name: "Describe" }));
    expect(await screen.findByText("Uma praia.")).toBeInTheDocument();
  });

  it("shows a text that is already saved, with no button", async () => {
    routeFetch([ai()]);
    show(voice({ media: media({ aiText: "Já transcrito" }) }));
    expect(await screen.findByText("Já transcrito")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Transcribe" })).not.toBeInTheDocument();
  });

  it("offers nothing when the capability is not available, the file is not ready, or the settings are unknown", async () => {
    routeFetch([ai(off)]);
    show(voice());
    await waitFor(() => expect(screen.getByLabelText("Audio")).toBeInTheDocument());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("button", { name: "Transcribe" })).not.toBeInTheDocument();
  });

  it("does not offer it on a file that is still pending", async () => {
    routeFetch([ai()]);
    show(voice({ media: media({ state: "pending" }) }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("button", { name: "Transcribe" })).not.toBeInTheDocument();
  });

  it("does not offer it when the settings cannot be read", async () => {
    routeFetch([{ path: "/ai/settings", reply: apiError(500, "INTERNAL_ERROR") }]);
    show(voice());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("button", { name: "Transcribe" })).not.toBeInTheDocument();
  });

  it("says why it failed and lets the owner try again", async () => {
    let fail = true;
    routeFetch([
      ai(),
      { method: "POST", path: `/ai/transcribe/${voice().conversationId}/wa-1`, reply: () => (fail ? apiError(409, "AI_NEEDS_FFMPEG") : { body: { text: "Agora foi" } }) },
    ]);
    show(voice());
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Transcribe" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This format needs ffmpeg. Install it in Settings → Components");
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Agora foi")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
