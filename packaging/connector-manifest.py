#!/usr/bin/env python3
"""Writes the WhatsApp connector's component manifest from package-lock.json (v0.9).

usage: python3 -I packaging/connector-manifest.py <package-lock.json> <out.json>

The portable folder cannot ship the connector's dependencies (libsignal is GPL-3.0): the app downloads them when the
owner asks, from this list. It is the production dependency closure of @philotes/connector-whatsapp, walked the way
Node resolves (the nearest node_modules/<name> upward from the depending package), with each tarball's URL and
integrity. Exit 1 on anything the server could not verify (no sha512 integrity, a non-https URL) or could not place
(two packages on one path).
"""
import hashlib, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONNECTOR = "connectors/whatsapp"
PATCH = os.path.join(ROOT, CONNECTOR, "scripts", "patch-lib.mjs")
INTEGRITY = re.compile(r"^sha512-[A-Za-z0-9+/]{86}==$")


class Refused(Exception):
    pass


def parent(location):
    """The folder that holds `location`'s own node_modules lookups next: "a/node_modules/b" -> "a"."""
    if "/node_modules/" in location:
        return location.rsplit("/node_modules/", 1)[0]
    if location.startswith("node_modules/"):
        return ""
    return location.rsplit("/", 1)[0] if "/" in location else ""


def find(packages, start, name):
    """The lockfile key Node would load `name` from, starting at the package at `start`; None when absent."""
    here = start
    while True:
        key = (here + "/" if here else "") + "node_modules/" + name
        if key in packages:
            return key
        if here == "":
            return None
        here = parent(here)


def declared_licence(entry, key, installed_root):
    if isinstance(entry.get("license"), str):
        return entry["license"]
    # Older packages omit it from the lockfile; the installed copy may still say.
    try:
        with open(os.path.join(installed_root, key, "package.json"), encoding="utf-8") as f:
            value = json.load(f).get("license")
    except (OSError, ValueError):
        return None
    if isinstance(value, dict):
        value = value.get("type")
    return value if isinstance(value, str) else None


def build_manifest(lock, patch_bytes, installed_root):
    packages = lock["packages"]
    if CONNECTOR not in packages:
        raise Refused(f"{CONNECTOR} is not in the lockfile")
    seen, order, todo = set(), [], [CONNECTOR]
    while todo:
        at = todo.pop(0)
        entry = packages[at]
        wanted = dict(entry.get("dependencies", {}))
        optional = set(entry.get("optionalDependencies", {}))
        wanted.update(entry.get("optionalDependencies", {}))
        meta = entry.get("peerDependenciesMeta", {})
        for name in entry.get("peerDependencies", {}):
            if not meta.get(name, {}).get("optional"):
                wanted[name] = entry["peerDependencies"][name]
        for name in sorted(wanted):
            key = find(packages, at, name)
            if key is None:
                if name in optional:
                    continue  # an optional dependency npm left out (another platform)
                raise Refused(f"{name}, needed by {at or 'the root'}, is not in the lockfile")
            if key in seen:
                continue
            seen.add(key)
            target = packages[key]
            if target.get("link") or target.get("dev"):
                continue  # a workspace link (@philotes/server) or a dev-only package: never shipped
            order.append(key)
            todo.append(key)

    out, paths = [], {}
    strip = lambda key: key[len(CONNECTOR) + 1:] if key.startswith(CONNECTOR + "/") else key
    for key in sorted(order, key=strip):
        entry = packages[key]
        path = strip(key)
        if path in paths:
            raise Refused(f"{key} and {paths[path]} would both land on {path}")
        paths[path] = key
        resolved, integrity = entry.get("resolved"), entry.get("integrity")
        if not isinstance(resolved, str) or not resolved.startswith("https://"):
            raise Refused(f"{key}: the tarball URL is not https ({resolved!r})")
        if not isinstance(integrity, str) or not INTEGRITY.match(integrity):
            raise Refused(f"{key}: no sha512 integrity ({integrity!r})")
        out.append({
            "path": path,
            "version": entry["version"],
            "resolved": resolved,
            "integrity": integrity,
            "license": declared_licence(entry, key, installed_root),
            "hasInstallScript": bool(entry.get("hasInstallScript")),
        })
    written = json.dumps(out, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    version = hashlib.sha256(written + patch_bytes).hexdigest()[:12]
    return {"format": 1, "version": version, "packages": out}


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    with open(sys.argv[1], encoding="utf-8") as f:
        lock = json.load(f)
    with open(PATCH, "rb") as f:
        patch = f.read()
    try:
        manifest = build_manifest(lock, patch, os.path.dirname(os.path.abspath(sys.argv[1])))
    except Refused as error:
        sys.exit("connector-manifest.py: " + str(error))
    with open(sys.argv[2], "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=1, ensure_ascii=False)
        f.write("\n")
    scripts = [p["path"] for p in manifest["packages"] if p["hasInstallScript"]]
    print(f"connector manifest {manifest['version']}: {len(manifest['packages'])} packages; install scripts (never run): {', '.join(scripts) or 'none'}")


if __name__ == "__main__":
    main()
