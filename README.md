# session-panel

English | [日本語](README.ja.md)

> **This mod has moved into [folders-status](https://github.com/kei-55/folders-status).** The Claude Code sessions and the AI usage are now options of that sidebar mod: right-click the sidebar's header ("Spaces") and turn on **Claude Code sessions** and **AI usage**. They show in the left sidebar; there is no right panel there. This repository is archived: it stays readable, but gets no more updates.

A side-panel mod for [Herdr](https://herdr.dev): the running Claude Code sessions, one small row each, next to Files and Changes.

- **Sessions Herdr shows** (normal text): click a row to go to its space, tab and terminal. The row of the terminal you are looking at is marked.
- **Sessions Herdr does not show** (dim text, for example background sessions): click a row, then **Open**, and a new space attaches to that session (`claude attach`).
- **Folders**: with the [folders-status](https://herdr.dev/gallery/) mod, rows sit under the same folders, in the same order. Without it, the list is flat.
- **Two views**, switched at the top: **Folders** (the tree above, with a small state mark per row) and **Status** (Needs input / Working / Completed, with how long each has run and a one-line summary under the row you are looking at).
- **AI** at the bottom: what is left of your Claude plan's 5-hour and weekly windows (and a model's own weekly window, when there is one), and how much context the session you are looking at has left.
- The list is meant to stay narrow (about 250 px).

![session-panel](preview.png)

(All names and numbers in the picture are made up.)

## What is in here

| Path | What it is |
| --- | --- |
| `mods/session-panel` | The list itself. |
| `mods/session-panel-tabs` | Herdr's tab row (`sheet-tabs`) plus a **Sessions** button. |
| `mods/session-panel-tabs-classic` | Herdr's classic tab row (`tabs`) plus the same button. |
| `layouts/session-panel.json` | Herdr's main layout with the Sessions panel. |
| `layouts/session-panel-folders.json` | The folders-status layout with the Sessions panel (needs the folders-status mod). |
| `tools/statusline-bridge.mjs` | Optional: lets the panel show a session's remaining context. See below. |

Herdr's panel buttons are part of its tab row, so a third button needs a copy of that mod. The copies are from Herdr 0.1.21; see `NOTICE`.

## Install

1. Copy the folders in `mods/` into `~/.config/herdr-app/mods/` (Windows: `%USERPROFILE%\.config\herdr-app\mods`).
2. Copy the files in `layouts/` into `~/.config/herdr-app/layouts/`.
3. Switch layouts (Ctrl+Shift+L) to `session-panel`, or to `session-panel-folders` if you use folders-status.
4. Press **Sessions** at the right of the tab row.

To go back, switch to your previous layout. Nothing of yours is overwritten. A Japanese guide is in `docs/INSTALL.ja.md`.

## Remaining context (optional)

Claude Code gives its status line command a JSON document with the context numbers. `tools/statusline-bridge.mjs` copies those numbers to `~/.claude/session-panel/<session id>.json` and then runs your own status line command, so your status line stays as it is. Copy the script next to your settings and wrap your command in `~/.claude/settings.json`:

```json
"statusLine": { "type": "command", "command": "node ~/.claude/statusline-bridge.mjs -- <your current command>" }
```

Without it, the Context row says that the status line setup is needed; everything else works. A Japanese guide is in `docs/STATUSLINE.ja.md`. A changed `CLAUDE_CONFIG_DIR` is not supported.

## Requirements

- Herdr 0.1.21 or later (earlier versions are untested).
- Claude Code with the `claude agents --json` and `claude attach` commands, on the machine your spaces run on.

## What it reads, and what it does not

- Runs `claude agents --json` about every 5 seconds, only while the panel is visible, on each machine your spaces are on.
- Reads one field, `parkedJobId`, from `~/.claude/sessions/<pid>.json` for the terminals Herdr shows, to tell which session a terminal has open. This file is not a documented interface and may change.
- Reads terminal titles from Herdr, to match a terminal to a session by name when the field above does not settle it. Sessions without a name cannot be matched this way.
- For the Status view's summary: the `detail` field of `~/.claude/jobs/<id>/state.json`, only for the row you are looking at or have selected. Not a documented interface.
- For the plan's windows: the `cachedUsageUtilization` part of `~/.claude.json`, Claude Code's own cached copy. Only the 5-hour, weekly and per-model weekly numbers and their reset times are taken; the account id next to them is not used or kept. Not a documented interface: if it changes, those rows say "unavailable". The numbers are as old as Claude Code's last fetch; when that is more than 15 minutes ago, the row goes dim and says how old it is. Opening `/usage` in Claude Code refreshes it.
- For the context row: the file the status line bridge wrote (above).
- It reads no credentials and no conversation text, makes no network requests, has no telemetry, and writes no files (the optional bridge script writes its own small files). The list remembers the chosen view and, for each running session, the folder it was last shown under (so a session you leave stays in its folder); when you press Open, it asks folders-status, through that mod's own `folders-status.pending` note, to put the new space into that folder. The tab row remembers panel widths and each space's panel in Herdr's own storage.

## Limits

- A session running in a terminal outside Herdr is listed, but cannot be opened from here.
- Matching by name can miss: a shown session may then appear under "No folder" as not shown.
- Other agents Herdr knows (Codex and so on) have no rows under AI: there is no source for their limits.
- Sessions on several machines are listed together, without a machine heading.
- Tested with the app on Windows and Claude Code on a Linux machine; other combinations have not been tried.

## Tests

```
npm test
```

No dependencies; Node's own test runner.

## License

New code is MIT (`LICENSE`). The tab rows and layouts are changed copies of files from [Herdr](https://github.com/herdrdev/herdr-app), Apache-2.0 (`LICENSE-APACHE`). Details are in `NOTICE`.
