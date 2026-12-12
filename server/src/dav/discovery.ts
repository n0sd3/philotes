// Discovery: the entry point names the principal, the principal names the home. On iCloud the home lives on a
// partition host (pNN-caldav.icloud.com, pNN-contacts.icloud.com), which the host rule allows.
import { DAV, CALDAV, CARDDAV, parseMultistatus, propHrefs } from "./xml.js";
import { DavError, type DavContext, davRequest, expectMultistatus } from "./http.js";
import { allowedUrl } from "./providers.js";

export type DavService = "caldav" | "carddav";

const PRINCIPAL_BODY = `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>`;
const HOME_BODY = {
  caldav: `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="${CALDAV}"><d:prop><c:calendar-home-set/></d:prop></d:propfind>`,
  carddav: `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:card="${CARDDAV}"><d:prop><card:addressbook-home-set/></d:prop></d:propfind>`,
};

/** The first href the rule allows, resolved against the URL that answered. None at all: PROTOCOL; only refused ones: HOST_REFUSED. */
function pick(ctx: DavContext, base: string, hrefs: string[]): string {
  let refused = false;
  for (const href of hrefs) {
    let url: string;
    try {
      url = new URL(href, base).toString();
    } catch {
      continue;
    }
    if (allowedUrl(ctx.provider, url, ctx.davDev)) return url;
    refused = true;
  }
  throw new DavError(refused ? "HOST_REFUSED" : "PROTOCOL", null, "PROPFIND");
}

export async function discover(ctx: DavContext, service: DavService, entry: string): Promise<{ principalUrl: string; homeUrl: string }> {
  const first = await davRequest(ctx, "PROPFIND", entry, { depth: "0", body: PRINCIPAL_BODY });
  const principalAnswer = parseMultistatus(expectMultistatus(first, "PROPFIND"));
  // A cut body is malformed XML, however good its first response looks.
  if (principalAnswer.incomplete) throw new DavError("PROTOCOL", null, "PROPFIND");
  const principals = principalAnswer.responses.flatMap((r) => propHrefs(r, DAV, "current-user-principal"));
  const principalUrl = pick(ctx, first.url, principals);
  const second = await davRequest(ctx, "PROPFIND", principalUrl, { depth: "0", body: HOME_BODY[service] });
  const homeAnswer = parseMultistatus(expectMultistatus(second, "PROPFIND"));
  if (homeAnswer.incomplete) throw new DavError("PROTOCOL", null, "PROPFIND");
  const homes = homeAnswer.responses.flatMap((r) =>
    service === "caldav" ? propHrefs(r, CALDAV, "calendar-home-set") : propHrefs(r, CARDDAV, "addressbook-home-set"),
  );
  const home = new URL(pick(ctx, second.url, homes));
  if (!home.pathname.endsWith("/")) home.pathname += "/";
  return { principalUrl, homeUrl: home.toString() };
}
