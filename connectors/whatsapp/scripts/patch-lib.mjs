#!/usr/bin/env node
// String patches over the compiled WhatsApp library (the package ships compiled JavaScript only, no sources).
// Runs as the connector's postinstall. Idempotent: a patch whose target text is gone but whose replacement is
// present counts as already applied. A patch that matches neither fails the install: losing one silently costs
// truncated media uploads or a socket that stops receiving. Each patch's purpose is listed in README.md.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

/** @type {Array<{ id: string; file: string; from: string; to: string; all?: boolean }>} */
export const PATCHES = [
  {
    // encryptedStream resolved before the encrypted temp file was flushed; the upload then read a truncated file.
    id: "encrypted-stream-waits-for-flush",
    file: "Utils/messages-media.js",
    from: `        encFileWriteStream.write(mac);
        encFileWriteStream.end();
        (_a = originalFileStream === null || originalFileStream === void 0 ? void 0 : originalFileStream.end) === null || _a === void 0 ? void 0 : _a.call(originalFileStream);`,
    to: `        encFileWriteStream.write(mac);
        encFileWriteStream.end();
        await encFileFinished;
        if (originalFileStream) {
            originalFileStream.end();
            await originalFileFinished;
        }`,
  },
  {
    // An error opening the temp file arrived before any listener existed; finished() listens from creation.
    id: "encrypted-stream-errors-from-open",
    file: "Utils/messages-media.js",
    from: `    const encFileWriteStream = (0, fs_1.createWriteStream)(encFilePath);
    let originalFileStream;
    let originalFilePath;
    if (saveOriginalFileIfRequired) {
        originalFilePath = (0, path_1.join)(getTmpFilesDirectory(), mediaType + (0, generics_1.generateMessageIDV2)() + '-original');
        originalFileStream = (0, fs_1.createWriteStream)(originalFilePath);
    }`,
    to: `    const encFileWriteStream = (0, fs_1.createWriteStream)(encFilePath);
    const encFileFinished = require('stream/promises').finished(encFileWriteStream);
    encFileFinished.catch(() => { });
    let originalFileStream;
    let originalFilePath;
    let originalFileFinished;
    if (saveOriginalFileIfRequired) {
        originalFilePath = (0, path_1.join)(getTmpFilesDirectory(), mediaType + (0, generics_1.generateMessageIDV2)() + '-original');
        originalFileStream = (0, fs_1.createWriteStream)(originalFilePath);
        originalFileFinished = require('stream/promises').finished(originalFileStream);
        originalFileFinished.catch(() => { });
    }`,
  },
  {
    // An account paired before alternate ids existed has no creds.me.lid; decoding undefined broke every send.
    id: "device-jids-without-lid",
    file: "Utils/signal.js",
    from: `    const { user: myUser, device: myDevice } = (0, WABinary_1.jidDecode)(myJid);
    const { user: mylidUser, device: melidDevice } = (0, WABinary_1.jidDecode)(mylid);`,
    to: `    const { user: myUser, device: myDevice } = (0, WABinary_1.jidDecode)(myJid) || {};
    const { user: mylidUser, device: melidDevice } = (0, WABinary_1.jidDecode)(mylid) || {};`,
  },
  {
    // Without url and directPath the download URL became ".../netundefined" and failed as a DNS error.
    id: "download-without-direct-path",
    file: "Utils/messages-media.js",
    from: `    const downloadUrl = isValidMediaUrl ? url : (0, exports.getUrlFromDirectPath)(directPath);`,
    to: `    const downloadUrl = isValidMediaUrl ? url : (directPath ? (0, exports.getUrlFromDirectPath)(directPath) : undefined);`,
  },
  {
    // pipe() forwards neither errors nor close: a dropped download hung forever instead of failing.
    id: "download-pipeline-forwards-errors",
    file: "Utils/messages-media.js",
    from: `    return fetched.pipe(output, { end: true });`,
    to: `    return require('stream').pipeline(fetched, output, () => { });`,
  },
  {
    // With maxContentLength Infinity, axios wraps the response in a generator that cannot be destroyed while a
    // read is pending; -1 means "no limit" and returns the raw stream, so an idle download can be aborted.
    id: "download-raw-axios-stream",
    file: "Utils/messages-media.js",
    from: `        maxBodyLength: Infinity,
        maxContentLength: Infinity
    });
    let remainingBytes = Buffer.from([]);`,
    to: `        maxBodyLength: Infinity,
        maxContentLength: -1
    });
    let remainingBytes = Buffer.from([]);`,
  },
  {
    // jimp 1.x exports a class, not an object: the library never detected it and image thumbnails failed.
    id: "jimp-1x-detected",
    all: true,
    file: "Utils/messages-media.js",
    from: `('jimp' in lib && typeof ((_b = lib.jimp) === null || _b === void 0 ? void 0 : _b.Jimp) === 'object')`,
    to: `('jimp' in lib && !!((_b = lib.jimp) === null || _b === void 0 ? void 0 : _b.Jimp))`,
  },
  {
    // Companion of the patch above: reach the jimp namespace with or without a default export.
    id: "jimp-1x-namespace",
    all: true,
    file: "Utils/messages-media.js",
    from: `lib.jimp.default.Jimp.read(`,
    to: `(lib.jimp.default || lib.jimp).Jimp.read(`,
  },
  {
    // A key-store commit that failed every retry was dropped silently (keys lost, "Bad MAC" later); re-throw it.
    id: "transaction-rethrows-failed-commit",
    file: "Utils/auth-utils.js",
    from: `                                logger.warn(\`failed to commit \${Object.keys(mutations).length} mutations, tries left=\${tries}\`);
                                await (0, generics_1.delay)(delayBetweenTriesMs);`,
    to: `                                logger.warn(\`failed to commit \${Object.keys(mutations).length} mutations, tries left=\${tries}\`);
                                if (!tries) {
                                    throw error;
                                }
                                await (0, generics_1.delay)(delayBetweenTriesMs);`,
  },
  {
    // The server now sends <status> as a top-level node; without an ack it ends the stream about 50 minutes later
    // and holds back new messages (the socket still sends but receives nothing). Offline-queue handler.
    id: "ack-status-offline",
    file: "Socket/messages-recv.js",
    from: "    const makeOfflineNodeProcessor = () => {\n        const nodeProcessorMap = new Map([\n            ['message', handleMessage],\n            ['call', handleCall],\n            ['receipt', handleReceipt],\n            ['notification', handleNotification]\n        ]);",
    to: "    // Acknowledge top-level <status> nodes (see the connector's README, patch \"ack-status-offline\").\n    const handleStatus = async (node) => {\n        try {\n            await sendMessageAck(node);\n        }\n        catch (error) {\n            onUnexpectedError(error, 'acking status stanza');\n        }\n    };\n    const makeOfflineNodeProcessor = () => {\n        const nodeProcessorMap = new Map([\n            ['message', handleMessage],\n            ['call', handleCall],\n            ['receipt', handleReceipt],\n            ['notification', handleNotification],\n            ['status', handleStatus]\n        ]);",
  },
  {
    // Companion of the patch above: the same ack for <status> nodes that arrive live.
    id: "ack-status-live",
    file: "Socket/messages-recv.js",
    from: "    ws.on('CB:notification', async (node) => {\n        processNode('notification', node, 'handling notification', handleNotification);\n    });\n    ws.on('CB:ack,class:message', (node) => {",
    to: "    ws.on('CB:notification', async (node) => {\n        processNode('notification', node, 'handling notification', handleNotification);\n    });\n    ws.on('CB:status', node => {\n        processNode('status', node, 'acking status stanza', handleStatus);\n    });\n    ws.on('CB:ack,class:message', (node) => {",
  },
  {
    // A sticker with sound arrives in a field (134) the bundled protobuf does not know, so the message decoded
    // empty and vanished. Find field 134 in the decrypted bytes and decode the message inside it.
    id: "empty-message-keeps-bytes",
    file: "Utils/decode-wa-message.js",
    from: `                        if (msg.senderKeyDistributionMessage) {
`,
    to: `                        if (!Object.keys(msg.toJSON()).length) {
                            const rawEmpty = e2eType !== 'plaintext' ? (0, generics_1.unpadRandomMax16)(msgBuffer) : msgBuffer;
                            const rv = (b, i) => { let r = 0, sh = 0; for (;;) { const c = b[i++]; r += (c & 0x7f) * 2 ** sh; sh += 7; if (c < 0x80) return [r, i]; } };
                            const dig = (buf, depth) => {
                                let i = 0;
                                while (i < buf.length) {
                                    let k; [k, i] = rv(buf, i);
                                    const f = Math.floor(k / 8), w = k & 7;
                                    if (w === 0) { [, i] = rv(buf, i); }
                                    else if (w === 1) { i += 8; }
                                    else if (w === 5) { i += 4; }
                                    else if (w === 2) {
                                        let l; [l, i] = rv(buf, i);
                                        const sub = buf.subarray(i, i + l); i += l;
                                        if (f === 134) {
                                            let j = 0;
                                            while (j < sub.length) {
                                                let kk; [kk, j] = rv(sub, j);
                                                if ((kk & 7) === 2) { let ll; [ll, j] = rv(sub, j); if (kk >> 3 === 1) return sub.subarray(j, j + ll); j += ll; }
                                                else if ((kk & 7) === 0) { [, j] = rv(sub, j); }
                                                else break;
                                            }
                                        }
                                        else if (depth < 3) { try { const r = dig(sub, depth + 1); if (r) return r; } catch (e) { } }
                                    }
                                    else break;
                                }
                                return null;
                            };
                            const getField = (b, want) => {
                                let i = 0;
                                while (i < b.length) {
                                    let k; [k, i] = rv(b, i);
                                    const f = Math.floor(k / 8), w = k & 7;
                                    if (w === 0) { [, i] = rv(b, i); }
                                    else if (w === 1) { i += 8; }
                                    else if (w === 5) { i += 4; }
                                    else if (w === 2) { let l; [l, i] = rv(b, i); if (f === want) return b.subarray(i, i + l); i += l; }
                                    else break;
                                }
                                return null;
                            };
                            let unwrapped = null;
                            try {
                                const innerBuf = dig(rawEmpty, 0);
                                const innerMsg = innerBuf && WAProto_1.proto.Message.decode(innerBuf);
                                if (innerMsg && Object.keys(innerMsg.toJSON()).length) {
                                    unwrapped = innerMsg;
                                    const stk = getField(innerBuf, 26);
                                    const aud = stk && getField(stk, 26);
                                    if (aud) { try { unwrapped.audioMessage = WAProto_1.proto.Message.AudioMessage.decode(aud); } catch (e) { } }
                                }
                            } catch (e) { }
                            if (unwrapped) { msg = unwrapped; }
                            else { logger.warn({ id: fullMessage.key && fullMessage.key.id, rawLength: rawEmpty.length }, 'empty message after decode (unknown format)'); }
                        }
                        if (msg.senderKeyDistributionMessage /* empty-message guard */) {
`,
  },
  {
    // Every credentials update without `me` (pre-keys, account sync) differed from the stored name and sent a
    // <presence> with no attributes; a presence without a type reads as "available", which mutes the owner's phone.
    // Announce only a real name, and always as unavailable (the stanza sendPresenceUpdate('unavailable') sends).
    id: "presence-name-only-unavailable",
    file: "Socket/socket.js",
    from: `        if (((_b = creds.me) === null || _b === void 0 ? void 0 : _b.name) !== name) {
            logger.debug({ name }, 'updated pushName');
            sendNode({
                tag: 'presence',
                attrs: { name: name }
            })`,
    to: `        if (typeof name === 'string' && name && ((_b = creds.me) === null || _b === void 0 ? void 0 : _b.name) !== name) {
            logger.debug({ name }, 'updated pushName');
            sendNode({
                tag: 'presence',
                attrs: { name: name.replace(/@/g, ''), type: 'unavailable' }
            })`,
  },
  {
    // relayMessage fetches the recipients' device keys before sending; an error there means nothing left. The
    // mark lets the connector report "certainly not sent" instead of "maybe sent".
    id: "pre-stanza-failure-mark",
    file: "Socket/messages-send.js",
    from: `    const assertSessions = async (jids, force, lids) => {
        var _a, _b;
        let didFetchNewSession = false;`,
    to: `    const assertSessions = async (jids, force, lids) => {
        try {
            return await assertSessionsLib(jids, force, lids);
        }
        catch (err) {
            err.phPreStanza = true;
            throw err;
        }
    };
    const assertSessionsLib = async (jids, force, lids) => {
        var _a, _b;
        let didFetchNewSession = false;`,
  },
];

/**
 * Applies every patch to the library's compiled `lib` directory.
 * @param {string} libDir
 * @returns {{ applied: number; already: number; missed: string[] }}
 */
export function applyPatches(libDir) {
  let applied = 0;
  let already = 0;
  const missed = [];
  for (const patch of PATCHES) {
    const file = join(libDir, patch.file);
    if (!existsSync(file)) {
      missed.push(`${patch.id}: ${patch.file} not found`);
      continue;
    }
    const source = readFileSync(file, "utf8");
    if (!source.includes(patch.from)) {
      if (source.includes(patch.to)) already++;
      else missed.push(`${patch.id}: original text not found`);
      continue;
    }
    // `all` for text that repeats: a half-applied patch is worse than none.
    writeFileSync(file, patch.all ? source.split(patch.from).join(patch.to) : source.replace(patch.from, () => patch.to));
    applied++;
  }
  return { applied, already, missed };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const libDir = dirname(createRequire(import.meta.url).resolve("libzapitu-rf"));
  const { applied, already, missed } = applyPatches(libDir);
  console.log(`[connector-whatsapp] library patches: ${applied} applied, ${already} already present, ${missed.length} not matching`);
  if (missed.length) {
    console.error(`[connector-whatsapp] patches that no longer match:\n  - ${missed.join("\n  - ")}`);
    process.exitCode = 1;
  }
}
