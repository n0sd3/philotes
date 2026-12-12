import { useEffect } from "react";

/**
 * Keeps --ph-vh (visible height) and --ph-vv-top (visual viewport offset) on <html>, so the shell and the dialogs
 * shrink above the phone keyboard instead of hiding their actions behind it.
 */
export function useVisualViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    const root = document.documentElement;
    const sync = () => {
      root.style.setProperty("--ph-vh", `${viewport?.height ?? window.innerHeight}px`);
      root.style.setProperty("--ph-vv-top", `${viewport?.offsetTop ?? 0}px`);
    };
    sync();
    viewport?.addEventListener("resize", sync);
    viewport?.addEventListener("scroll", sync);
    window.addEventListener("resize", sync);
    return () => {
      viewport?.removeEventListener("resize", sync);
      viewport?.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
    };
  }, []);
}
