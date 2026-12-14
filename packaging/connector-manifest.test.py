#!/usr/bin/env python3
"""Checks connector-manifest.py on a hand-written lockfile. usage: python3 -I packaging/connector-manifest.test.py"""
import copy, importlib.util, json, os, tempfile

spec = importlib.util.spec_from_file_location("connector_manifest", os.path.join(os.path.dirname(os.path.abspath(__file__)), "connector-manifest.py"))
cm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cm)

SHA = "sha512-" + "A" * 86 + "=="


def pkg(version, **extra):
    name = extra.pop("name", "x")
    return {"version": version, "resolved": f"https://registry.npmjs.org/{name}/-/{name}-{version}.tgz", "integrity": SHA, **extra}


LOCK = {
    "packages": {
        "": {"workspaces": ["server", "connectors/*"]},
        "connectors/whatsapp": {"dependencies": {"@philotes/server": "*", "a": "1", "c": "2"}, "devDependencies": {"devonly": "1"}, "optionalDependencies": {"gone": "1"}},
        "node_modules/@philotes/server": {"resolved": "server", "link": True},
        "server": {"dependencies": {"fastify": "5"}},
        "node_modules/fastify": pkg("5.0.0"),
        "node_modules/a": pkg("1.0.0", dependencies={"b": "1"}, hasInstallScript=True, license="MIT"),
        # b is nested under a; p is a required peer of b, q an optional one (not followed).
        "node_modules/a/node_modules/b": pkg("1.0.0", peerDependencies={"p": "1", "q": "1"}, peerDependenciesMeta={"q": {"optional": True}}),
        "connectors/whatsapp/node_modules/c": pkg("2.0.0", license="GPL-3.0"),
        "node_modules/c": pkg("1.0.0"),
        "node_modules/p": pkg("1.0.0"),
        "node_modules/q": pkg("1.0.0"),
        "node_modules/devonly": pkg("1.0.0", dev=True),
    }
}


def expect_refused(lock, words):
    try:
        cm.build_manifest(lock, b"patch", "/nonexistent")
    except cm.Refused as error:
        assert words in str(error), str(error)
        return
    raise AssertionError("expected a refusal: " + words)


m = cm.build_manifest(LOCK, b"patch", "/nonexistent")
paths = [p["path"] for p in m["packages"]]
# The connector's own c (2.0.0) lands at node_modules/c; root's c 1.0.0 is not in the closure (nobody reaches it).
assert paths == ["node_modules/a", "node_modules/a/node_modules/b", "node_modules/c", "node_modules/p"], paths
assert next(p for p in m["packages"] if p["path"] == "node_modules/c")["version"] == "2.0.0"
assert [p["hasInstallScript"] for p in m["packages"]] == [True, False, False, False]
assert [p["license"] for p in m["packages"]] == ["MIT", None, "GPL-3.0", None]
assert m["format"] == 1 and len(m["version"]) == 12
# The version follows the packages and the patch script.
assert cm.build_manifest(LOCK, b"other patch", "/nonexistent")["version"] != m["version"]

# A licence missing from the lockfile is read from the installed copy.
with tempfile.TemporaryDirectory() as root:
    os.makedirs(os.path.join(root, "node_modules/p"))
    with open(os.path.join(root, "node_modules/p/package.json"), "w") as f:
        json.dump({"license": {"type": "BSD-2-Clause"}}, f)
    got = cm.build_manifest(LOCK, b"patch", root)
    assert next(p for p in got["packages"] if p["path"] == "node_modules/p")["license"] == "BSD-2-Clause"

# Two packages on one path: b also needs c, and from b Node finds the root's c 1.0.0, while the connector's own c
# 2.0.0 sits under connectors/whatsapp/: both would become node_modules/c in the component.
lock = copy.deepcopy(LOCK)
lock["packages"]["node_modules/a/node_modules/b"]["dependencies"] = {"c": "1"}
expect_refused(lock, "would both land on node_modules/c")

lock = copy.deepcopy(LOCK)
lock["packages"]["node_modules/p"]["resolved"] = "http://registry.npmjs.org/p/-/p-1.0.0.tgz"
expect_refused(lock, "not https")

lock = copy.deepcopy(LOCK)
del lock["packages"]["node_modules/p"]["integrity"]
expect_refused(lock, "no sha512 integrity")

lock = copy.deepcopy(LOCK)
lock["packages"]["node_modules/p"]["integrity"] = "sha1-abc"
expect_refused(lock, "no sha512 integrity")

lock = copy.deepcopy(LOCK)
del lock["packages"]["node_modules/p"]
expect_refused(lock, "p, needed by node_modules/a/node_modules/b")

print("connector-manifest.test.py: ok")
