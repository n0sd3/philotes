#!/usr/bin/env python3
"""Structural checks on the archives in dist-portable/. usage: python3 -I packaging/verify-archives.py [dist-portable]"""
import glob, json, os, re, struct, sys, tarfile, zipfile

BAD = re.compile(r"/node_modules/(typescript|vitest|vite|eslint|drizzle-kit|libzapitu-rf|libsignal|@esbuild|esbuild)(/|$)", re.I)
fails = []


def check(ok, msg):
    print(("ok    " if ok else "FAIL  ") + msg)
    if not ok:
        fails.append(msg)


def load(path):
    """-> {name: (data-reader, mode, is_symlink, size)}"""
    out = {}
    if path.endswith(".zip"):
        z = zipfile.ZipFile(path)
        for i in z.infolist():
            mode = i.external_attr >> 16
            out[i.filename] = (lambda i=i: z.read(i), mode & 0o7777, (mode & 0o170000) == 0o120000, i.file_size, i.is_dir())
    else:
        t = tarfile.open(path)
        for m in t.getmembers():
            out[m.name] = ((lambda m=m: t.extractfile(m).read()), m.mode, m.issym() or m.islnk(), m.size, m.isdir())
    return out


MAGIC = {
    "win-x64": lambda b: b[:2] == b"MZ" and struct.unpack_from("<H", b, struct.unpack_from("<I", b, 0x3C)[0] + 4)[0] == 0x8664,
    "macos-arm64": lambda b: struct.unpack("<I", b[:4])[0] == 0xFEEDFACF and struct.unpack("<I", b[4:8])[0] == 0x0100000C,
    "macos-x64": lambda b: struct.unpack("<I", b[:4])[0] == 0xFEEDFACF and struct.unpack("<I", b[4:8])[0] == 0x01000007,
    "linux-x64": lambda b: b[:4] == b"\x7fELF" and b[4] == 2 and struct.unpack_from("<H", b, 18)[0] == 0x3E,
}
LAUNCHER = {"win-x64": "Philotes.cmd", "macos-arm64": "Philotes.command", "macos-x64": "Philotes.command", "linux-x64": "philotes.sh"}

d = sys.argv[1] if len(sys.argv) > 1 else "dist-portable"
paths = sorted(glob.glob(os.path.join(d, "Philotes-*.zip")) + glob.glob(os.path.join(d, "Philotes-*.tar.gz")))
check(len(paths) == 4, f"four archives found ({len(paths)})")
for path in paths:
    plat = next(p for p in MAGIC if f"-{p}." in path)
    print(f"--- {os.path.basename(path)} ({os.path.getsize(path) / 1e6:.1f} MB)")
    e = load(path)
    e = {k.rstrip("/") + ("/" if v[4] else ""): v for k, v in e.items()}
    names = list(e)
    check(all(n == "Philotes/" or n.startswith("Philotes/") for n in names), "everything under Philotes/")
    check(not any(v[2] for v in e.values()), "no symlinks or hard links")
    check(not any(n.endswith(".ts") and not n.endswith(".d.ts") for n in names if n.startswith(("Philotes/app/server/", "Philotes/app/shared/", "Philotes/app/web/", "Philotes/app/node_modules/@philotes/", "Philotes/app/connectors/"))), "no .ts sources of ours (third-party packages may ship theirs)")
    check(not any(BAD.search("/" + n) for n in names), "no dev dependencies, no libzapitu/libsignal")
    check(not any(n.startswith("Philotes/data") for n in names), "no data folder")
    check(not any("/node_modules/@philotes/" in n and not n.startswith(("Philotes/app/node_modules/@philotes/shared/", "Philotes/app/node_modules/@philotes/")) for n in names) and not [n for n in names if n.startswith("Philotes/app/node_modules/@philotes/") and not n.startswith("Philotes/app/node_modules/@philotes/shared") and n != "Philotes/app/node_modules/@philotes/"], "node_modules/@philotes holds only shared")
    l = "Philotes/" + LAUNCHER[plat]
    check(l in e, "launcher " + LAUNCHER[plat])
    body = e[l][0]()
    if plat == "win-x64":
        check(b"\r\n" in body and not re.search(rb"(?<!\r)\n", body), ".cmd is CRLF only")
        check(all(b < 128 for b in body), ".cmd is plain ASCII")
        rt = "Philotes/runtime/node.exe"
    else:
        check(b"\r" not in body and body.startswith(b"#!/bin/sh\n"), "launcher is LF with a shebang")
        check(e[l][1] & 0o111 == 0o111, f"launcher exec bit ({oct(e[l][1])})")
        rt = "Philotes/runtime/node"
        check(rt in e and e[rt][1] & 0o111 == 0o111, "runtime/node exec bit")
    check(rt in e and MAGIC[plat](e[rt][0]()[:4096]), f"{rt} header is {plat}")
    check({"Philotes/runtime/NODE-LICENSE", "Philotes/LEIA-ME.txt", "Philotes/README.txt", "Philotes/app/LICENSE", "Philotes/app/THIRD_PARTY_LICENSES.md", "Philotes/app/server/dist/main.js", "Philotes/app/web/dist/index.html", "Philotes/app/node_modules/@philotes/shared/dist/index.js", "Philotes/app/POSTGRESQL-LICENSE.txt", "Philotes/app/server/package.json", "Philotes/app/server/dist/db/migrations/0000_extensions.sql"} <= set(names), "licences, texts, server main.js, migrations, web index.html, shared present")
    # The WhatsApp connector: our code and the manifest of its packages, never the packages (v0.9).
    wa = "Philotes/app/connectors/whatsapp/"
    check({wa + "dist/index.js", wa + "package.json", wa + "scripts/patch-lib.mjs", wa + "component-manifest.json", wa + "LICENSE"} <= set(names), "the connector's code, patch script and manifest present")
    check(not any(n.startswith(wa + "node_modules/") for n in names), "none of the connector's packages")
    if wa + "component-manifest.json" in e:
        m = json.loads(e[wa + "component-manifest.json"][0]())
        paths = [p.get("path") for p in m.get("packages", [])]
        check(m.get("format") == 1 and re.fullmatch(r"[0-9a-f]{12}", str(m.get("version"))) and "node_modules/libsignal" in paths and "node_modules/libzapitu-rf" in paths, f"connector manifest {m.get('version')} lists {len(paths)} packages, libsignal and libzapitu-rf among them")
    check(any(n.startswith("Philotes/app/node_modules/@electric-sql/pglite/dist/") and n.endswith(".wasm") for n in names), "the embedded database's .wasm is present")
    check("Philotes/app/package.json" not in names, "no build-only package.json in app/")
    check(sorted(n for n in names if n.startswith("Philotes/runtime/")) == sorted(["Philotes/runtime/", rt, "Philotes/runtime/NODE-LICENSE"]), "runtime holds only node and its licence")
    if plat == "win-x64":
        for t in ("Philotes/LEIA-ME.txt", "Philotes/README.txt"):
            check(b"\r\n" in e[t][0](), t + " is CRLF")
    print(f"      {len(names)} entries, {sum(v[3] for v in e.values()) / 1e6:.0f} MB unpacked")
print("FAILED: %d" % len(fails) if fails else "ALL OK")
sys.exit(1 if fails else 0)
