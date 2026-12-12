// Paths of DAV resources. Servers write the same path in different ways (`%40` and `@`, absolute and relative
// hrefs), so every comparison works on a canonical path, without the origin.

// Sub-delimiters, ":" and "@" are valid in a segment (RFC 3986, pchar) and stay literal; everything else is
// escaped the same way. "%2F" stays "%2F": it never becomes a "/" that would change the path.
const KEEP_LITERAL = /%(21|24|26|27|28|29|2A|2B|2C|3A|3B|3D|40)/gi;

function canonicalSegment(segment: string): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    return segment;
  }
  return encodeURIComponent(decoded).replace(KEEP_LITERAL, (match) => decodeURIComponent(match));
}

function rawPath(input: string): string {
  try {
    return new URL(input, "http://dav.invalid").pathname;
  } catch {
    return input.replace(/[?#].*$/, "");
  }
}

export const canonicalPath = (input: string): string => rawPath(input).split("/").map(canonicalSegment).join("/");

/** Origin plus canonical path; collections keep (or gain, with `collection`) their trailing slash. */
export function canonicalUrl(input: string, collection = false): string {
  const url = new URL(input);
  const path = canonicalPath(url.pathname);
  return `${url.origin}${collection && !path.endsWith("/") ? `${path}/` : path}`;
}

const withSlash = (path: string) => (path.endsWith("/") ? path : `${path}/`);

export const samePath = (a: string, b: string) => canonicalPath(a).replace(/\/+$/, "") === canonicalPath(b).replace(/\/+$/, "");

/**
 * The resource is a DIRECT child of the collection: never the collection itself, a sibling, a partial name prefix
 * or a sub-collection. Its href comes from the server and becomes the target of a write.
 */
export function insideCollection(collectionPath: string, resource: string): boolean {
  let target = resource;
  const origin = originOf(collectionPath);
  if (origin !== null) {
    // An href may be absolute or protocol-relative: it must stay on the collection's origin (the host rule allowed that one).
    try {
      const resolved = new URL(resource, collectionPath);
      if (resolved.origin !== origin) return false;
      target = resolved.pathname;
    } catch {
      return false;
    }
  }
  const collection = withSlash(canonicalPath(collectionPath));
  const path = canonicalPath(target);
  if (!path.startsWith(collection)) return false;
  const rest = path.slice(collection.length);
  return rest.length > 0 && !rest.includes("/");
}

function originOf(input: string): string | null {
  try {
    return new URL(input).origin;
  } catch {
    return null;
  }
}

/** The same collection URL: same origin and same canonical path (a redirect to another partition host is not "the same"). */
export const sameHome = (a: string, b: string) => originOf(a) === originOf(b) && samePath(a, b);

/** An href resolved against the URL that answered; null when it cannot be one. */
export function resolveHref(href: string, base: string): string | null {
  try {
    return new URL(href, base).toString();
  } catch {
    return null;
  }
}

/** The decoded last segment of a resource href. */
export function resourceNameOfHref(href: string): string {
  const last = canonicalPath(href).replace(/\/+$/, "").split("/").pop() ?? "";
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/** base64url of the resource name: the id the web uses for an event. */
export const resourceIdOf = (name: string): string => Buffer.from(name, "utf8").toString("base64url");

const fatalUtf8 = new TextDecoder("utf-8", { fatal: true });

/** The resource name of an id, or null when it is not one we could have made (then the route answers 404). */
export function resourceNameOf(id: string): string | null {
  if (!/^[A-Za-z0-9_-]{1,340}$/.test(id)) return null;
  const bytes = Buffer.from(id, "base64url");
  if (bytes.length === 0 || bytes.length > 255 || bytes.toString("base64url") !== id) return null;
  let name: string;
  try {
    name = fatalUtf8.decode(bytes);
  } catch {
    return null;
  }
  // eslint-disable-next-line no-control-regex
  if (name === "." || name === ".." || name.includes("/") || /[\u0000-\u001f\u007f]/.test(name)) return null;
  return name;
}

/** The URL of a resource named `name` inside a collection (whose URL ends with "/"). */
export function resourceUrl(collectionUrl: string, name: string): string {
  const url = new URL(collectionUrl);
  url.pathname = `${withSlash(url.pathname)}${encodeURIComponent(name)}`;
  url.search = "";
  url.hash = "";
  return url.toString();
}
