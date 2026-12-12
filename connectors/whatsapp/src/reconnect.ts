// What a closed socket means, and how long to wait before the next one.

export type CloseAction = "logout" | "stop" | "reconnect";

/** 401/403: the account unlinked this device (or was banned); 440: another socket took over the same credentials. */
export function closeAction(statusCode: number | undefined): CloseAction {
  if (statusCode === 401 || statusCode === 403) return "logout";
  // Reconnecting would only start a fight with the other socket; the credentials stay valid.
  if (statusCode === 440) return "stop";
  // 515 (restart required after pairing) and 500 (the library's code for any unknown stream error) included.
  return "reconnect";
}

/** min(2 s · 2^attempt, 60 s) plus up to 25 % jitter. */
export function reconnectDelayMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(2000 * 2 ** attempt, 60_000);
  return Math.round(base * (1 + random() * 0.25));
}

/**
 * Pairing by code writes creds.me before the device exists on the server's side. If the socket dies before the
 * pairing completes, the next socket would try to log in with a device that was never registered and never pair
 * again. 515 is the normal restart right after a successful pairing; creds.account appears once it completed.
 */
export function shouldClearPartialCreds(statusCode: number | undefined, creds: { me?: unknown; registered?: boolean; account?: unknown }): boolean {
  return !!creds.me && !creds.registered && !creds.account && statusCode !== 515;
}
