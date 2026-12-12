/**
 * Sent with every answer (app.ts), and written by hand on streams that bypass the reply hooks (events).
 * `img-src https:`: the e-mail reader's srcdoc frame inherits this policy, so "Load images" needs it; the frame's
 * own policy keeps remote images blocked until the owner asks.
 */
export const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy":
    "default-src 'self'; img-src 'self' data: blob: https:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};
