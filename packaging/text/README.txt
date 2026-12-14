PHILOTES - your personal CRM (portable build)
=============================================

This folder is the whole program. Nothing is installed; no Docker, no
administrator rights, no service. To remove it, delete the folder.

HOW TO START
  Windows : double-click Philotes.cmd
  macOS   : double-click Philotes.command
  Linux   : run ./philotes.sh (or double-click it, depending on your file manager)
A text window opens and then your browser shows Philotes (address
http://127.0.0.1:3777, or a nearby port if that one is busy). The first
time, the app asks you to create the owner account. Philotes answers
only on this computer; nothing is opened to the network.

WHAT IT NEEDS
  Windows 10 or 11 (64-bit), macOS 13.5 or newer, or 64-bit Linux with
  glibc 2.28 or newer (it does not run on Alpine).
  Extract it to a local folder that is NOT synced to a cloud (OneDrive,
  iCloud Drive, Dropbox) and not on a network drive: the database writes
  all the time and syncing can lock its files. On Windows, C:\Philotes
  is a safe place.

HOW TO STOP
  Close the text window, or use the "Encerrar o Philotes" (quit)
  button under Configuracoes (Settings) > Sistema.

WHERE THE DATA IS
  In the "data" folder beside the launcher. It is created on the first
  run and holds the database, attachments and the secret key. Copy that
  folder to make a backup. The "data/components" subfolder can be left
  out: it holds the optional parts, which Philotes downloads again (AI
  models take several GB).

OPTIONAL PARTS
  WhatsApp, local AI, the iCloud bridge and ffmpeg are not in this
  folder. Install each one from Configuracoes (Settings) > Componentes,
  only when you want it: Philotes downloads only what you ask for and
  keeps it inside the "data" folder. To take one out, use its remove
  button on the same screen. The WhatsApp parts include GPL-3.0 code;
  the list of licences is shown before installing.

HOW TO UPDATE
  1. Close Philotes.
  2. Unzip the new version somewhere else.
  3. Move the "data" folder of the old version into the new one.
  4. Start the new version. You can then delete the old one.

HOW TO REMOVE
  Close Philotes and delete the whole folder (including "data" unless
  you want to keep your data).

FIRST RUN: SYSTEM WARNINGS
This program is not digitally signed (signing costs money and has not
been done). The system may therefore be suspicious the first time.

  Windows
  - Opening Philotes.cmd may show "Open File - Security Warning": click
    "Run". Or SmartScreen may show "Windows protected your PC": click
    "More info", then "Run anyway".
  - After Ctrl+C, Windows still asks "Terminate batch job (Y/N)?": any
    answer will do, Philotes has already stopped.
  - With Smart App Control on, unsigned scripts downloaded from the
    internet can be blocked with no per-app override. The suggested
    workaround is to unblock the ZIP BEFORE extracting: right-click the
    ZIP, Properties, tick "Unblock", OK. (UNTESTED.)

  macOS
  - Gatekeeper quarantines a downloaded Philotes.command. Double-click
    it once (macOS refuses). Then open System Settings, Privacy &
    Security, scroll to the end and click "Open Anyway" (the button only
    appears after that first refusal). On macOS 14 or older,
    right-clicking Philotes.command and choosing "Open" also works.
  - If that does not help, in Terminal (type the command and drag the
    Philotes folder into the window to fill in the path):
        xattr -dr com.apple.quarantine /path/to/Philotes
  - If the file lost its executable permission, in Terminal:
        chmod +x /path/to/Philotes/Philotes.command

HONEST WARNING
  One person has used version 0.9.0, on an Apple Silicon Mac. On
  Windows and on Intel Macs only an automated test starts, uses and
  stops it. If something fails, the text window says why; please report.

Licences: see the "app" folder (LICENSE, THIRD_PARTY_LICENSES.md,
POSTGRESQL-LICENSE.txt) and runtime/NODE-LICENSE (official, unmodified
Node.js).
