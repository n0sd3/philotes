# Pix: payment codes in a conversation

Status: not started — help wanted

## Goal

The owner generates a Pix "copia e cola" code (BR Code) and its QR image, with an amount and a description, and sends it in a conversation with one action. Optionally, the app notices that a payment arrived and tells the owner.

## Where the code stands today

- Pix is not built. `docs/ARCHITECTURE.md`, section "Not built yet", lists it. A search over `server/`, `shared/` and `web/` finds no BR Code, CRC or Pix code.
- Sending a text or a file in a conversation already works through `server/src/modules/conversations/service.ts:89` (`sendMessage`) and `POST /conversations/:id/messages` and `.../messages/media` (`server/src/modules/conversations/routes.ts`). A Pix code can be sent as the text of a message; a QR image can be sent as a media message (`OutgoingMedia`, `server/src/channels/types.ts`).
- Installation-wide values live in the key/value table `settings` (`server/src/db/schema.ts:302`); the iCloud bridge link is the existing example (`server/src/bridge/runtime.ts:14`, `LINK_KEY`). Profile and preferences live on the account row (`server/src/modules/settings/service.ts`).
- The web already draws QR codes with `qrcode.react` 4.2.0 (`web/package.json:27`, licence ISC per its `package.json`), used by `web/src/features/connections/PairingDialog.tsx` and `LoginSteps.tsx`. No new dependency is needed to show a Pix QR. The server draws none.
- Receiving a payment: Philotes has no bank integration. How a payment could be noticed is an open question (see decisions).
- The WhatsApp connector's dependencies are not in the portable folder (`packaging/NOTES.md`); the owner installs them from Configurações → Componentes (v0.9, `whatsapp-connector`). Sending the code as a message needs a channel that exists in that install, so the dialog must still work when no channel is connected. Copying the code to the clipboard works everywhere.

## Proposed approach

Money code is test-first (project rule). Do the steps in this order.

1. **Official test vectors first.** The format is the Banco Central do Brasil's Pix "Manual de Padrões para Iniciação do Pix" (BR Code, an EMV QRCPS Merchant-Presented Mode payload, TLV fields, CRC16-CCITT-FALSE in field 63). Copy the official worked examples and the CRC test cases from the Banco Central document into a test file as data (the documents are the source; this plan deliberately contains no payload or checksum value of its own). Write failing tests before any code. Property tests may be added for field-length and ordering rules, but they only complement official vectors.
2. **Pure module** `server/src/modules/pix/brcode.ts` (or in `shared/` if the web needs it too): `buildBrCode({ key, name, city, amount?, txid?, description? })` and `parseBrCode(text)`, with `crc16(text)`. No I/O. Enforce the format's length limits (name, city, description, key) and refuse input that does not fit instead of truncating. Normalise name and city to the allowed character set as the manual says (open question: the exact rules; read the manual).
3. **Settings.** Store the owner's Pix key, receiver name and city as a `settings` row (key `pix`, validated with a zod schema in `shared/src/pix.ts`). Routes `GET/PUT /pix/settings`; write needs `X-Philotes-Request`. Key types the manual allows (CPF/CNPJ, phone, e-mail, random key) are validated by type.
4. **Generate.** `POST /pix/code` with amount and optional description returns `{ payload }`. The QR image is drawn in the web (client side) from `payload`, so the server stays free of image code.
5. **Send in a conversation.** In the conversation composer (`web/src/features/conversations/`), an action "Pix" opens a small dialog (amount, description), shows the QR, and offers "copy" and "send in the conversation" (sends the payload text through the existing send route with a normal `clientId`). It never sends without the owner pressing the button.
6. **Strings** in `web/src/i18n/locales/{pt-BR,en}/pix.json`. Appearance: propose with screenshots and wait for approval.
7. **Optional later: noticing a payment.** Not in the first delivery. See the decisions.

## Decisions the owner must make

- How should a received payment be noticed? Options to evaluate, none verified here: reading the bank's notification e-mail through the existing mail module (`server/src/mail/`); a bank or payment-provider API; manual "mark as paid". Each has privacy and reliability costs.
- Which Pix key types to support first.
- Whether the amount and the person are recorded (a small `pix_requests` table linking a person, an amount and a status) or the code is only generated.
- Wording and look (appearance is the owner's decision).

## Out of scope

- Dynamic Pix (with a PSP-hosted payload URL), refunds, scheduled Pix, bank connections.
- Charging fees or any accounting.
- Multiple receiving accounts.

## How to verify

- Unit tests with the official Banco Central vectors for the full payload and the CRC; round trip `parse(build(x)) == x`; every length limit; a refused over-long field.
- Same specs on `tools/check.sh test-server` and `tools/check.sh test-server-embedded` (the settings row is stored in both).
- `tools/check.sh test-web` for the dialog; `tools/check.sh typecheck`; `tools/check.sh lint`.
- Manual: generate a code and pay it with a real banking app to a test key before calling it done; scan the QR from a screen at 360 px and at 1200 px width. No bank app in a test run can be automated; this is a human check.

## Risks

- A wrong checksum or a truncated field makes a code that banks refuse, or worse, a code that pays the wrong account. Keep the pure module small and fully covered by official vectors.
- The owner's Pix key is personal data; never log it (ARCHITECTURE "Hard rules" 4).
- The format's character rules are subtle; do not rely on memory, read the manual.

## Size

Small for generating and sending (steps 1-6); medium if payment detection is added.
