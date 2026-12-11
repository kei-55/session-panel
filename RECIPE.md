# session-panel

A third panel beside Files and Changes: the running Claude Code sessions, one small row each. A click goes to the session's space, tab and terminal; a session Herdr does not show (a background session) is opened in a new space. Two views, a folder tree that follows the folders-status mod and a list grouped by state, and at the bottom what is left of the Claude plan's windows and of the context of the session in view.

![session-panel](preview.png)

## What you see

- **Tab row:** a third panel button, **Sessions**, after Files and Changes. It shows the panel (about 240px wide; Files and Changes keep their own width) and hides it again.
- **Header (32px):** "SESSIONS", the number of sessions, and a two-part switch **Folders | Status**.
- **Session row (24px):** a state mark, the session's name, and at the right its space's name (a session Herdr does not show: the last part of its folder, `~` for the home folder). Normal text for a session Herdr shows, `t.dim` for one it does not. The row of the terminal in focus has `t.selected` and a 2px accent line.
- **State marks:** `*` in `t.ansi3` (yellow) for needs input, `*` in `t.ansi2` (green) for working, `✓` in `t.dim` for done / idle / stopped, `×` in `t.ansi1` (red) for failed, none when unknown.
- **Folders view:** folder rows (22px, folder icon in the folder's color) and session rows joined by 1.5px tree lines, in the order of the folders-status tree. A session sits under the folder of the space that shows it. Sessions Herdr does not show, and sessions of spaces outside every folder, come last under "No folder". Folders without sessions are left out. Without folders-status the list is flat.
- **Status view:** headings "Needs input", "Working", "Completed" (and "Other"), each with a count; rows show how long the session has run (`12m`, `3h`, `2d`) at the right. Under the row in view, and under a selected row, one dim line: the session's summary.
- **Open:** a click on a dim row of a background session selects it and shows a small solid button "Open" at its right; for 20s after a press the row says "Opening…".
- **AI (fixed at the bottom):** rows "5h", "Week", "<model> wk" (when the plan has a per-model weekly window) and "Context": a 5px bar, the percentage left, and the time until the reset (for Context, the tokens left). A row that cannot be read says "unavailable"; Context says "needs statusline setup" until the bridge is installed.

## How it behaves

- **List:** `claude agents --json` every 5s on every machine that has a space, only while the window and the panel are visible (`layout()`: the block or an ancestor hidden, or another child of its stack active, pauses it). One or two failed polls keep the last list.
- **Shown or not**, per session, in this order: (1) an interactive session whose `pid` is a Herdr terminal's `foreground.pid`; (2) a background session whose `id` is the `parkedJobId` in `~/.claude/sessions/<foreground.pid>.json` of a Herdr terminal; (3) a background session still unmatched whose `name` equals the title (leading status glyph removed) of exactly one unmatched terminal running `claude`, the same folder winning a tie.
- **Click, shown:** `space.select`, `tab.select`, `pane.focus {terminal}`; a terminal in no pane gets `terminal.peek`. **Open:** `space.new {folder: <session cwd>, argv: ["claude", "attach", <id>], machine}`. An interactive session outside Herdr has no Open, only a tooltip.
- **Panel stays open:** while Sessions is shown, the tab row neither restores nor records the per-space panel, so a click that changes space leaves the list open.
- **Summary:** the `detail` string of `~/.claude/jobs/<id>/state.json`, read only for the row in view and the selected row, cut at 160 characters.
- **Plan windows:** from `cachedUsageUtilization` in `~/.claude.json` every 60s: `utilization.five_hour`, `seven_day`, and `limits[]` entries of kind `weekly_scoped` (label from `scope.model.display_name`); values there are percent used, shown as percent left. A window whose reset time has passed shows 100%.
- **Context:** from `~/.claude/session-panel/<session id>.json`, written by `tools/statusline-bridge.mjs` from the status line JSON (`context_window.remaining_percentage`, sizes, `rate_limits`); fresher `rate_limits` there replace the cached 5h / Week numbers.
- **Staying in a folder:** while a session is shown in a space under a folder, `{ref: "folder:<id>", space}` is remembered per machine and session id (`localStorage`, `places`). A session that is no longer shown stays under that folder, dim, where its space's sessions are; it goes to "No folder" when the folder is gone, or when the person moved that same space out of every folder. Forgotten when the session leaves the list.
- **Open into the folder:** before `space.new`, if the session has a remembered folder on its machine and no live note exists, the mod sets `folders-status.pending` to `{ref, machine, before: <space ids>, until: now + 60s}`, the note folders-status itself writes for "new space in this folder"; that mod then files the new space. The tree itself is never written. For 60s after a new space appears, the row keeps its folder.
- The chosen view is kept in `localStorage` (`view`); the tab row keeps panel widths per layout (`panel-widths`).

## Built from

- `mods/session-panel` (`"place": "none"`): `model.js` (pure: parsing, shown-or-not, tree rows, state buckets, labels), `source.js` and `usage-source.js` (`exec`, `readTextFile` with `on`), `usage.js` (pure: usage and bridge parsing), `main.js` (the view).
- `mods/session-panel-tabs`, `mods/session-panel-tabs-classic`: copies of the shipped `sheet-tabs` and `tabs` mods 0.1.21 with the Sessions button, `panel-width.js`, and the changed panel memory.
- Layouts: `session-panel` = the shipped `main` with the tab block swapped, a `sessions` block (`{"mod": "session-panel"}`) added to the `panel-body` stack, and the panel's `min` 180; `session-panel-folders` = the same three changes on the folders-status layout.
- `tools/statusline-bridge.mjs`: Node, standard library only; wraps the user's own status line command after `--`.
- `herdr` calls: `spaces`, `terminals`, `panes`, `focused`, `layout`, `shared("folders-status")`, `run`, `exec`, `readTextFile`, `home`, `theme`, `window`, `checking`. No `fetch`.

## Watch out

- `parkedJobId` can name a job that no longer exists; that is why rule (3) is needed. Sessions without a name cannot use it.
- `~/.claude/sessions`, `~/.claude/jobs` and `cachedUsageUtilization` are not documented interfaces. Check every value's type; show "unavailable" rather than fail. Take only the fields named above from `~/.claude.json` and drop the rest at once (an account id sits beside them).
- `hc ls --json` has no `foreground`; the mod's `terminals()` has.
- Read the remote home once with `printenv HOME` (`on` the machine); on this computer fall back to `home()`. Windows has no `sh`.
- Start no programs under `checking()`. Never let `render` throw: draw a one-line note instead.
- The bridge must not break the status line: save in a `try`, pass stdin through unchanged, write with a temp file and rename, mode 0600, and keep only its own files tidy.
- Tested with the app on Windows and Claude Code on a Linux machine; other combinations not tried. Other agents (Codex and so on) have no usage rows.

## Done when

- `node --test test/*.test.js` passes; `herdr-app check` passes for the three mods and `herdr-app status` lists no errors with either layout shown.
- Every Claude Code session of `claude agents --json` has one row; sessions Herdr shows are in normal text under their space's folder.
- A click on a shown session focuses its terminal and the panel stays open.
- `claude --bg` starts a session that appears dim under "No folder"; Open attaches it in a new space and its row turns normal within a few seconds.
- Moving a space into another folder in folders-status moves its sessions in the panel.
- Status groups the same sessions by state; the row in view shows its summary.
- The AI rows show numbers; with the bridge installed, Context changes when the session in view changes.
