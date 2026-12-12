import { useCallback, useEffect, useRef, useState } from "react";

// Containers the browsers' MediaRecorder can produce, best first (Safari only does mp4).
const CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];

const pickMime = () => CANDIDATES.find((type) => MediaRecorder.isTypeSupported?.(type)) ?? "";
const extensionOf = (mime: string) => (mime.includes("ogg") ? "ogg" : mime.includes("mp4") ? "m4a" : "webm");

export const canRecord = () => typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

/** Voice note recorder: start, then stop with `send` (the file goes to `onDone`) or `cancel`. */
export function useAudioRecorder(onDone: (file: File) => void) {
  const [state, setState] = useState<"idle" | "starting" | "recording">("idle");
  const [error, setError] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  // A start answered after cancel or unmount is dropped: its stream is released at once.
  const token = useRef(0);
  const wanted = useRef(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const release = useCallback(() => {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    recorder.current = null;
  }, []);

  const start = useCallback(async () => {
    const mine = ++token.current;
    // Only `send` keeps a recording; one that ends by itself (call, unplugged headset) is dropped.
    wanted.current = false;
    setError(null);
    setState("starting");
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (mine !== token.current) {
        media.getTracks().forEach((track) => track.stop());
        return;
      }
      // Held before anything else can throw, so the catch below releases the microphone.
      stream.current = media;
      const mime = pickMime();
      const rec = new MediaRecorder(media, mime ? { mimeType: mime } : undefined);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
      recorder.current = rec;
      rec.start();
      setState("recording");
      // `onstop` is the only moment the whole recording exists; `send` marks it wanted.
      rec.onstop = () => {
        release();
        setState("idle");
        if (!wanted.current || chunks.length === 0) return;
        const type = rec.mimeType || mime || "audio/webm";
        onDoneRef.current(new File(chunks, `voice-${Date.now()}.${extensionOf(type)}`, { type: type.split(";")[0] }));
      };
    } catch (e) {
      release();
      setState("idle");
      setError((e as Error).name === "NotAllowedError" ? "denied" : "failed");
    }
  }, [release]);

  const finish = useCallback(
    (keep: boolean) => {
      token.current++;
      wanted.current = keep;
      const rec = recorder.current;
      if (rec && rec.state !== "inactive") {
        rec.stop();
      } else {
        release();
        setState("idle");
      }
    },
    [release],
  );

  useEffect(
    () => () => {
      token.current++;
      wanted.current = false;
      if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
      release();
    },
    [release],
  );

  return { state, error, start, send: () => finish(true), cancel: () => finish(false) };
}
