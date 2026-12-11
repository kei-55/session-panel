// session-panel: the list behind the panel. Pure logic with no Herdr or GPUI
// imports, so `node --test` covers it. Every input is checked before use:
// the session list comes from another program, and the folder tree is another
// mod's stored value.
//
// Words used here:
//   machine   null for this computer, else the name Herdr gives the machine.
//   snapshot  what one poll collected, one entry per machine (see source.js).
//   entry     one session, with where Herdr shows it (if it does).
//   row       one line of the panel: a heading, a session or a note.
//   state     what a session is doing: "needs" (waits for the user),
//             "working", "done", "failed" or "none" (not known).
//
//   place     the folder a session was last shown under, and in which space.
//
// guidesOf (which tree lines go in front of each row) is taken from tree.js
// of the folders-status mod (MIT License, see LICENSE and NOTICE). machineAt
// and the value pendingFor makes follow the same mod's tree.js and folders.js.

export const FOLDERS_KEY = "folders-status";
export const PENDING_KEY = "folders-status.pending"; // folders-status: the folder the next new space goes in
export const PLACES_MAX = 500; // remembered places; the oldest go first
export const SETTLE_MS = 60000; // how long a newly opened space may take to reach its folder
export const NO_FOLDER = "No folder";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value) => typeof value === "string" && value.length > 0;
const isPid = (value) => Number.isInteger(value) && value > 0;
const list = (value) => (Array.isArray(value) ? value : []);

// A terminal, pane, tab or space on another machine is "<machine>/<id>".
export function machineOf(address) {
  if (typeof address !== "string") return null;
  const at = address.indexOf("/");
  return at > 0 ? address.slice(0, at) : null;
}

// The last part of a folder path, with either kind of slash.
export function baseName(path) {
  if (typeof path !== "string") return "";
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : path;
}

// An id that is safe to hand to `claude attach` as one argument, and to put
// in a file path.
const ATTACH_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export const safeId = (value) => typeof value === "string" && ATTACH_ID.test(value) && !value.includes("..");

const STATES = new Set(["needs", "working", "done", "failed", "none"]);

// ---- what the poll read ----

// The output of `claude agents --json` as a clean list, or null when it is not
// a JSON array. Items that are not sessions are left out.
export function parseSessions(text) {
  let value;
  try { value = JSON.parse(text); } catch { return null; }
  if (!Array.isArray(value)) return null;
  const out = [];
  for (const item of value) {
    if (!isObject(item)) continue;
    const kind = item.kind === "background" ? "background" : item.kind === "interactive" ? "interactive" : null;
    if (!kind) continue;
    const id = isText(item.id) ? item.id : null;
    const sessionId = isText(item.sessionId) ? item.sessionId : null;
    const pid = isPid(item.pid) ? item.pid : null;
    if (!id && !sessionId && !pid) continue;
    out.push({
      kind, id, sessionId, pid,
      name: isText(item.name) ? item.name : "",
      cwd: isText(item.cwd) ? item.cwd : "",
      state: stateOf(item),
      startedAt: Number.isFinite(item.startedAt) && item.startedAt > 0 ? item.startedAt : null,
    });
  }
  return out;
}

// What a session is doing, from the two fields `claude agents --json` gives:
// `state` (background sessions: working, blocked, done, failed, stopped) and
// `status` (the process: busy, idle, waiting). `state` says more, so it goes
// first. A value this does not know reads as "none".
const BY_STATE = {
  blocked: "needs", needs_input: "needs", waiting: "needs",
  working: "working", running: "working",
  done: "done", completed: "done", stopped: "done",
  failed: "failed", error: "failed",
};
const BY_STATUS = { waiting: "needs", blocked: "needs", busy: "working", working: "working", idle: "done" };
const own = (table, key) => (typeof key === "string" && Object.hasOwn(table, key) ? table[key] : null);
export function stateOf(session) {
  if (!isObject(session)) return "none";
  return own(BY_STATE, session.state) ?? own(BY_STATUS, session.status) ?? "none";
}

// The one-line summary of a background session, from its job's state file.
// Only the `detail` field is read; it is cut to 160 characters.
export const DETAIL_MAX = 160;
export function detailOf(text) {
  if (typeof text !== "string") return "";
  try {
    const value = JSON.parse(text);
    if (!isObject(value) || typeof value.detail !== "string") return "";
    const line = value.detail.replace(/\s+/g, " ").trim();
    return [...line].slice(0, DETAIL_MAX).join("");
  } catch { return ""; }
}

// How long ago `startedAt` (ms) was: "now", "12m", "3h", "2d". "" when unknown.
export function ageText(startedAt, now) {
  if (!Number.isFinite(startedAt) || !Number.isFinite(now) || startedAt <= 0) return "";
  const minutes = Math.floor(Math.max(0, now - startedAt) / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / (60 * 24))}d`;
}

// A token count in a few characters: "850", "68k", "1.2M". "" when unknown.
export function tokensText(count) {
  if (!Number.isFinite(count) || count < 0) return "";
  if (count < 1000) return String(Math.round(count));
  if (count < 999500) return `${Math.round(count / 1000)}k`;
  return `${(count / 1000000).toFixed(1)}M`;
}

// A "percent left" as a whole number from 0 to 100, or null when it is not one.
export function percentOf(value) {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : null;
}

// How a bar of that much left is colored: "ok", "mid" (under half) or "low".
export function levelOf(left) {
  return left >= 50 ? "ok" : left >= 20 ? "mid" : "low";
}

// The job a terminal's Claude Code process has open, from its session file.
// Only this one field is read from the file.
export function parkedJobOf(text) {
  if (typeof text !== "string") return null;
  try {
    const value = JSON.parse(text);
    return isObject(value) && isText(value.parkedJobId) ? value.parkedJobId : null;
  } catch { return null; }
}

// The machines to ask: every machine that has a space, this computer first.
// With no space at all, this computer.
export function machinesToAsk(spaces) {
  const names = new Set();
  for (const space of list(spaces)) {
    if (!isObject(space)) continue;
    names.add(isText(space.machine) ? space.machine : null);
  }
  if (names.size === 0) names.add(null);
  return [...names].sort((a, b) => (a === null ? -1 : b === null ? 1 : a < b ? -1 : a > b ? 1 : 0));
}

// The foreground process ids of one machine's terminals.
export function foregroundPids(terminals, machine) {
  const pids = new Set();
  for (const terminal of list(terminals)) {
    if (!isObject(terminal) || machineOf(terminal.address) !== machine) continue;
    if (isPid(terminal.foreground?.pid)) pids.add(terminal.foreground.pid);
  }
  return [...pids];
}

// Which of those processes may hold a background session: none when the list
// has no background session, and never one that is a listed session itself.
export function pidsToRead(sessions, pids) {
  const all = list(sessions);
  if (!all.some((s) => s.kind === "background")) return [];
  const own = new Set(all.filter((s) => s.kind === "interactive" && s.pid).map((s) => s.pid));
  return list(pids).filter((pid) => isPid(pid) && !own.has(pid));
}

// Whether every copy of the mod `mod` in the layout tree is out of sight: its
// block or a node above it is hidden, or a stack above it shows another child.
// False when the tree cannot be read or holds no such block, so that polling
// goes on as before.
export function panelHidden(layout, mod) {
  let found = 0, visible = 0;
  const seen = new Set();
  const walk = (node, hidden) => {
    if (!isObject(node) || seen.has(node)) return;
    seen.add(node);
    const out = hidden || node.hidden === true;
    if (node.content?.mod === mod) {
      found++;
      if (!out) visible++;
    }
    const stack = node.type === "stack" && isText(node.active);
    for (const child of list(node.children)) walk(child, out || (stack && isObject(child) && child.id !== node.active));
  };
  try { walk(layout, false); } catch { return false; }
  return found > 0 && visible === 0;
}

// ---- sessions and where Herdr shows them ----

// tab id -> { space, spaceName, order } and terminal address -> its pane's
// place. `order` follows the sidebar: spaces, then tabs, then panes.
function places(spaces, panes) {
  const tabs = new Map();
  let at = 0;
  for (const space of list(spaces)) {
    if (!isObject(space) || !isText(space.id)) continue;
    for (const tab of list(space.tabs)) {
      if (!isObject(tab) || !isText(tab.id) || tabs.has(tab.id)) continue;
      tabs.set(tab.id, { space: space.id, spaceName: isText(space.name) ? space.name : "", order: at++ });
    }
  }
  const byTerminal = new Map();
  let paneAt = 0;
  for (const pane of list(panes)) {
    paneAt++;
    if (!isObject(pane) || !isText(pane.terminal) || byTerminal.has(pane.terminal)) continue;
    const tab = tabs.get(pane.tab);
    if (!tab) continue;
    byTerminal.set(pane.terminal, { ...tab, tab: pane.tab, order: tab.order * 100000 + paneAt });
  }
  return byTerminal;
}

// A terminal title without what an agent puts in front of it (a status glyph
// or spinner, a "[ ! ] " mark). Same idea as `clean` in Herdr's bundled tabs
// and agents mods (herdr-app, Apache-2.0).
export function cleanTitle(title) {
  if (typeof title !== "string") return "";
  return title.replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();
}

// Whether the terminal's front program is Claude Code, by any of the ways
// Herdr or herdr-core may say so.
function runsClaude(terminal, pane) {
  const fg = isObject(terminal.foreground) ? terminal.foreground : {};
  const argv0 = Array.isArray(fg.argv) && typeof fg.argv[0] === "string" ? fg.argv[0] : "";
  if (baseName(argv0) === "claude" || baseName(fg.name) === "claude") return true;
  const apps = [terminal.status?.app, terminal.report?.app, terminal.app, pane?.app];
  if (apps.includes("claude-code")) return true;
  return terminal.program?.key === "claude" || pane?.program?.key === "claude";
}

// Every session of the snapshot, each once, with where it is shown.
//   shown     a Herdr terminal has it. Three rules, in this order:
//             1. an interactive session whose process is a terminal's
//                foreground process;
//             2. a background session that a terminal's process has open
//                (the job named in that process's session file);
//             3. a background session still unplaced, when exactly one
//                terminal of its machine that no session has yet runs Claude
//                Code under a title equal to the session's name. Among several,
//                the one in the session's folder; else none. (The file of rule
//                2 can name a job that is long gone.)
//             A terminal stands for one session only.
//   openable  not shown and a background session: `claude attach` can open it.
export function buildEntries(snapshot, terminals, panes, spaces) {
  const located = places(spaces, panes);
  const paneOf = new Map();
  for (const pane of list(panes)) {
    if (isObject(pane) && isText(pane.terminal) && !paneOf.has(pane.terminal)) paneOf.set(pane.terminal, pane);
  }
  const entries = [];
  const seen = new Set();
  for (const part of list(snapshot)) {
    if (!isObject(part)) continue;
    const machine = isText(part.machine) ? part.machine : null;
    const mine = [];
    const byPid = new Map();
    for (const terminal of list(terminals)) {
      if (!isObject(terminal) || !isText(terminal.address) || machineOf(terminal.address) !== machine) continue;
      if (!mine.some((t) => t.address === terminal.address)) mine.push(terminal);
      const pid = terminal.foreground?.pid;
      if (isPid(pid) && !byPid.has(pid)) byPid.set(pid, terminal.address);
    }
    const byJob = new Map();
    for (const [pid, job] of Object.entries(isObject(part.parked) ? part.parked : {})) {
      const terminal = byPid.get(Number(pid));
      if (terminal && isText(job) && !byJob.has(job)) byJob.set(job, terminal);
    }
    const taken = new Set();
    const here = [];
    for (const session of list(part.sessions)) {
      if (!isObject(session)) continue;
      const ref = session.id ?? session.sessionId ?? session.pid;
      if (ref === null || ref === undefined) continue;
      const key = `${machine ?? ""}|${session.kind}|${ref}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const background = session.kind === "background";
      let terminal = (background && session.id ? byJob.get(session.id) : null)
        ?? (session.pid ? byPid.get(session.pid) : null) ?? null;
      if (terminal && taken.has(terminal)) terminal = null;
      if (terminal) taken.add(terminal);
      const cwd = isText(session.cwd) ? session.cwd : "";
      here.push({
        key, machine,
        kind: background ? "background" : "interactive",
        id: isText(session.id) ? session.id : null,
        name: (isText(session.name) ? session.name : "") || baseName(cwd) || String(ref),
        given: isText(session.name) ? session.name : "",
        cwd, terminal,
        sessionId: isText(session.sessionId) ? session.sessionId : null,
        state: STATES.has(session.state) ? session.state : "none",
        startedAt: Number.isFinite(session.startedAt) && session.startedAt > 0 ? session.startedAt : null,
      });
    }
    // Rule 3.
    const free = mine.filter((t) => !taken.has(t.address) && runsClaude(t, paneOf.get(t.address)))
      .map((t) => {
        const pane = paneOf.get(t.address);
        const title = isText(t.title) ? t.title : isText(pane?.title) ? pane.title : "";
        const cwds = [t.cwd, t.foreground?.cwd, pane?.cwd].filter(isText);
        return { address: t.address, title, clean: cleanTitle(title), cwds };
      });
    const wanted = new Map(); // terminal -> the entries that would take it
    for (const entry of here) {
      if (entry.terminal || entry.kind !== "background" || !entry.given) continue;
      let fits = free.filter((t) => t.title === entry.given || t.clean === entry.given
        || (t.clean !== "" && t.clean === cleanTitle(entry.given)));
      if (fits.length > 1) fits = fits.filter((t) => entry.cwd !== "" && t.cwds.includes(entry.cwd));
      if (fits.length !== 1) continue;
      if (!wanted.has(fits[0].address)) wanted.set(fits[0].address, []);
      wanted.get(fits[0].address).push(entry);
    }
    for (const [address, takers] of wanted) {
      let chosen = takers;
      if (chosen.length > 1) {
        const cwds = free.find((t) => t.address === address).cwds;
        chosen = takers.filter((entry) => entry.cwd !== "" && cwds.includes(entry.cwd));
      }
      if (chosen.length === 1) chosen[0].terminal = address;
    }
    for (const { given, ...entry } of here) {
      const place = entry.terminal ? located.get(entry.terminal) ?? null : null;
      entries.push({
        ...entry,
        shown: entry.terminal !== null,
        space: place?.space ?? null,
        spaceName: place?.spaceName ?? "",
        tab: place?.tab ?? null,
        order: place?.order ?? Infinity,
        openable: entry.terminal === null && entry.kind === "background" && entry.id !== null && ATTACH_ID.test(entry.id),
      });
    }
  }
  return entries;
}

// What the right end of a row says: the space for a shown session, else the
// folder the session works in ("~" for the home folder). `homes`: a Map from
// machine to its home folder, as far as it is known.
export function placeLabel(entry, homes) {
  if (entry.shown && entry.spaceName) return entry.spaceName;
  const home = homes instanceof Map ? homes.get(entry.machine) : null;
  const trim = (path) => path.replace(/[\\/]+$/, "");
  if (isText(home) && isText(entry.cwd) && trim(entry.cwd) === trim(home)) return "~";
  return baseName(entry.cwd);
}

// The session Herdr has in front (the terminal `here`), or null.
export function currentEntry(entries, here) {
  if (!isText(here)) return null;
  return list(entries).find((entry) => entry.shown && entry.terminal === here) ?? null;
}

// Shown sessions as the sidebar orders them, then the others by name.
function inOrder(entries) {
  return [...entries].sort((a, b) =>
    Number(b.shown) - Number(a.shown)
    || (a.order === b.order ? 0 : a.order < b.order ? -1 : 1)
    || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

// ---- the folder tree of folders-status ----

const TREE_KEY = /^(folder|space|machine):(.+)$/s;
const HEX = /^#[0-9a-fA-F]{6}$/;
const ANSI = /^ansi(?:[0-9]|1[0-5])$/;

// The stored tree as { folders: Map id -> { name, color }, children: Map ref
// -> keys }, or null when there is no folder to show. A key is kept in the
// first list that names it, the root's first.
export function readTree(value) {
  if (!isObject(value) || !isObject(value.folders)) return null;
  const folders = new Map();
  for (const [id, folder] of Object.entries(value.folders)) {
    if (!isObject(folder)) continue;
    const color = folder.color;
    folders.set(id, {
      name: isText(folder.name) ? folder.name : "Folder",
      color: typeof color === "string" && (HEX.test(color) || ANSI.test(color)) ? color : null,
    });
  }
  if (folders.size === 0) return null;
  const lists = isObject(value.children) ? value.children : {};
  const usable = (key) => {
    const m = typeof key === "string" ? TREE_KEY.exec(key) : null;
    return m !== null && (m[1] !== "folder" || folders.has(m[2]));
  };
  const children = new Map();
  const listed = new Set();
  for (const ref of ["root", ...Object.keys(lists).filter((r) => r !== "root")]) {
    if (ref !== "root" && !(usable(ref) && !ref.startsWith("space:"))) continue;
    if (!Array.isArray(lists[ref])) continue;
    children.set(ref, lists[ref].filter((key) => {
      if (!usable(key) || listed.has(key)) return false;
      listed.add(key);
      return true;
    }));
  }
  // A folder or machine that no list names still has a place: the end of the root.
  const root = [...(children.get("root") ?? [])];
  for (const id of folders.keys()) if (!listed.has(`folder:${id}`)) root.push(`folder:${id}`);
  for (const ref of children.keys()) if (ref.startsWith("machine:") && !listed.has(ref)) root.push(ref);
  children.set("root", root);
  return { folders, children };
}

// ---- where a session was last shown ----
//
// A session that leaves its terminal stays under the folder it was shown in,
// instead of dropping to "No folder". For that the panel remembers, per
// session, { ref: "folder:<id>", space: <space id> }.

const FOLDER_REF = /^folder:.+$/s;
const isPlace = (value) => isObject(value) && typeof value.ref === "string" && FOLDER_REF.test(value.ref) && isText(value.space);

// What a session's place is kept under: its machine and session id. Null for
// a session without a usable session id.
export function placeKey(entry) {
  if (!isObject(entry) || !safeId(entry.sessionId)) return null;
  return `${isText(entry.machine) ? entry.machine : ""}|${entry.sessionId}`;
}

// The stored text as a Map key -> place, oldest first. Anything that is not
// a place is left out; a text that cannot be read gives an empty Map.
export function readPlaces(text) {
  const places = new Map();
  if (typeof text !== "string") return places;
  let value;
  try { value = JSON.parse(text); } catch { return places; }
  if (!isObject(value)) return places;
  for (const [key, place] of Object.entries(value)) {
    if (key.indexOf("|") < 0 || !isPlace(place)) continue;
    places.set(key, { ref: place.ref, space: place.space });
  }
  return capped(places);
}

export function writePlaces(places) {
  return JSON.stringify(Object.fromEntries(places instanceof Map ? places : []));
}

function capped(places) {
  for (const key of places.keys()) {
    if (places.size <= PLACES_MAX) break;
    places.delete(key);
  }
  return places;
}

// key -> the list that names it.
function parents(tree) {
  const up = new Map();
  for (const [ref, keys] of tree.children) for (const key of keys) if (!up.has(key)) up.set(key, ref);
  return up;
}

// The folder a space's sessions are listed under: the nearest one above it,
// through machines. Null for a space that is in no folder.
function folderAbove(up, key) {
  const seen = new Set();
  let at = up.get(key);
  while (typeof at === "string" && at.startsWith("machine:") && !seen.has(at)) {
    seen.add(at);
    at = up.get(at);
  }
  return typeof at === "string" && at.startsWith("folder:") ? at : null;
}

// The machine on the path from `ref` up to the root; null for this computer.
// `tree`: what readTree gives. (The rule of machineAt in folders-status.)
export function machineAt(tree, ref) {
  if (!isObject(tree) || !(tree.children instanceof Map)) return null;
  const up = parents(tree);
  const seen = new Set();
  let at = ref;
  while (typeof at === "string" && at !== "root" && !seen.has(at)) {
    seen.add(at);
    if (at.startsWith("machine:")) return at.slice("machine:".length);
    at = up.get(at);
  }
  return null;
}

// Brings the remembered places up to date with what is shown now, and says
// which sessions are to be listed under a remembered folder.
//   entries     from buildEntries.
//   storedTree  the value folders-status stores. Without folders nothing is
//               remembered, forgotten or held.
//   places      Map from placeKey to place. Not changed.
//   seen        Map "<placeKey>\n<space>" -> when that session was first seen
//               in that space outside every folder (the result's `seen`).
// A session shown in a space under a folder: that place is remembered.
// A session not shown: held under its remembered folder, while that exists.
// A session shown in a space that is in no folder:
//   - the remembered space: the user took the space out; forgotten.
//   - another space (just opened): held under the remembered folder for
//     SETTLE_MS, so that folders-status can file the space; then forgotten.
// Result: { places, changed, held: Map entry key -> place, seen }.
export function trackPlaces(entries, storedTree, places, seen, now) {
  const before = places instanceof Map ? places : new Map();
  const held = new Map();
  const tree = readTree(storedTree);
  if (!tree) return { places: before, changed: false, held, seen: new Map() };
  const up = parents(tree);
  const waits = new Map();
  const next = new Map(before);
  let changed = false;
  for (const entry of list(entries)) {
    const key = placeKey(entry);
    if (!key) continue;
    const was = next.get(key);
    const exists = was !== undefined && tree.folders.has(was.ref.slice("folder:".length));
    if (!entry.shown) {
      if (exists) held.set(entry.key, was);
      continue;
    }
    if (!isText(entry.space)) continue;
    const ref = folderAbove(up, `space:${entry.space}`);
    if (ref) {
      if (!was || was.ref !== ref || was.space !== entry.space) {
        next.delete(key); // a changed place counts as new
        next.set(key, { ref, space: entry.space });
        changed = true;
      }
      continue;
    }
    if (!was) continue;
    if (exists && was.space !== entry.space) {
      const mark = `${key}\n${entry.space}`;
      const since = seen instanceof Map && Number.isFinite(seen.get(mark)) ? seen.get(mark) : now;
      if (now - since < SETTLE_MS) {
        waits.set(mark, since);
        held.set(entry.key, was);
        continue;
      }
    }
    next.delete(key);
    changed = true;
  }
  if (next.size > PLACES_MAX) {
    capped(next);
    changed = true;
  }
  return { places: changed ? next : before, changed, held, seen: waits };
}

// Forgets the sessions that are gone: for every machine whose list came back,
// the places of sessions that list no longer has. A machine that could not be
// asked keeps its places. Result: { places, changed }.
export function prunePlaces(places, snapshot) {
  const before = places instanceof Map ? places : new Map();
  const next = new Map(before);
  for (const part of list(snapshot)) {
    if (!isObject(part) || isText(part.error) || !Array.isArray(part.sessions)) continue;
    const machine = isText(part.machine) ? part.machine : "";
    const alive = new Set(part.sessions.filter(isObject).map((session) => session.sessionId).filter(isText));
    for (const key of before.keys()) {
      const at = key.lastIndexOf("|");
      if (key.slice(0, at) === machine && !alive.has(key.slice(at + 1))) next.delete(key);
    }
  }
  return next.size === before.size ? { places: before, changed: false } : { places: next, changed: true };
}

// What to store under PENDING_KEY before a session is opened in a new space,
// so that folders-status puts that space in the session's remembered folder;
// null when nothing is to be stored. The value is the one folders-status
// writes itself for "new space in this folder".
//   storedPending  what is stored there now: one that still runs is left alone.
//   spaceIds       the ids of the spaces that exist now.
export function pendingFor(entry, places, storedTree, storedPending, spaceIds, now) {
  const tree = readTree(storedTree);
  const key = placeKey(entry);
  if (!tree || !key || !(places instanceof Map)) return null;
  const place = places.get(key);
  if (!isPlace(place) || !tree.folders.has(place.ref.slice("folder:".length))) return null;
  const running = isObject(storedPending) && typeof storedPending.ref === "string"
    && (storedPending.machine === null || typeof storedPending.machine === "string")
    && Array.isArray(storedPending.before) && Number.isFinite(storedPending.until) && storedPending.until >= now;
  if (running) return null;
  const machine = isText(entry.machine) ? entry.machine : null;
  if (machineAt(tree, place.ref) !== machine) return null; // a folder holds one machine's spaces
  return { ref: place.ref, machine, before: list(spaceIds).filter(isText), until: now + SETTLE_MS };
}

// ---- rows ----

const sessionRow = (entry, depth) => ({ type: "session", depth, entry });

// The panel's lines, top to bottom.
//   With folders: a heading per folder that holds a session (parents first,
//   in the tree's order, indented), each shown session under its space's
//   folder, then "No folder" for the rest. A machine is not a heading: what
//   it holds is listed at its own level.
//   `held` (from trackPlaces): sessions listed under a remembered folder.
//   One goes right after the sessions of its remembered space while that
//   space is still in the folder; else after the folder's own sessions.
//   Without folders, or when no session sits in one: the sessions alone.
//   Last: one note per machine that could not be asked (this computer without
//   Claude Code only when no machine answered).
export function buildRows(entries, storedTree, snapshot, held) {
  const all = list(entries);
  const rows = [];
  const tree = readTree(storedTree);
  const filed = new Set();
  if (tree) {
    const kept = held instanceof Map ? held : new Map();
    const up = parents(tree);
    const bySpace = new Map();
    const afterSpace = new Map(); // space id -> held sessions
    const atEnd = new Map(); // folder ref -> held sessions
    const add = (map, key, entry) => {
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(entry);
    };
    for (const entry of all) {
      const place = kept.get(entry.key);
      if (isPlace(place)) {
        if (folderAbove(up, `space:${place.space}`) === place.ref) add(afterSpace, place.space, entry);
        else add(atEnd, place.ref, entry);
      } else if (entry.shown && entry.space) add(bySpace, entry.space, entry);
    }
    const byName = (entries) => [...entries].sort((a, b) =>
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const take = (entries, depth) => {
      const out = [];
      for (const entry of entries) {
        if (filed.has(entry.key)) continue;
        filed.add(entry.key);
        out.push(sessionRow(entry, depth));
      }
      return out;
    };
    const visited = new Set();
    // `inFolder`: sessions of spaces at the top level stay for "No folder".
    const walk = (ref, depth, inFolder) => {
      const out = [];
      for (const key of tree.children.get(ref) ?? []) {
        const [, kind, name] = TREE_KEY.exec(key);
        if (kind === "space") {
          if (!inFolder) continue;
          out.push(...take(inOrder(bySpace.get(name) ?? []), depth), ...take(byName(afterSpace.get(name) ?? []), depth));
          continue;
        }
        if (visited.has(key)) continue; // a loop in a damaged store
        visited.add(key);
        if (kind === "machine") {
          out.push(...walk(key, depth, inFolder));
          continue;
        }
        const inside = walk(key, depth + 1, true);
        const late = take(byName(atEnd.get(key) ?? []), depth + 1);
        if (late.length > 0) {
          let at = 0; // after the folder's own last session, before a folder that follows it
          inside.forEach((row, i) => { if (row.type === "session" && row.depth === depth + 1) at = i + 1; });
          inside.splice(at, 0, ...late);
        }
        if (inside.length === 0) continue;
        const folder = tree.folders.get(name);
        out.push({ type: "folder", depth, key, name: folder.name, color: folder.color }, ...inside);
      }
      return out;
    };
    rows.push(...walk("root", 0, false));
  }
  const rest = inOrder(all.filter((entry) => !filed.has(entry.key)));
  if (rows.length > 0 && rest.length > 0) rows.push({ type: "folder", depth: 0, key: "none", name: NO_FOLDER, color: null, plain: true });
  const depth = rows.length > 0 ? 1 : 0;
  for (const entry of rest) rows.push(sessionRow(entry, depth));
  rows.push(...notes(snapshot));
  return rows;
}

// One note per machine that could not be asked.
function notes(snapshot) {
  const rows = [];
  const parts = list(snapshot).filter(isObject);
  const answered = parts.some((part) => !isText(part.error));
  for (const part of parts) {
    if (!isText(part.error)) continue;
    // This computer often has no Claude Code while the sessions run on another
    // machine: worth a note only when no machine gave a list.
    if (part.error === "missing" && !isText(part.machine) && answered) continue;
    rows.push({ type: "note", depth: 0, key: `note-${isText(part.machine) ? part.machine : ""}`, text: noteFor(part) });
  }
  return rows;
}

// The list by state: a heading with a count, then that state's sessions.
// A failed session needs the user too; a session of unknown state goes last.
export const GROUPS = [
  { key: "needs", name: "Needs input", states: ["needs", "failed"] },
  { key: "working", name: "Working", states: ["working"] },
  { key: "done", name: "Completed", states: ["done"] },
  { key: "none", name: "Other", states: ["none"] },
];
export function buildStatusRows(entries, snapshot) {
  const all = inOrder(list(entries));
  const rows = [];
  for (const group of GROUPS) {
    const inside = all.filter((entry) => group.states.includes(STATES.has(entry.state) ? entry.state : "none"));
    if (inside.length === 0) continue;
    rows.push({ type: "group", key: group.key, name: group.name, count: inside.length });
    for (const entry of inside) rows.push(sessionRow(entry, 0));
  }
  rows.push(...notes(snapshot));
  return rows;
}

// The tree lines in front of each row, as the `tree` command draws them.
// `rows`: every line of the list from the top, each with its `depth`. The
// result has one array per row with `depth` entries, one per level: at the
// row's own level "├", or "└" for the last child; above it "│" while that
// ancestor has a later sibling, else " ". (From the folders-status mod.)
export function guidesOf(rows) {
  const guides = new Array(rows.length);
  const more = []; // by level: a later sibling follows, seen from below
  for (let at = rows.length - 1; at >= 0; at--) {
    const depth = Number.isInteger(rows[at]?.depth) && rows[at].depth > 0 ? rows[at].depth : 0;
    guides[at] = Array.from({ length: depth }, (_, i) => {
      const level = i + 1;
      if (level === depth) return more[level] ? "├" : "└";
      return more[level] ? "│" : " ";
    });
    more.length = depth + 1; // what is deeper belongs to this row, not to those above it
    more[depth] = true;
  }
  return guides;
}

// "missing": the program could not be started there. Anything else: it ran,
// and what it said could not be used.
export function noteFor(part) {
  const where = isText(part.machine) ? part.machine : "this computer";
  return part.error === "missing" ? `Claude Code not found on ${where}` : `Could not list sessions on ${where}`;
}
