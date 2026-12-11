// session-panel: everything the panel reads, per machine.
//   Each poll:
//   1. `claude agents --json`: the running sessions.
//   2. For terminals whose process may hold a background session, the
//      `parkedJobId` field of that process's file under ~/.claude/sessions/.
//   Less often, for the "AI" box and the one-line summary:
//   3. ~/.claude.json: only what usage.js takes from `cachedUsageUtilization`.
//   4. ~/.claude/session-panel/<session id>.json: what the statusline bridge
//      wrote for the session in view.
//   5. ~/.claude/jobs/<id>/state.json: the `detail` field of one session.
// Nothing is stored or sent anywhere. No conversation text and no credentials
// file is read.
import { exec, readTextFile, home } from "herdr";
import { parseSessions, parkedJobOf, foregroundPids, pidsToRead, detailOf, safeId } from "./model.js";
import { parseCachedUsage, parseBridge } from "./usage.js";

const LIST_TIMEOUT = 15000;
const HOME_TIMEOUT = 5000;
const READS_AT_ONCE = 8;

// The home folder on `machine`, asked once and kept in `homes` (a Map the view
// owns). Null when it cannot be found; asked again on the next poll then.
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

// pid -> the job that process has open, for the pids that have one.
async function parkedJobs(machine, pids, homes) {
  const parked = {};
  if (pids.length === 0) return parked;
  const base = await homeOn(machine, homes);
  if (!base) return parked;
  for (let at = 0; at < pids.length; at += READS_AT_ONCE) {
    await Promise.all(pids.slice(at, at + READS_AT_ONCE).map(async (pid) => {
      try {
        const job = parkedJobOf(await readTextFile(`${base}/.claude/sessions/${pid}.json`, { on: machine }));
        if (job) parked[pid] = job;
      } catch { /* unreadable: that terminal shows no background session */ }
    }));
  }
  return parked;
}

// One machine's part of a snapshot: { machine, error, sessions, parked }.
// `error` is null, "missing" (the program could not be started) or "failed".
export async function collectMachine(machine, terminals, homes) {
  const part = { machine, error: null, sessions: [], parked: {} };
  let result;
  try {
    result = await exec("claude", ["agents", "--json"], { on: machine, timeout: LIST_TIMEOUT });
  } catch {
    part.error = "missing";
    return part;
  }
  const sessions = result.code === 0 ? parseSessions(result.stdout) : null;
  if (!sessions) {
    part.error = "failed";
    return part;
  }
  part.sessions = sessions;
  try {
    part.parked = await parkedJobs(machine, pidsToRead(sessions, foregroundPids(terminals, machine)), homes);
  } catch { /* the list still shows; background sessions read as not shown */ }
  return part;
}

// A snapshot: every machine asked at the same time. Never rejects.
export async function collect(machines, terminals, homes) {
  return Promise.all(machines.map((machine) =>
    collectMachine(machine, terminals, homes).catch(() => ({ machine, error: "failed", sessions: [], parked: {} }))));
}

// A file under the machine's home folder as text, or null when it cannot be read.
async function readUnderHome(machine, homes, path) {
  const base = await homeOn(machine, homes);
  if (!base) return null;
  try {
    const text = await readTextFile(`${base}/${path}`, { on: machine });
    return typeof text === "string" ? text : null;
  } catch { return null; }
}

// The plan's usage as Claude Code last cached it on `machine`:
// { cached } with what parseCachedUsage made of it, or null. Never rejects.
export async function collectUsage(machine, homes) {
  try {
    const text = await readUnderHome(machine, homes, ".claude.json");
    return { cached: text === null ? null : parseCachedUsage(text, Date.now()) ?? null };
  } catch { return { cached: null }; }
}

// What the statusline bridge wrote for one session, or null (no such file:
// the bridge is not set up, or the session has not drawn a status line yet).
export async function readBridge(machine, homes, sessionId) {
  if (!safeId(sessionId)) return null;
  try {
    const text = await readUnderHome(machine, homes, `.claude/session-panel/${sessionId}.json`);
    return text === null ? null : parseBridge(text) ?? null;
  } catch { return null; }
}

// The one-line summary of a background session; "" when there is none.
export async function readDetail(machine, homes, id) {
  if (!safeId(id)) return "";
  try {
    return detailOf(await readUnderHome(machine, homes, `.claude/jobs/${id}/state.json`));
  } catch { return ""; }
}
