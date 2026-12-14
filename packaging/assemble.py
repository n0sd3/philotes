#!/usr/bin/env python3
"""Assembles the portable folders and archives. Runs inside tools/check.sh (see build-inner.sh).

usage: assemble.py <version> <stage> <out> <platform>...
  stage = folder with the production node_modules plus server/, shared/, web/ (made by build-inner.sh)
"""
import gzip, hashlib, io, os, shutil, sys, tarfile, urllib.request, zipfile

NODE_VERSION = "24.22.3"
# SHA-256 of the official archives, copied from https://nodejs.org/dist/v24.22.3/SHASUMS256.txt on 2026-12-14.
# To move to a new Node version: change NODE_VERSION, fetch SHASUMS256.txt again, replace the four values.
PINS = {
    "win-x64": ("node-v24.22.3-win-x64.zip", "e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f"),
    "macos-arm64": ("node-v24.22.3-darwin-arm64.tar.gz", "ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd"),
    "macos-x64": ("node-v24.22.3-darwin-x64.tar.gz", "977614af0504c81045e7fd85596dbca0e5f951b96681516dadafedcca8c447f7"),
    "linux-x64": ("node-v24.22.3-linux-x64.tar.xz", "4f2b175a6d53a5c617a80dba2676238a0688cef28c6da4eba35c7d844e66fcfb"),
}
LAUNCHER = {"win-x64": "Philotes.cmd", "macos-arm64": "Philotes.command", "macos-x64": "Philotes.command", "linux-x64": "philotes.sh"}
MTIME = 1767225600  # 2026-01-01, fixed so two builds of the same inputs match
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, ".cache", "portable")


def die(msg):
    sys.exit("assemble.py: " + msg)


def fetch_node(platform):
    name, want = PINS[platform]
    path = os.path.join(CACHE, name)
    os.makedirs(CACHE, exist_ok=True)
    if not os.path.exists(path):
        print("downloading", name, flush=True)
        urllib.request.urlretrieve(f"https://nodejs.org/dist/v{NODE_VERSION}/{name}", path + ".part")
        os.replace(path + ".part", path)
    with open(path, "rb") as f:
        got = hashlib.sha256(f.read()).hexdigest()
    if got != want:
        os.remove(path)  # do not keep a bad download
        die(f"SHA-256 mismatch for {name}: expected {want}, got {got}")
    return path


def node_files(platform):
    """Only the node binary and Node's LICENSE, from the official archive."""
    path = fetch_node(platform)
    top = PINS[platform][0].removesuffix(".zip").removesuffix(".tar.gz").removesuffix(".tar.xz")
    out = {}
    if path.endswith(".zip"):
        with zipfile.ZipFile(path) as z:
            out["node.exe"] = z.read(f"{top}/node.exe")
            out["NODE-LICENSE"] = z.read(f"{top}/LICENSE")
    else:
        with tarfile.open(path) as t:
            out["node"] = t.extractfile(f"{top}/bin/node").read()
            out["NODE-LICENSE"] = t.extractfile(f"{top}/LICENSE").read()
    return out


def read(path):
    with open(path, "rb") as f:
        return f.read()


def write(dest, data, mode):
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    with open(dest, "wb") as f:
        f.write(data)
    os.chmod(dest, mode)


def copy_tree(src, dst):
    for base, dirs, files in os.walk(src):
        dirs.sort()
        if ".bin" in dirs:
            dirs.remove(".bin")  # npm's command shims are symlinks and nothing here runs them
        for d in dirs:
            if os.path.islink(os.path.join(base, d)):
                die("symlink in the stage: " + os.path.join(base, d))
        for n in sorted(files):
            p = os.path.join(base, n)
            if os.path.islink(p):
                die("symlink in the stage: " + p)
            write(os.path.join(dst, os.path.relpath(p, src)), read(p), 0o755 if os.stat(p).st_mode & 0o111 else 0o644)


def crlf(data):
    return data.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")


def build_folder(platform, folder, stage):
    shutil.rmtree(folder, ignore_errors=True)
    fix = crlf if platform == "win-x64" else (lambda b: b)
    pk = os.path.join(ROOT, "packaging")
    launcher = LAUNCHER[platform]
    # The .cmd must be CRLF; the shell launchers must be LF (a CR breaks the shebang).
    write(os.path.join(folder, launcher), fix(read(os.path.join(pk, "launchers", launcher)).replace(b"\r\n", b"\n")), 0o755)
    for t in ("LEIA-ME.txt", "README.txt"):
        write(os.path.join(folder, t), fix(read(os.path.join(pk, "text", t)).replace(b"\r\n", b"\n")), 0o644)
    for name, data in node_files(platform).items():
        write(os.path.join(folder, "runtime", name), data, 0o644 if name == "NODE-LICENSE" else 0o755)
    copy_tree(stage, os.path.join(folder, "app"))
    # The stage's root package.json only served `npm ci` (workspaces, overrides): nothing reads it at run time.
    os.remove(os.path.join(folder, "app", "package.json"))
    for lic in ("LICENSE", "THIRD_PARTY_LICENSES.md"):
        write(os.path.join(folder, "app", lic), read(os.path.join(ROOT, lic)), 0o644)
    # PGlite is PostgreSQL compiled to WebAssembly; its npm package does not carry PostgreSQL's own notice.
    write(os.path.join(folder, "app", "POSTGRESQL-LICENSE.txt"), read(os.path.join(pk, "POSTGRESQL-LICENSE.txt")), 0o644)


def entries(folder):
    out = []
    for base, dirs, files in os.walk(folder):
        for n in dirs + files:
            out.append(os.path.relpath(os.path.join(base, n), folder))
    return sorted(out)


def archive(platform, folder, dest):
    items = ["."] + entries(folder)
    if platform == "win-x64":
        with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
            for rel in items:
                p = os.path.join(folder, rel)
                isdir = os.path.isdir(p)
                arc = "Philotes" + ("" if rel == "." else "/" + rel.replace(os.sep, "/")) + ("/" if isdir else "")
                zi = zipfile.ZipInfo(arc, (2026, 1, 1, 0, 0, 0))
                zi.create_system = 3
                zi.external_attr = ((0o40755 if isdir else 0o100644) << 16) | (0x10 if isdir else 0)
                zi.compress_type = zipfile.ZIP_STORED if isdir else zipfile.ZIP_DEFLATED
                z.writestr(zi, b"" if isdir else read(p), compresslevel=9)
    else:
        raw = io.BytesIO()
        with tarfile.open(fileobj=raw, mode="w", format=tarfile.GNU_FORMAT) as t:
            for rel in items:
                p = os.path.join(folder, rel)
                ti = tarfile.TarInfo("Philotes" + ("" if rel == "." else "/" + rel))
                ti.mtime, ti.uid, ti.gid, ti.uname, ti.gname = MTIME, 0, 0, "", ""
                if os.path.isdir(p):
                    ti.type, ti.mode = tarfile.DIRTYPE, 0o755
                    t.addfile(ti)
                else:
                    ti.size = os.path.getsize(p)
                    ti.mode = 0o755 if os.stat(p).st_mode & 0o111 else 0o644
                    with open(p, "rb") as f:
                        t.addfile(ti, f)
        with open(dest, "wb") as f, gzip.GzipFile(fileobj=f, mode="wb", mtime=0, compresslevel=9) as g:
            g.write(raw.getvalue())


def main():
    if len(sys.argv) < 5:
        die(__doc__)
    version, stage, out, platforms = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:]
    for p in platforms:
        if p not in PINS:
            die("unknown platform " + p)
    os.makedirs(out, exist_ok=True)
    for p in platforms:
        name = f"Philotes-{version}-{p}"
        folder = os.path.join(out, name)
        build_folder(p, folder, stage)
        dest = os.path.join(out, name + (".zip" if p == "win-x64" else ".tar.gz"))
        archive(p, folder, dest)
        print("built", dest, os.path.getsize(dest), "bytes", flush=True)
    with open(os.path.join(out, "SHA256SUMS.txt"), "w") as f:
        for n in sorted(x for x in os.listdir(out) if x.endswith((".zip", ".tar.gz"))):
            f.write(f"{hashlib.sha256(read(os.path.join(out, n))).hexdigest()}  {n}\n")


main()
