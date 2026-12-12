import type { AppleService } from "@philotes/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { appleKeys, beatApple } from "./api";

const BEAT_MS = 30_000;

/**
 * While a page of `service` is mounted, the tab is visible and the session is alive, asks the bridge to sync now and every
 * 30 s, then refreshes the lists (not an item being edited: its form must not change under the owner's hands).
 * One beat at a time; errors are silent: the status line says what is wrong.
 */
export function useAppleLiveRefresh(service: AppleService, enabled: boolean) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    let running = false;
    let stopped = false;
    const beat = async () => {
      if (running || stopped || document.visibilityState === "hidden") return;
      running = true;
      try {
        await beatApple(service);
        if (stopped) return;
        // Drive: only the folders (Recents, Recently Deleted and storage go to Apple on every call, and are not read on a beat).
        const keys: Array<readonly string[]> =
          service === "drive"
            ? [["apple", "drive", "folder"]]
            : [service === "reminders" ? appleKeys.reminderLists : service === "notes" ? appleKeys.noteFolders : appleKeys.photoCounts, ["apple", service, "page"]];
        await Promise.all([...keys, appleKeys.status].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
      } catch {
        // Silent: a beat that failed is simply the next one.
      } finally {
        running = false;
      }
    };
    void beat();
    const timer = setInterval(() => void beat(), BEAT_MS);
    const onVisible = () => document.visibilityState === "visible" && void beat();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [service, enabled, queryClient]);
}
