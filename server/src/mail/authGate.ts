// Confirmation before a credential is condemned. Gmail and iCloud answer `NO [AUTHENTICATIONFAILED]` to temporary
// blocks too (too many connections, abuse protection); one refusal once kept an account in auth_error for days
// with the right password. Confirmed = several refusals in a row with the same sealed secret, spread over a
// minimum span. State lives in memory: a restart forgets it, which errs on the side of not marking.
import { MAIL_LIMITS } from "./providers.js";

type Streak = { secret: string; count: number; firstAt: number; lastAt: number };

export type AuthGate = {
  /** Records a refusal; true when it is confirmed and the account may be marked. */
  recordFailure(accountId: string, secret: string): boolean;
  /** A login accepted with `secret` clears the count (a count kept for another secret stays). */
  recordSuccess(accountId: string, secret: string): void;
  forget(accountId: string): void;
};

export function createAuthGate(now: () => number = Date.now): AuthGate {
  const streaks = new Map<string, Streak>();
  return {
    recordFailure(accountId, secret) {
      const at = now();
      for (const [key, item] of streaks) if (at - item.lastAt > MAIL_LIMITS.authForgetMs) streaks.delete(key);
      const previous = streaks.get(accountId);
      const streak =
        previous && previous.secret === secret
          ? { ...previous, count: previous.count + 1, lastAt: at }
          : { secret, count: 1, firstAt: at, lastAt: at };
      streaks.set(accountId, streak);
      return streak.count >= MAIL_LIMITS.authConfirmFailures && streak.lastAt - streak.firstAt >= MAIL_LIMITS.authConfirmSpanMs;
    },
    recordSuccess(accountId, secret) {
      if (streaks.get(accountId)?.secret === secret) streaks.delete(accountId);
    },
    forget(accountId) {
      streaks.delete(accountId);
    },
  };
}
