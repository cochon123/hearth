# Setting Hearth up for someone

This page is for an AI agent (Claude Code, Codex, Cursor, Grok Build, OpenCode…) asked to "set up Hearth" for its user. A person can follow it too. Every step has a check, so you can tell whether it worked before going on.

Hearth is a home design studio: you see the house as a plan, in 3D and on a walkthrough, and you ask an AI for changes in plain words. It runs in a browser or as a desktop app on Windows, macOS and Linux.

## 1. Find out what the user wants

Ask, or infer from their request, which of these they want. Most people want **A**.

| Goal | Go to |
|------|-------|
| **A.** Try Hearth on this computer, in the browser | §2, §3, §4 |
| **B.** A desktop app window, run from the source | §2, §3, §5 |
| **C.** An installer to keep (`.dmg`, `.exe`, AppImage/`.deb`) | §2, §3, §6 |
| **D.** Open it from a phone or another computer | §2, §3, §7 |

Speak to the user in plain words when you report back. They want to design a house; they do not need to hear about ports, packages or build steps unless something needs their hands.

## 2. Requirements

| Need | Check | If missing |
|------|-------|------------|
| Git | `git --version` | Install it from the OS package manager, or Xcode Command Line Tools on macOS (`xcode-select --install`) |
| Node.js **22.12 or newer** | `node -v` | Install the current LTS from nodejs.org, or with the user's version manager (`fnm`, `nvm`, `volta`). Do not downgrade a Node the user relies on; add a newer one beside it |
| pnpm **10** | `pnpm -v` | `corepack enable` (ships with Node; the exact version comes from `packageManager` in `package.json`). Without corepack: `npm install -g pnpm@10` only if the user agrees to a global install |
| About 3 GB of disk | | Most of it is `node_modules` |

Building a desktop installer also needs the target OS itself: a `.dmg` is built on a Mac, an `.exe` on Windows, an AppImage on Linux (§6).

## 3. Get the code and install

```bash
git clone https://github.com/cochon123/hearth.git
cd hearth
pnpm install
```

**Check:** `pnpm install` ends without `ERR_`, and `node_modules/.bin/vite` exists.

If `pnpm install` complains about the Node version, go back to §2. If it fails on a native build step, retry once; Hearth itself has no native modules.

## 4. Run it in the browser (goal A)

```bash
pnpm dev
```

It keeps running, so start it in the background or in its own window. It starts the studio on **http://127.0.0.1:4711** and the AI and house service beside it on port 4712.

**Check:** `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4711` prints `200`. Then open that address in the user's browser.

What the user sees: on a first visit Hearth opens in **Simple** mode, where they start from scratch or from the sample Willow Street house. **Architect** mode (layers, drawing tools, engineering) is one click away in Settings.

- Port 4711 or 4712 already in use: another Hearth is probably running. Open it, or stop it, or move both ports: `HEARTH_STUDIO_PORT=4721 HEARTH_DAEMON_PORT=4722 pnpm dev`.
- The house is saved in that browser's storage. **Save a copy of the house** (in Simple; File → Export JSON in Architect) downloads it.
- `pnpm start` serves an optimized build instead; run `pnpm build` first.

### Connect an AI

Hearth does not ship its own model and has no API key field. It talks to an AI program already on the computer, signed in to the user's own account:

| Account | Program Hearth looks for on `PATH` |
|---------|------------------------------------|
| ChatGPT | `codex` (Codex CLI). The desktop app downloads it itself when it is missing; `HEARTH_CODEX_BIN` points to another copy |
| Claude | `claude` (Claude Code) |
| Grok | `grok` (Grok Build) |
| Cursor | `cursor-agent` (only offered where Grok Build is absent) |
| OpenCode | `opencode` |
| Google | `antigravity-acp` (Antigravity) |

The simplest path is ChatGPT: in the chat box, the user clicks **Connect ChatGPT** and signs in in the browser window that opens. An existing Codex sign-in (`~/.codex`) is reused. Hearth never asks for or stores passwords or API keys; the sign-in belongs to the AI program.

If the user has none of these and does not want to sign in anywhere, Hearth still works for looking at the house and walking through it, and, in Architect mode, for changing it by hand. To see the AI conversation without an account, open `http://127.0.0.1:4711/?rehearsal=luna-add-bedroom`; it replays a recorded one.

## 5. Desktop app from the source (goal B)

```bash
pnpm desktop:dev
```

It starts the studio if it is not already running, then opens Hearth in its own window. The desktop app saves each house as a project folder with a `house.hearth.json` inside, through the normal open and save dialogs.

**Check:** a window titled Hearth opens. On a computer with no screen (a server, SSH), use §4 or §7 instead.

On Linux laptops with an NVIDIA GPU, Hearth opens an X11 window so the NVIDIA GPU draws the walkthrough. To keep the native Wayland window and its touchpad pinches, start it with `HEARTH_GPU_PREFERENCE=low-power`.

## 6. Build an installer (goal C)

Run on the operating system you are building for:

```bash
pnpm desktop:pack
```

| On | You get, in `release/` |
|----|-------------------------|
| macOS | `Hearth-<version>-universal.dmg` and `.zip`, for Apple silicon and Intel |
| Windows | `Hearth-Setup-<version>.exe` |
| Linux | `Hearth-<version>-x86_64.AppImage` and `Hearth-<version>-amd64.deb` |

**Check:** the files above exist in `release/`.

Installers built this way are not signed with a publisher certificate, so the system warns the first time:

- **macOS:** "Hearth can't be opened because Apple cannot check it". Open it with right-click → Open, or after copying it to Applications: `xattr -dr com.apple.quarantine /Applications/Hearth.app`. Tell the user why before you run it.
- **Windows:** SmartScreen shows "Windows protected your PC". Choose More info → Run anyway.
- **Linux:** the AppImage needs FUSE 2. Without `libfuse.so.2`, install the `.deb`, or run `APPIMAGE_EXTRACT_AND_RUN=1 ./Hearth-*.AppImage`.

**No machine with the right OS?** Fork the repository on GitHub, open Actions → **Desktop** → Run workflow. It builds the Linux, Windows and macOS installers and attaches them to the run as downloads. Actions on public repositories cost nothing.

## 7. Open it from another device (goal D)

Hearth listens on this computer only (`127.0.0.1`). To reach it from another device:

1. Forward a name the other device can reach to `127.0.0.1:4711`. On a Tailscale network, `tailscale serve --bg 4711` does it and gives an `https://<computer>.<tailnet>.ts.net` address; any reverse proxy works too.
2. Tell Hearth to answer that name, or it refuses the request:

   ```bash
   HEARTH_ALLOWED_HOSTS=<computer>.<tailnet>.ts.net pnpm dev
   ```

   Several names are separated by commas. Settings can also go in a `.env.local` file at the root of the project; `pnpm dev` and `pnpm start` read it.

**Check:** open the address on the other device. The house shows.

The AI chat works only on the computer running Hearth for now: the page tells the browser to reach the AI service at `127.0.0.1`, which on another device is that device itself. Tell the user they can look, walk through and (in Architect) edit from the other device, and chat from the computer itself.

Keep it on a private network. Do not expose Hearth to the public internet: it has no accounts.

## 8. Drawings, PDFs and exports

The drawing set (PDF), the CAD drawing (DXF), the BIM model (IFC) and the build sheet (CSV) are made by Hearth's hosted service, not by this repository: the code that writes them is not open source. The studio sends the house there when the user exports, and the file comes back. Everything else (designing, plan, 3D, walkthrough, checks, the AI) runs on the user's computer.

To use another service that speaks the same protocol, set `HEARTH_DELIVERY_URL` (HTTPS, or plain HTTP on loopback only).

## 9. Before you hand over

- [ ] The studio answers on the address you gave the user, and you opened it for them or gave them the link.
- [ ] They know how to start it again: `pnpm dev` in the project folder, or the installed app.
- [ ] If they want the AI, one of the programs in §4 is installed and they know about **Connect ChatGPT** (or the one they use).
- [ ] Nothing was installed globally or changed in their shell profile without their agreement.

For contributors: `pnpm test`, `pnpm typecheck` and `pnpm lint` are the checks; [ARCHITECTURE.md](ARCHITECTURE.md) explains the code, and [AGENTS.md](AGENTS.md) the rules for working on it.
