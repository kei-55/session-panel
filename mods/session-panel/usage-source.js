// session-panel: the file reads behind the "AI" block. Two files, both on the
// machine Claude Code runs on, both read in place and never copied or sent:
//   1. ~/.claude.json: only the plan-usage cache inside it is kept (see
//      usage.js). The file's text is dropped as soon as it is parsed.
//   2. ~/.claude/session-panel/<session id>.json: written by
//      tools/statusline-bridge.mjs from the official status line JSON.
// No credentials file is read. No conversation text is read.
import { exec, readTextFile, home } from "herdr";
import { parseCachedUsage, parseBridge, safeSessionId } from "./usage.js";

const HOME_TIMEOUT = 5000;

// The home folder on `machine`, asked once and kept in `homes` (a Map the view
// owns, shared with source.js: same keys, same values). Null when it cannot
// be found; asked again on the next call then.
async function homeOn(machine, homes) {
  if (homes.has(machine)) return homes.get(machine);
  let found = null;
  try {
    const r = await exec("printenv", ["HOME"], { on: machine, timeout: HOME_TIMEOUT });
    const text = r.code === 0 ? r.stdout.trim() : "";
    if (text && !text.includes("\n")) found = text;
  } catch { /* no printenv (Windows), or the machine is out of reach */ }
  if (!found && machine === null) {
    try { found = home() || null; } catch { /* stays null */ }
  }
  if (found) homes.set(machine, found.replace(/[\\/]+$/, ""));
  return homes.get(machine) ?? null;
}

// Plan usage as Claude Code last cached it on `machine`:
// { cached } where cached is parseCachedUsage's result, or null when the file
// is absent, too large to read, or has no usable cache. Never rejects.
export async function collectUsage(machine, homes) {
  try {
    const base = await homeOn(machine, homes);
    if (!base) return { cached: null };
    return { cached: parseCachedUsage(await readTextFile(`${base}/.claude.json`, { on: machine }), Date.now()) };
  } catch {
    return { cached: null };
  }
}

// What the status line bridge last wrote for one session, or null (no bridge
// installed, no status line drawn yet, unreadable). Never rejects.
export async function readBridge(machine, homes, sessionId) {
  if (!safeSessionId(sessionId)) return null;
  try {
    const base = await homeOn(machine, homes);
    if (!base) return null;
    const bridge = parseBridge(await readTextFile(`${base}/.claude/session-panel/${sessionId}.json`, { on: machine }), Date.now());
    return bridge && bridge.sessionId === sessionId ? bridge : null;
  } catch {
    return null;
  }
}
