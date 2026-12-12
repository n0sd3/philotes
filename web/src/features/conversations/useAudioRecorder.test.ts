import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAudioRecorder } from "./useAudioRecorder";

class FakeRecorder {
  static isTypeSupported = () => true;
  static last: FakeRecorder | null = null;
  state: "inactive" | "recording" = "inactive";
  mimeType = "audio/webm";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor() {
    FakeRecorder.last = this;
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["voice"]) });
    this.onstop?.();
  }
}

const track = { stop: vi.fn() };

beforeEach(() => {
  track.stop.mockClear();
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  Object.defineProperty(navigator, "mediaDevices", {
    value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [track] })) },
    configurable: true,
  });
});

afterEach(() => {
  delete (navigator as { mediaDevices?: unknown }).mediaDevices;
});

describe("useAudioRecorder", () => {
  it("sends only what the owner sent: a later recording that ends by itself is dropped", async () => {
    const onDone = vi.fn();
    const { result } = renderHook(() => useAudioRecorder(onDone));
    await act(() => result.current.start());
    act(() => result.current.send());
    expect(onDone).toHaveBeenCalledTimes(1);

    await act(() => result.current.start());
    // A phone call takes the microphone: the recorder stops without the owner.
    act(() => FakeRecorder.last!.stop());
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(result.current.state).toBe("idle");
  });

  it("releases the microphone when the recorder cannot start", async () => {
    vi.stubGlobal(
      "MediaRecorder",
      class extends FakeRecorder {
        constructor() {
          super();
          throw new DOMException("no", "NotSupportedError");
        }
      },
    );
    const { result } = renderHook(() => useAudioRecorder(vi.fn()));
    await act(() => result.current.start());
    expect(track.stop).toHaveBeenCalled();
    expect(result.current.error).toBe("failed");
  });
});
