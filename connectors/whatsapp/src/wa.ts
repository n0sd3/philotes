// The library is CommonJS. Node's ESM loader and the test runner disagree on what its default import is (the
// whole module or its makeWASocket), so it is loaded through require, which means the same in both.
import { createRequire } from "node:module";
import type * as Library from "libzapitu-rf";

const wa = createRequire(import.meta.url)("libzapitu-rf") as typeof Library;

export default wa;
