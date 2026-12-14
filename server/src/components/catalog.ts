// The components the owner can install (v0.9). Every URL, size and SHA-256 below was read from the release or
// model API on 2026-12-14 (the v0.9 fact sheet) and the archive layouts were listed from the real archives (zips by
// their central directory, tarballs by listing them). Models are pinned to the repository revision read that day.
import type { ComponentArtifact, ComponentCatalogEntry, ComponentId } from "@philotes/shared";

const LLAMA = "https://github.com/ggml-org/llama.cpp/releases/download/b13171/llama-b13171-bin-";
const PRISM = "https://github.com/PrismML-Eng/llama.cpp/releases/download/prism-b12368-cefef7c/llama-prism-b12368-cefef7c-bin-";
const WHISPER = "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/";
// BtbN deletes a dated daily build after 14 days and keeps the last build of each month (its release list goes back
// years of month ends): always pin a month-end build here, never a daily one.
const FFMPEG = "https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-11-30-12-45/ffmpeg-n8.1.3-1018-g945159fc5b-";
const BRIDGE = "https://github.com/n0sd3/philotes-icloud-bridge/releases/download/v0.1.0/";
const hf = (repo: string, revision: string, file: string) => `https://huggingface.co/${repo}/resolve/${revision}/${file}`;

const MIT_LLAMA = { name: "MIT", url: "https://github.com/ggml-org/llama.cpp/blob/master/LICENSE" };
const MIT_PRISM = { name: "MIT", url: "https://github.com/PrismML-Eng/llama.cpp/blob/master/LICENSE" };
const APACHE = { name: "Apache-2.0", url: "https://www.apache.org/licenses/LICENSE-2.0" };

const file = (url: string, size: number, sha256: string, path: string): ComponentArtifact => ({ type: "file", url, size, sha256, path });

const GEMMA_E2B = "ggml-org/gemma-4-E2B-it-GGUF";
const GEMMA_E2B_REV = "2a8538c2e2d4687953a86c422c7c623cfd022880";
const GEMMA_E4B = "unsloth/gemma-4-E4B-it-GGUF";
const GEMMA_E4B_REV = "bfc15c382204943c3a8fff0c750b94ae2364d7a3";
const BONSAI = "prism-ml/Ternary-Bonsai-2.5-27B-GGUF";
const BONSAI_REV = "28a7093cc25bc151cc2b284c5570f12ce343fdcf";
const EMBED = "ggml-org/embeddinggemma-2-GGUF";
const EMBED_REV = "6ea3e3a309d12a4779cfda98b8c19800d2d5da71";
const WHISPER_MODELS = "ggerganov/whisper.cpp";
const WHISPER_MODELS_REV = "5359861c739e955e79d9a303bcbc70fb988958b1";

export const CATALOG: Record<ComponentId, ComponentCatalogEntry> = {
  llama: {
    kind: "runtime",
    group: "ai",
    version: "b13171",
    licence: MIT_LLAMA,
    untested: false,
    needs: [],
    artifacts: {
      "win32-x64": [{ type: "zip", url: `${LLAMA}win-cpu-x64.zip`, size: 25741203, sha256: "5d91f747a77f5418ba825ec7f6b7a51c31fdbada720a51ad6ba3c3982525fbef", path: "llama-server.exe" }],
      "darwin-arm64": [{ type: "tar.gz", url: `${LLAMA}macos-arm64.tar.gz`, size: 17281988, sha256: "2aabc6be47f7287c30c734c6af2118a765b8e1db17bde84af3a34c134561d84b", path: "llama-b13171/llama-server" }],
      "darwin-x64": [{ type: "tar.gz", url: `${LLAMA}macos-x64.tar.gz`, size: 12864698, sha256: "bae9cd399cb4d676a85c736edbc7c0ef4e186a5be615efd0b8d17bdaaff04b86", path: "llama-b13171/llama-server" }],
      "linux-x64": [{ type: "tar.gz", url: `${LLAMA}ubuntu-x64.tar.gz`, size: 23947989, sha256: "9dfd06783e12d2d03db426fa77497f380acea847b8b3ce1c24b9d6b11b401e9b", path: "llama-b13171/llama-server" }],
    },
  },
  "llama-vulkan": {
    kind: "runtime",
    group: "ai",
    version: "b13171",
    licence: MIT_LLAMA,
    untested: true,
    needs: [],
    gpuBuildOf: "llama",
    artifacts: {
      "win32-x64": [{ type: "zip", url: `${LLAMA}win-vulkan-x64.zip`, size: 39010051, sha256: "71436f810fce3195ce5f90603184cc14da31f5401c60d1624ef8c723ff74a0cd", path: "llama-server.exe" }],
      "linux-x64": [{ type: "tar.gz", url: `${LLAMA}ubuntu-vulkan-x64.tar.gz`, size: 36947787, sha256: "40233e459624654c2d05cc4e43df51c3072be4ac255e3d83e69380fe1a2708b0", path: "llama-b13171/llama-server" }],
    },
  },
  "llama-prism": {
    kind: "runtime",
    group: "ai",
    version: "prism-b12368-cefef7c",
    licence: MIT_PRISM,
    untested: true,
    needs: [],
    artifacts: {
      "win32-x64": [{ type: "zip", url: `${PRISM}win-cpu-x64.zip`, size: 21719390, sha256: "5d2ce39f4c14c3f14a4a30450e268e1e72c199631c5fbc1dc5456c1bc270a363", path: "llama-server.exe" }],
      "darwin-arm64": [{ type: "tar.gz", url: `${PRISM}macos-arm64.tar.gz`, size: 13241355, sha256: "374fed1bdc94e078476e3c4eb9d83a2747cec2c132e591d41292141a8da80a6f", path: "llama-prism-b12368-cefef7c/llama-server" }],
      "darwin-x64": [{ type: "tar.gz", url: `${PRISM}macos-x64.tar.gz`, size: 12647600, sha256: "71d60489bc97b4ccd8a6da9d705997383235a863693f7c14966824088395702b", path: "llama-prism-b12368-cefef7c/llama-server" }],
      "linux-x64": [{ type: "tar.gz", url: `${PRISM}ubuntu-x64.tar.gz`, size: 19841839, sha256: "3b6238f2f1b439ee5e717b0849d53de5fc6dff55a0b03bbe353931e57857b212", path: "llama-prism-b12368-cefef7c/llama-server" }],
    },
  },
  "llama-prism-vulkan": {
    kind: "runtime",
    group: "ai",
    version: "prism-b12368-cefef7c",
    licence: MIT_PRISM,
    untested: true,
    needs: [],
    gpuBuildOf: "llama-prism",
    artifacts: {
      "win32-x64": [{ type: "zip", url: `${PRISM}win-vulkan-x64.zip`, size: 28911424, sha256: "1630a4fd82c7835782838951425a4258283c32714d2ac381f71124433177e19a", path: "llama-server.exe" }],
      "linux-x64": [{ type: "tar.gz", url: `${PRISM}ubuntu-vulkan-x64.tar.gz`, size: 34019813, sha256: "5be4dcf4ead3296da7f404bba6f1ba838298a88a87fe45c3b536006ef4fd3b53", path: "llama-prism-b12368-cefef7c/llama-server" }],
    },
  },
  whisper: {
    kind: "runtime",
    group: "ai",
    version: "b5907",
    licence: { name: "MIT", url: "https://github.com/ggml-org/whisper.cpp/blob/master/LICENSE" },
    untested: true,
    needs: [],
    artifacts: {
      "win32-x64": [{ type: "zip", url: `${WHISPER}whisper-bin-x64.zip`, size: 9168428, sha256: "ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b", path: "Release/whisper-server.exe" }],
      "linux-x64": [{ type: "tar.gz", url: `${WHISPER}whisper-bin-ubuntu-x64.tar.gz`, size: 10413708, sha256: "a6199027fe5b4239c84171d2bca4c0ff44ec86a515494d5a39b237b212d429bd", path: "whisper-bin-ubuntu-x64/whisper-server" }],
    },
    unavailable: { "darwin-arm64": "no_macos_build", "darwin-x64": "no_macos_build" },
  },
  "gemma-4-e2b": {
    kind: "model",
    group: "ai",
    version: "q4_0",
    licence: APACHE,
    untested: false,
    needs: ["llama"],
    artifacts: {
      any: [
        file(hf(GEMMA_E2B, GEMMA_E2B_REV, "gemma-4-E2B-it-Q4_0.gguf"), 2841481184, "8e30dff3ac4c8434c49a7036fa15564bdbb6044e42bf04550bf1a096ad7e6a52", "gemma-4-E2B-it-Q4_0.gguf"),
        file(hf(GEMMA_E2B, GEMMA_E2B_REV, "mmproj-gemma-4-E2B-it-Q8_0.gguf"), 557368096, "042cc2561806cd3b5cb5efb25cab76911e3100c43cc09d854904f921924b1429", "mmproj-gemma-4-E2B-it-Q8_0.gguf"),
      ],
    },
    // Measured by the lead: 3.66 GB resident while serving (Linux, CPU).
    ai: { capabilities: ["text", "image", "audio"], runtime: "llama", model: "gemma-4-E2B-it-Q4_0.gguf", mmproj: "mmproj-gemma-4-E2B-it-Q8_0.gguf", ramBytes: 3_660_000_000 },
  },
  "gemma-4-e4b": {
    kind: "model",
    group: "ai",
    version: "q4_k_m",
    licence: APACHE,
    untested: true,
    needs: ["llama"],
    artifacts: {
      any: [
        file(hf(GEMMA_E4B, GEMMA_E4B_REV, "gemma-4-E4B-it-Q4_K_M.gguf"), 4977171584, "85a896a047553e842f25297ee5b031d64ff30147d9c4af17b1e4b394cd1fab87", "gemma-4-E4B-it-Q4_K_M.gguf"),
        file(hf(GEMMA_E4B, GEMMA_E4B_REV, "mmproj-F16.gguf"), 990372672, "ddf46c21d7078e95338cfc22306b19b276a29a5ad089023449dd54d4b6170a51", "mmproj-F16.gguf"),
      ],
    },
    ai: { capabilities: ["text", "image", "audio"], runtime: "llama", model: "gemma-4-E4B-it-Q4_K_M.gguf", mmproj: "mmproj-F16.gguf", ramBytes: null },
  },
  "bonsai-27b": {
    kind: "model",
    group: "ai",
    version: "ptq1_0",
    licence: APACHE,
    untested: true,
    needs: ["llama-prism"],
    artifacts: {
      any: [
        file(hf(BONSAI, BONSAI_REV, "Ternary-Bonsai-2.5-27B-PTQ1_0.gguf"), 5993834848, "929560ec9d37cf3cadd4b00cc87b51c570082a628dd830b4692dc0b2ed18dbbe", "Ternary-Bonsai-2.5-27B-PTQ1_0.gguf"),
        file(hf(BONSAI, BONSAI_REV, "Ternary-Bonsai-2.5-27B-mmproj-Q8_0.gguf"), 629246976, "6807ede61d570bb86ba34b756a0fa109edc33668604de867c6ea6d8f1d631903", "Ternary-Bonsai-2.5-27B-mmproj-Q8_0.gguf"),
      ],
    },
    // The model card: llama.cpp's default min-p (0.05) must be 0 for this model.
    ai: {
      capabilities: ["text", "image"],
      runtime: "llama-prism",
      model: "Ternary-Bonsai-2.5-27B-PTQ1_0.gguf",
      mmproj: "Ternary-Bonsai-2.5-27B-mmproj-Q8_0.gguf",
      args: ["--min-p", "0"],
      ramBytes: null,
    },
  },
  "whisper-large-v3-turbo": {
    kind: "model",
    group: "ai",
    version: "q5_0",
    licence: { name: "MIT", url: "https://huggingface.co/ggerganov/whisper.cpp" },
    untested: true,
    needs: ["whisper"],
    artifacts: {
      any: [file(hf(WHISPER_MODELS, WHISPER_MODELS_REV, "ggml-large-v3-turbo-q5_0.bin"), 574041195, "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2", "ggml-large-v3-turbo-q5_0.bin")],
    },
    ai: { capabilities: ["audio"], runtime: "whisper", model: "ggml-large-v3-turbo-q5_0.bin", ramBytes: null },
  },
  "embeddinggemma-2": {
    kind: "model",
    group: "ai",
    version: "q8_0",
    licence: APACHE,
    untested: false,
    needs: ["llama"],
    artifacts: {
      any: [file(hf(EMBED, EMBED_REV, "embeddinggemma-2-Q8_0.gguf"), 309855456, "2188ac1deca4b77dffefd603c2776a9d76d9d74ec01841392982ebb840b09135", "embeddinggemma-2-Q8_0.gguf")],
    },
    // Measured by the lead: 370 to 440 MB resident.
    ai: { capabilities: ["embed"], runtime: "llama", model: "embeddinggemma-2-Q8_0.gguf", ramBytes: 440_000_000 },
  },
  ffmpeg: {
    kind: "tool",
    group: "tools",
    version: "n8.1.3-1018-g945159fc5b",
    licence: { name: "LGPL-3.0-or-later", url: "https://www.gnu.org/licenses/lgpl-3.0.html" },
    untested: false,
    needs: [],
    artifacts: {
      "win32-x64": [{ type: "zip", url: `${FFMPEG}win64-lgpl-8.1.zip`, size: 171076505, sha256: "a38f0e8a61686838186ac51e7b81afe3e23a5950b5e9346b38114689da8e02bc", path: "ffmpeg-n8.1.3-1018-g945159fc5b-win64-lgpl-8.1/bin/ffmpeg.exe" }],
      "linux-x64": [{ type: "tar.xz", url: `${FFMPEG}linux64-lgpl-8.1.tar.xz`, size: 56481012, sha256: "254dbd9798cfd2248168239121a3385f06c6d41919051ebe11a5317c2ac2af5e", path: "ffmpeg-n8.1.3-1018-g945159fc5b-linux64-lgpl-8.1/bin/ffmpeg" }],
    },
    unavailable: { "darwin-arm64": "no_lgpl_macos_build", "darwin-x64": "no_lgpl_macos_build" },
  },
  "whatsapp-connector": {
    kind: "connector",
    group: "whatsapp",
    // The real version and licences come from the connector's manifest (hooks).
    version: "manifest",
    licence: { name: "GPL-3.0", url: "https://www.gnu.org/licenses/gpl-3.0.html" },
    untested: false,
    needs: [],
    artifacts: "manifest",
  },
  "icloud-bridge": {
    kind: "service",
    group: "apple",
    version: "v0.1.0",
    licence: { name: "GPL-3.0-only", url: "https://github.com/n0sd3/philotes-icloud-bridge/blob/main/LICENSE" },
    untested: false,
    needs: [],
    artifacts: {
      "win32-x64": [{ type: "file", url: `${BRIDGE}skykeep-bridge-windows-x64.exe`, size: 16148992, sha256: "3f4d7d04e4e63d3b3bae0a9782c7e26b7813a73b8216f93d19791602a3e9b4c3", path: "icloud-bridge.exe", executable: true }],
      "darwin-arm64": [{ type: "file", url: `${BRIDGE}skykeep-bridge-macos-arm64`, size: 12675248, sha256: "cde3d0a2117a6f59a8bf017897e74cee892a9ad64e75161dd584b6834282636f", path: "icloud-bridge", executable: true }],
      "darwin-x64": [{ type: "file", url: `${BRIDGE}skykeep-bridge-macos-x64`, size: 13340904, sha256: "c6e1a372e96c4555715a4e3164a2357d659e0f21d0f472dc3b6419953a390b46", path: "icloud-bridge", executable: true }],
      "linux-x64": [{ type: "file", url: `${BRIDGE}skykeep-bridge-linux-x64`, size: 14656488, sha256: "94352dfd883960f109d72d8fc07994395e4e75bc71d60579d7868b98503fb65c", path: "icloud-bridge", executable: true }],
    },
  },
};
