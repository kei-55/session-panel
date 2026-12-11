// Run: npm test   (node --test, no dependencies). All names here are made up.
import test from "node:test";
import assert from "node:assert/strict";
import {
  machineOf, baseName, parseSessions, parkedJobOf, machinesToAsk, foregroundPids, pidsToRead,
  buildEntries, cleanTitle, placeLabel, readTree, buildRows, noteFor, panelHidden, NO_FOLDER,
  stateOf, detailOf, DETAIL_MAX, ageText, tokensText, percentOf, levelOf, safeId, currentEntry,
  buildStatusRows, guidesOf,
  PLACES_MAX, SETTLE_MS, placeKey, readPlaces, writePlaces, machineAt, trackPlaces, prunePlaces, pendingFor,
} from "../mods/session-panel/model.js";

// ---- a made-up world ----

const spaces = [
  { id: "s1", name: "web-app", machine: null, tabs: [{ id: "t1", index: 1 }, { id: "t2", index: 2 }] },
  { id: "s2", name: "api-server", machine: null, tabs: [{ id: "t3", index: 1 }] },
  { id: "s3", name: "infra", machine: null, tabs: [{ id: "t4", index: 1 }] },
];
const panes = [
  { pane: "p1", terminal: "a1", tab: "t1" },
  { pane: "p2", terminal: "a2", tab: "t2" },
  { pane: "p3", terminal: "a3", tab: "t3" },
  { pane: "p4", terminal: "a4", tab: "t4" },
  { pane: "p5", terminal: null, tab: "t4", mod: "files" },
];
const terminals = [
  { address: "a1", foreground: { pid: 101 } }, // an interactive session
  { address: "a2", foreground: { pid: 102 } }, // holds background job "bbbb2222"
  { address: "a3", foreground: { pid: 103 } }, // an interactive session
  { address: "a4", foreground: { pid: 104 } }, // holds background job "dddd4444"
  { address: "a5", foreground: { pid: 105 } }, // a shell
  { address: "a6" },
];
const sessions = [
  { kind: "interactive", id: null, sessionId: "aaaa1111-0000", pid: 101, name: "fix-login", cwd: "/work/web-app" },
  { kind: "background", id: "bbbb2222", sessionId: "bbbb2222-0000", pid: 202, name: "add-tests", cwd: "/work/web-app" },
  { kind: "interactive", id: null, sessionId: "cccc3333-0000", pid: 103, name: "api-refactor", cwd: "/work/api-server" },
  { kind: "background", id: "dddd4444", sessionId: "dddd4444-0000", pid: null, name: "deploy-check", cwd: "/work/infra" },
  { kind: "background", id: "eeee5555", sessionId: "eeee5555-0000", pid: 205, name: "nightly-report", cwd: "/work/reports" },
  { kind: "background", id: "ffff6666", sessionId: "ffff6666-0000", pid: null, name: "docs-cleanup", cwd: "/work/docs" },
  { kind: "interactive", id: null, sessionId: "gggg7777-0000", pid: 999, name: "elsewhere", cwd: "/work/notes" },
];
const snapshot = [{ machine: null, error: null, sessions, parked: { 102: "bbbb2222", 104: "dddd4444", 105: "zzzz0000" } }];
const tree = {
  version: 1,
  folders: { f1: { name: "projects" }, f2: { name: "web", color: "#aabbcc" }, f3: { name: "ops", color: "ansi4" }, f4: { name: "empty" } },
  machines: {},
  children: {
    root: ["folder:f1", "folder:f3", "folder:f4"],
    "folder:f1": ["folder:f2", "space:s2"],
    "folder:f2": ["space:s1"],
    "folder:f3": ["space:s3"],
  },
};
const entriesOf = (snap = snapshot) => buildEntries(snap, terminals, panes, spaces);
const byName = (entries, name) => entries.find((e) => e.name === name);
const outline = (rows) => rows.map((r) =>
  `${"  ".repeat(r.depth ?? 0)}${r.type === "folder" ? `[${r.name}]` : r.type === "note" ? `(${r.text})` : `${r.entry.name}${r.entry.shown ? "" : "*"}`}`);

// ---- small helpers ----

test("machineOf: the part before the slash, null on this computer", () => {
  assert.equal(machineOf("t7"), null);
  assert.equal(machineOf("box/t7"), "box");
  assert.equal(machineOf("/t7"), null);
  assert.equal(machineOf(undefined), null);
});

test("baseName: the last folder with either slash", () => {
  assert.equal(baseName("/work/web-app"), "web-app");
  assert.equal(baseName("/work/web-app/"), "web-app");
  assert.equal(baseName("D:\\work\\web-app"), "web-app");
  assert.equal(baseName("/"), "/");
  assert.equal(baseName(null), "");
});

// ---- what the poll read ----

test("parseSessions: a clean list from the program's JSON", () => {
  const text = JSON.stringify([
    { kind: "interactive", name: "fix-login", cwd: "/work/web-app", pid: 101, sessionId: "aaaa1111-0000", status: "idle", startedAt: 1 },
    { kind: "background", id: "bbbb2222", name: "add-tests", cwd: "/work/web-app", sessionId: "bbbb2222-0000", state: "working" },
  ]);
  assert.deepEqual(parseSessions(text), [
    { kind: "interactive", id: null, sessionId: "aaaa1111-0000", pid: 101, name: "fix-login", cwd: "/work/web-app", state: "done", startedAt: 1 },
    { kind: "background", id: "bbbb2222", sessionId: "bbbb2222-0000", pid: null, name: "add-tests", cwd: "/work/web-app", state: "working", startedAt: null },
  ]);
});

test("parseSessions: damaged input", () => {
  assert.equal(parseSessions(""), null);
  assert.equal(parseSessions("not json"), null);
  assert.equal(parseSessions('{"kind":"interactive"}'), null);
  assert.equal(parseSessions(undefined), null);
  assert.deepEqual(parseSessions("[]"), []);
  // Wrong kinds, no way to tell the session apart, wrong types: left out or blanked.
  const odd = [null, 7, "x", [], { kind: "other", id: "a" }, { kind: "background" },
    { kind: "background", id: 5, pid: "12", sessionId: "", name: 3, cwd: {} },
    { kind: "interactive", pid: 12.5 }, { kind: "interactive", pid: -1 },
    { kind: "interactive", pid: 12, name: null, cwd: null }];
  assert.deepEqual(parseSessions(JSON.stringify(odd)), [
    { kind: "interactive", id: null, sessionId: null, pid: 12, name: "", cwd: "", state: "none", startedAt: null },
  ]);
});

test("parkedJobOf: only a non-empty string counts", () => {
  assert.equal(parkedJobOf('{"pid":102,"sessionId":"x","parkedJobId":"bbbb2222"}'), "bbbb2222");
  assert.equal(parkedJobOf('{"pid":102}'), null);
  assert.equal(parkedJobOf('{"parkedJobId":null}'), null);
  assert.equal(parkedJobOf('{"parkedJobId":7}'), null);
  assert.equal(parkedJobOf('["parkedJobId"]'), null);
  assert.equal(parkedJobOf("{"), null);
  assert.equal(parkedJobOf(null), null);
});

test("machinesToAsk: machines that have a space, this computer first", () => {
  assert.deepEqual(machinesToAsk(spaces), [null]);
  assert.deepEqual(machinesToAsk([{ id: "box/s1", machine: "box" }, { id: "s1", machine: null }, { id: "abc/s1", machine: "abc" }]), [null, "abc", "box"]);
  assert.deepEqual(machinesToAsk([{ id: "box/s1", machine: "box" }]), ["box"]);
  assert.deepEqual(machinesToAsk([]), [null]);
  assert.deepEqual(machinesToAsk(undefined), [null]);
  assert.deepEqual(machinesToAsk([null, 3]), [null]);
});

test("foregroundPids and pidsToRead: which session files a poll reads", () => {
  const all = [...terminals, { address: "box/a1", foreground: { pid: 301 } }, { address: "a7", foreground: { pid: 101 } }, null];
  assert.deepEqual(foregroundPids(all, null), [101, 102, 103, 104, 105]);
  assert.deepEqual(foregroundPids(all, "box"), [301]);
  assert.deepEqual(foregroundPids(null, null), []);
  // The interactive sessions' own processes are not read.
  assert.deepEqual(pidsToRead(sessions, [101, 102, 103, 104, 105]), [102, 104, 105]);
  // No background session: nothing to look for.
  assert.deepEqual(pidsToRead(sessions.filter((s) => s.kind === "interactive"), [101, 102]), []);
  assert.deepEqual(pidsToRead(null, [101]), []);
});

// ---- shown or not ----

test("buildEntries: an interactive session is shown by its terminal's foreground process", () => {
  const e = byName(entriesOf(), "fix-login");
  assert.equal(e.shown, true);
  assert.equal(e.terminal, "a1");
  assert.equal(e.space, "s1");
  assert.equal(e.tab, "t1");
  assert.equal(e.openable, false);
  assert.equal(placeLabel(e), "web-app");
});

test("buildEntries: a background session is shown by the job a terminal's process holds", () => {
  const entries = entriesOf();
  const e = byName(entries, "add-tests");
  assert.deepEqual([e.shown, e.terminal, e.space, e.tab], [true, "a2", "s1", "t2"]);
  // Also one whose own process is not running.
  assert.deepEqual([byName(entries, "deploy-check").shown, byName(entries, "deploy-check").space], [true, "s3"]);
});

test("buildEntries: sessions no terminal has are not shown; only background ones can be opened", () => {
  const entries = entriesOf();
  const hidden = byName(entries, "nightly-report");
  assert.deepEqual([hidden.shown, hidden.terminal, hidden.space, hidden.openable], [false, null, null, true]);
  assert.equal(placeLabel(hidden), "reports");
  const outside = byName(entries, "elsewhere");
  assert.deepEqual([outside.shown, outside.openable], [false, false]);
  assert.equal(entries.length, 7);
});

test("buildEntries: a terminal on another machine never matches this computer's session", () => {
  const far = [{ address: "box/a1", foreground: { pid: 101 } }];
  const e = byName(buildEntries(snapshot, far, [{ pane: "box/p1", terminal: "box/a1", tab: "box/t1" }],
    [{ id: "box/s1", name: "web-app", machine: "box", tabs: [{ id: "box/t1" }] }]), "fix-login");
  assert.equal(e.shown, false);
  // Asked on that machine, it does.
  const there = buildEntries([{ ...snapshot[0], machine: "box" }], far, [{ pane: "box/p1", terminal: "box/a1", tab: "box/t1" }],
    [{ id: "box/s1", name: "web-app", machine: "box", tabs: [{ id: "box/t1" }] }]);
  assert.deepEqual([byName(there, "fix-login").shown, byName(there, "fix-login").space, byName(there, "fix-login").machine], [true, "box/s1", "box"]);
});

test("buildEntries: a shown session whose terminal has no pane has no space", () => {
  const e = byName(buildEntries(snapshot, terminals, [], spaces), "fix-login");
  assert.deepEqual([e.shown, e.terminal, e.space, e.tab], [true, "a1", null, null]);
  assert.equal(placeLabel(e), "web-app"); // falls back to the folder's name
});

test("buildEntries: names fall back to the folder, then the id; unsafe ids cannot be opened", () => {
  const snap = [{ machine: null, error: null, parked: {}, sessions: [
    { kind: "background", id: "hhhh8888", sessionId: null, pid: null, name: "", cwd: "/work/web-app" },
    { kind: "background", id: "iiii9999", sessionId: null, pid: null, name: "", cwd: "" },
    { kind: "background", id: "--help", sessionId: null, pid: null, name: "odd", cwd: "" },
    { kind: "background", id: "a b", sessionId: null, pid: null, name: "odd2", cwd: "" },
  ] }];
  const entries = buildEntries(snap, [], [], []);
  assert.deepEqual(entries.map((e) => [e.name, e.openable]), [["web-app", true], ["iiii9999", true], ["odd", false], ["odd2", false]]);
});

test("buildEntries: the same session listed twice is one row; keys are unique", () => {
  const twice = [{ ...snapshot[0], sessions: [...sessions, sessions[0], sessions[1]] }];
  const entries = entriesOf(twice);
  assert.equal(entries.length, 7);
  assert.equal(new Set(entries.map((e) => e.key)).size, 7);
});

test("buildEntries: damaged input gives an empty or partial list, never an exception", () => {
  assert.deepEqual(buildEntries(null, null, null, null), []);
  assert.deepEqual(buildEntries([null, 4, {}], undefined, "x", 7), []);
  const snap = [{ machine: null, sessions: [null, 3, {}, { kind: "interactive", pid: 101, name: "fix-login", cwd: "" }], parked: "x" }];
  const entries = buildEntries(snap, [null, {}, { address: 5 }, { address: "a1", foreground: { pid: 101 } }],
    [null, { terminal: "a1" }, { terminal: "a1", tab: "nope" }], [null, { id: "s1" }, { id: "s2", tabs: [null, {}] }]);
  assert.deepEqual(entries.map((e) => [e.name, e.shown, e.space]), [["fix-login", true, null]]);
});

// ---- the folder tree ----

test("readTree: no folders means no tree", () => {
  assert.equal(readTree(null), null);
  assert.equal(readTree("x"), null);
  assert.equal(readTree([]), null);
  assert.equal(readTree({ version: 1, folders: {}, machines: {}, children: { root: ["space:s1"] } }), null);
  assert.equal(readTree({ folders: { f1: "x" } }), null);
});

test("readTree: unusable keys go, a key stays in the first list that names it, unlisted folders go last", () => {
  const t = readTree({
    folders: { f1: { name: "projects" }, f2: { name: "" }, f3: { name: "ops", color: "red" } },
    children: {
      root: ["folder:f1", "space:s1", "folder:gone", 7, "nonsense", "space:s1"],
      "folder:f1": ["space:s1", "space:s2", "folder:f1"],
      "folder:gone": ["space:s3"],
      "space:s9": ["space:s4"],
      "folder:f2": "x",
      "machine:box": ["space:box/s1"],
    },
  });
  assert.deepEqual(t.children.get("root"), ["folder:f1", "space:s1", "folder:f2", "folder:f3", "machine:box"]);
  assert.deepEqual(t.children.get("folder:f1"), ["space:s2"]);
  assert.equal(t.children.has("folder:gone"), false);
  assert.equal(t.children.has("space:s9"), false);
  assert.deepEqual(t.folders.get("f2"), { name: "Folder", color: null });
  assert.equal(t.folders.get("f3").color, null);
});

// ---- rows ----

test("buildRows: without folders, shown sessions in sidebar order, then the others by name", () => {
  assert.deepEqual(outline(buildRows(entriesOf(), null, snapshot)), [
    "fix-login", "add-tests", "api-refactor", "deploy-check", "docs-cleanup*", "elsewhere*", "nightly-report*",
  ]);
});

test("buildRows: with folders, the tree's order and depth, then No folder", () => {
  const rows = buildRows(entriesOf(), tree, snapshot);
  assert.deepEqual(outline(rows), [
    "[projects]",
    "  [web]",
    "    fix-login",
    "    add-tests",
    "  api-refactor",
    "[ops]",
    "  deploy-check",
    `[${NO_FOLDER}]`,
    "  docs-cleanup*",
    "  elsewhere*",
    "  nightly-report*",
  ]);
  // A folder without a session ("empty") has no heading.
  assert.equal(rows.some((r) => r.name === "empty"), false);
  assert.deepEqual(rows.filter((r) => r.type === "folder").map((r) => [r.name, r.color, r.plain === true]),
    [["projects", null, false], ["web", "#aabbcc", false], ["ops", "ansi4", false], [NO_FOLDER, null, true]]);
});

test("buildRows: a shown session in a space outside every folder goes to No folder, before the hidden ones", () => {
  const loose = { ...tree, children: { ...tree.children, root: ["folder:f1", "space:s3", "folder:f3"], "folder:f3": [] } };
  assert.deepEqual(outline(buildRows(entriesOf(), loose, snapshot)).slice(5), [
    `[${NO_FOLDER}]`, "  deploy-check", "  docs-cleanup*", "  elsewhere*", "  nightly-report*",
  ]);
});

test("buildRows: folders exist but hold no session: the plain list, no headings", () => {
  const unused = { folders: { f4: { name: "empty" } }, children: { root: ["folder:f4"], "folder:f4": ["space:s99"] } };
  const rows = buildRows(entriesOf(), unused, snapshot);
  assert.equal(rows.some((r) => r.type === "folder"), false);
  assert.equal(rows.every((r) => r.depth === 0), true);
  assert.equal(rows.length, 7);
});

test("buildRows: every session is in exactly one row, whatever the tree", () => {
  const trees = [tree, null, {}, { folders: { f1: {} }, children: null },
    // a loop, and a space named in two folders
    { folders: { f1: { name: "a" }, f2: { name: "b" } }, children: { root: ["folder:f1"], "folder:f1": ["folder:f2", "space:s1"], "folder:f2": ["folder:f1", "space:s1", "space:s2"] } },
    // folders that only name each other
    { folders: { f1: { name: "a" }, f2: { name: "b" } }, children: { "folder:f1": ["folder:f2"], "folder:f2": ["folder:f1", "space:s3"] } }];
  for (const t of trees) {
    const names = buildRows(entriesOf(), t, snapshot).filter((r) => r.type === "session").map((r) => r.entry.name).sort();
    assert.deepEqual(names, sessions.map((s) => s.name).sort());
  }
});

test("buildRows: a machine is no heading; its folders and spaces are listed at its level", () => {
  const far = {
    spaces: [{ id: "box/s1", name: "web-app", machine: "box", tabs: [{ id: "box/t1" }] }, { id: "box/s2", name: "infra", machine: "box", tabs: [{ id: "box/t2" }] }],
    panes: [{ pane: "box/p1", terminal: "box/a1", tab: "box/t1" }, { pane: "box/p2", terminal: "box/a2", tab: "box/t2" }],
    terminals: [{ address: "box/a1", foreground: { pid: 101 } }, { address: "box/a2", foreground: { pid: 103 } }],
  };
  const entries = buildEntries([{ machine: "box", error: null, sessions: sessions.slice(0, 3), parked: {} }], far.terminals, far.panes, far.spaces);
  const stored = { folders: { f1: { name: "projects" } }, children: { root: ["machine:box"], "machine:box": ["folder:f1", "space:box/s2"], "folder:f1": ["space:box/s1"] } };
  assert.deepEqual(outline(buildRows(entries, stored, [])), ["[projects]", "  fix-login", `[${NO_FOLDER}]`, "  api-refactor", "  add-tests*"]);
  // The machine's list is used even when the root does not name the machine.
  delete stored.children.root;
  assert.deepEqual(outline(buildRows(entries, stored, []))[0], "[projects]");
});

test("buildRows: one note per machine that could not be asked, after the sessions", () => {
  const snap = [snapshot[0], { machine: "box", error: "missing", sessions: [], parked: {} }, { machine: "abc", error: "failed", sessions: [], parked: {} }];
  const rows = buildRows(entriesOf(snap), null, snap);
  assert.deepEqual(rows.slice(-2).map((r) => [r.type, r.text]), [
    ["note", "Claude Code not found on box"], ["note", "Could not list sessions on abc"]]);
  assert.equal(noteFor({ machine: null, error: "missing" }), "Claude Code not found on this computer");
  assert.equal(new Set(rows.map((r) => r.key ?? r.entry.key)).size, rows.length);
});

test("buildRows: nothing at all", () => {
  assert.deepEqual(buildRows([], null, []), []);
  assert.deepEqual(buildRows(undefined, tree, undefined), []);
  assert.deepEqual(buildRows([], tree, [{ machine: null, error: null, sessions: [], parked: {} }]), []);
});

test("buildRows: this computer without Claude Code is noted only when no machine answered", () => {
  const here = { machine: null, error: "missing", sessions: [], parked: {} };
  const box = { ...snapshot[0], machine: "box" };
  const notes = (snap) => buildRows(buildEntries(snap, [], [], []), null, snap).filter((r) => r.type === "note").map((r) => r.text);
  assert.deepEqual(notes([here, box]), []);
  assert.deepEqual(notes([here]), ["Claude Code not found on this computer"]);
  assert.deepEqual(notes([here, { machine: "box", error: "failed", sessions: [], parked: {} }]),
    ["Claude Code not found on this computer", "Could not list sessions on box"]);
  // Another machine without it, or this computer failing another way, is still noted.
  assert.deepEqual(notes([snapshot[0], { machine: "box", error: "missing", sessions: [], parked: {} }]), ["Claude Code not found on box"]);
  assert.deepEqual(notes([{ ...here, error: "failed" }, box]), ["Could not list sessions on this computer"]);
});

// ---- in sight or not ----

const layoutWith = ({ panelHidden: hidden = false, active = "sessions", blockHidden = false } = {}) => ({
  id: "root", type: "row", children: [
    { id: "sidebar", type: "column", children: [{ id: "spaces", type: "block", content: { mod: "spaces" } }] },
    { id: "work", type: "column", children: [
      { id: "main", type: "block", content: { tab: "active" } },
      { id: "panel", type: "column", hidden, children: [
        { id: "panel-body", type: "stack", active, children: [
          { id: "files", type: "block", content: { mod: "files" } },
          { id: "sessions", type: "block", hidden: blockHidden, content: { mod: "session-panel" } },
        ] },
      ] },
    ] },
  ],
});

test("panelHidden: hidden block or ancestor, or another child of its stack shown", () => {
  assert.equal(panelHidden(layoutWith(), "session-panel"), false);
  assert.equal(panelHidden(layoutWith({ panelHidden: true }), "session-panel"), true);
  assert.equal(panelHidden(layoutWith({ blockHidden: true }), "session-panel"), true);
  assert.equal(panelHidden(layoutWith({ active: "files" }), "session-panel"), true);
  // A stack that names no active child hides nothing as far as this can tell.
  assert.equal(panelHidden(layoutWith({ active: undefined }), "session-panel"), false);
});

test("panelHidden: no such block or an unreadable tree means not hidden", () => {
  assert.equal(panelHidden(layoutWith({ active: "files" }), "other-mod"), false);
  for (const value of [null, undefined, "x", 7, [], {}, { children: "x" }, { children: [null, 3, { content: null }] }]) {
    assert.equal(panelHidden(value, "session-panel"), false);
  }
  const loop = { id: "a", type: "row", hidden: true, children: [] };
  loop.children.push(loop);
  assert.equal(panelHidden(loop, "session-panel"), false);
});

test("panelHidden: with several copies, one in sight is enough", () => {
  const two = layoutWith({ active: "files" });
  two.children[0].children.push({ id: "more", type: "block", content: { mod: "session-panel" } });
  assert.equal(panelHidden(two, "session-panel"), false);
  two.children[0].hidden = true;
  assert.equal(panelHidden(two, "session-panel"), true);
});

// ---- rule 3: a terminal titled like the session ----

test("cleanTitle: drops a leading status glyph or mark, keeps brackets and words", () => {
  assert.equal(cleanTitle("✳ nightly-report"), "nightly-report");
  assert.equal(cleanTitle("⠋ - nightly-report"), "nightly-report");
  assert.equal(cleanTitle("[ ! ] nightly-report"), "nightly-report");
  assert.equal(cleanTitle("[web] login"), "[web] login");
  assert.equal(cleanTitle("nightly-report "), "nightly-report");
  assert.equal(cleanTitle(null), "");
});

const stale = (extra = {}) => ({ address: "a9", title: "✳ nightly-report", foreground: { pid: 109, argv: ["claude"], name: "claude", cwd: "/work/reports" }, ...extra });
const withStale = (list, parked = {}) => [[{ ...snapshot[0], parked: { ...snapshot[0].parked, ...parked } }], [...terminals, ...list]];
const placed = (snap, terms, paneList = panes) => Object.fromEntries(buildEntries(snap, terms, paneList, spaces).map((e) => [e.name, e.terminal]));

test("rule 3: an unplaced background session takes the free Claude Code terminal titled with its name", () => {
  // The terminal's session file names a job that no longer exists.
  const [snap, terms] = withStale([stale()], { 109: "gone0000" });
  const entries = buildEntries(snap, terms, [...panes, { pane: "p9", terminal: "a9", tab: "t4" }], spaces);
  const e = byName(entries, "nightly-report");
  assert.deepEqual([e.shown, e.terminal, e.space, e.tab, e.openable], [true, "a9", "s3", "t4", false]);
  assert.equal("given" in e, false);
  // The others are as before.
  assert.equal(byName(entries, "docs-cleanup").shown, false);
  assert.equal(byName(entries, "fix-login").terminal, "a1");
});

test("rule 3: how Claude Code is recognised, and where the title is read", () => {
  const bare = { address: "a9", title: "nightly-report", foreground: { pid: 109 } };
  assert.equal(placed(...withStale([bare]))["nightly-report"], null); // not known to run Claude Code
  for (const extra of [{ foreground: { pid: 109, argv: ["/opt/bin/claude", "--resume"] } }, { foreground: { pid: 109, name: "claude" } },
    { status: { app: "claude-code", state: "idle" } }, { report: { app: "claude-code" } }, { program: { key: "claude" } }]) {
    assert.equal(placed(...withStale([{ ...bare, ...extra }]))["nightly-report"], "a9");
  }
  // Title and program from the pane when the terminal has none.
  const [snap, terms] = withStale([{ address: "a9", foreground: { pid: 109 } }]);
  assert.equal(placed(snap, terms, [...panes, { pane: "p9", terminal: "a9", tab: "t4", title: "✳ nightly-report", app: "claude-code" }])["nightly-report"], "a9");
});

test("rule 3: the title must equal the name; interactive sessions and other machines are left alone", () => {
  assert.equal(placed(...withStale([stale({ title: "nightly-report (2)" })]))["nightly-report"], null);
  assert.equal(placed(...withStale([stale({ title: "nightly" })]))["nightly-report"], null);
  assert.equal(placed(...withStale([stale({ title: "✳ elsewhere" })])).elsewhere, null);
  assert.equal(placed(...withStale([stale({ address: "box/a9" })]))["nightly-report"], null);
});

test("rule 3: a terminal that rule 1 or 2 gave to a session is not a candidate", () => {
  // a1 shows the interactive session "fix-login" but is titled like the background one.
  const terms = terminals.map((t) => (t.address === "a1" ? { ...t, title: "nightly-report", foreground: { ...t.foreground, name: "claude" } } : t));
  const got = placed(snapshot, terms);
  assert.deepEqual([got["fix-login"], got["nightly-report"]], ["a1", null]);
});

test("rule 3: several terminals with the title: the one in the session's folder, else none", () => {
  const twin = stale({ address: "a10", foreground: { pid: 110, name: "claude", cwd: "/work/other" } });
  assert.equal(placed(...withStale([stale(), twin]))["nightly-report"], "a9");
  assert.equal(placed(...withStale([stale({ foreground: { pid: 109, name: "claude", cwd: "/work/other" } }), twin]))["nightly-report"], null);
  assert.equal(placed(...withStale([stale(), stale({ address: "a10" })]))["nightly-report"], null);
});

test("rule 3: one terminal stands for one session", () => {
  const same = { kind: "background", id: "hhhh8888", sessionId: null, pid: null, name: "nightly-report", cwd: "/work/elsewhere" };
  const snap = [{ ...snapshot[0], sessions: [...sessions, same] }];
  const entries = buildEntries(snap, [...terminals, stale()], panes, spaces);
  // Two sessions with the name, one terminal: the session in the terminal's folder gets it.
  assert.deepEqual(entries.filter((e) => e.name === "nightly-report").map((e) => [e.id, e.terminal]), [["eeee5555", "a9"], ["hhhh8888", null]]);
  // Neither is in its folder: nobody gets it.
  const apart = buildEntries(snap, [...terminals, stale({ foreground: { pid: 109, name: "claude", cwd: "/work/x" } })], panes, spaces);
  assert.deepEqual(apart.filter((e) => e.name === "nightly-report").map((e) => e.terminal), [null, null]);
  // Rules 1 and 2 also give a terminal away once only.
  const dup = [{ ...snapshot[0], sessions: [...sessions, { ...sessions[0], sessionId: "other", pid: 101, name: "copy" }] }];
  const shown = buildEntries(dup, terminals, panes, spaces).filter((e) => e.terminal === "a1");
  assert.equal(shown.length, 1);
});

// ---- second version: states, the Status list, tree lines, the AI box ----

test("stateOf: the program's words, brought down to five", () => {
  assert.equal(stateOf({ kind: "background", state: "blocked", status: "idle" }), "needs");
  assert.equal(stateOf({ kind: "background", state: "working", status: "idle" }), "working"); // state goes first
  assert.equal(stateOf({ kind: "background", state: "done", status: "idle" }), "done");
  assert.equal(stateOf({ kind: "background", state: "stopped" }), "done");
  assert.equal(stateOf({ kind: "background", state: "failed", status: "idle" }), "failed");
  assert.equal(stateOf({ kind: "interactive", status: "busy" }), "working");
  assert.equal(stateOf({ kind: "interactive", status: "idle" }), "done");
  assert.equal(stateOf({ kind: "interactive", status: "waiting" }), "needs");
  // A state this does not know falls back to the status; then to "none".
  assert.equal(stateOf({ state: "something-new", status: "busy" }), "working");
  assert.equal(stateOf({ state: "something-new", status: "other" }), "none");
  for (const odd of [null, undefined, 5, "x", [], {}, { state: 7, status: {} }, { state: "constructor" }, { status: "__proto__" }]) {
    assert.equal(stateOf(odd), "none");
  }
});

test("buildEntries: carries the state, the start time and the session id", () => {
  const snap = [{ machine: null, error: null, parked: {}, sessions: [
    { kind: "interactive", id: null, sessionId: "aaaa1111-0000", pid: 101, name: "fix-login", cwd: "/work/web-app", state: "needs", startedAt: 5000 },
    { kind: "background", id: "bbbb2222", sessionId: null, pid: null, name: "add-tests", cwd: "/work/web-app", state: "bogus", startedAt: -1 },
  ] }];
  const [a, b] = entriesOf(snap);
  assert.deepEqual([a.state, a.startedAt, a.sessionId], ["needs", 5000, "aaaa1111-0000"]);
  assert.deepEqual([b.state, b.startedAt, b.sessionId], ["none", null, null]);
});

test("detailOf: only the detail field, one line, cut to 160 characters", () => {
  assert.equal(detailOf(JSON.stringify({ detail: "adding tests", intent: "not read", name: "x" })), "adding tests");
  assert.equal(detailOf(JSON.stringify({ detail: "  two\nlines\t here " })), "two lines here");
  assert.equal(detailOf(JSON.stringify({ detail: "x".repeat(500) })).length, DETAIL_MAX);
  assert.equal([...detailOf(JSON.stringify({ detail: "\u{1F600}".repeat(200) }))].length, DETAIL_MAX); // no half character
  for (const odd of ["", "not json", "[]", "null", JSON.stringify({ detail: 5 }), JSON.stringify({ detail: null }), JSON.stringify({}), undefined, null, 7]) {
    assert.equal(detailOf(odd), "");
  }
});

test("ageText: minutes, hours, days", () => {
  const now = 1000 * 60 * 60 * 24 * 10;
  const ago = (minutes) => ageText(now - minutes * 60000, now);
  assert.equal(ago(0), "now");
  assert.equal(ago(0.9), "now");
  assert.equal(ago(1), "1m");
  assert.equal(ago(12), "12m");
  assert.equal(ago(59.9), "59m");
  assert.equal(ago(60), "1h");
  assert.equal(ago(60 * 3 + 30), "3h");
  assert.equal(ago(60 * 24), "1d");
  assert.equal(ago(60 * 24 * 2 + 5), "2d");
  assert.equal(ageText(now + 5000, now), "now"); // a clock that is a little off
  for (const odd of [null, undefined, "5", NaN, 0, -3]) assert.equal(ageText(odd, now), "");
  assert.equal(ageText(5, NaN), "");
});

test("tokensText, percentOf, levelOf", () => {
  assert.equal(tokensText(0), "0");
  assert.equal(tokensText(850), "850");
  assert.equal(tokensText(68200), "68k");
  assert.equal(tokensText(999400), "999k");
  assert.equal(tokensText(999600), "1.0M");
  assert.equal(tokensText(1234567), "1.2M");
  for (const odd of [null, undefined, "5", NaN, -1]) assert.equal(tokensText(odd), "");
  assert.equal(percentOf(61.6), 62);
  assert.equal(percentOf(-4), 0);
  assert.equal(percentOf(250), 100);
  for (const odd of [null, undefined, "50", NaN, Infinity]) assert.equal(percentOf(odd), null);
  assert.deepEqual([100, 50, 49, 20, 19, 0].map(levelOf), ["ok", "ok", "mid", "mid", "low", "low"]);
});

test("safeId: only what can go into a path and an argument", () => {
  for (const ok of ["bbbb2222", "aaaa1111-0000-4000-8000-000000000000", "a.b_c-d"]) assert.equal(safeId(ok), true);
  for (const bad of ["", "../x", "a/b", "a\\b", "a..b", "-x", ".x", "a b", "x".repeat(200), null, 5, undefined]) assert.equal(safeId(bad), false);
});

test("placeLabel: the home folder reads as ~", () => {
  const homes = new Map([[null, "/srv/someone"], ["box", "D:\\people\\someone\\"]]);
  const at = (machine, cwd) => placeLabel({ shown: false, spaceName: "", machine, cwd }, homes);
  assert.equal(at(null, "/srv/someone"), "~");
  assert.equal(at(null, "/srv/someone/"), "~");
  assert.equal(at(null, "/srv/someone/web-app"), "web-app");
  assert.equal(at("box", "D:\\people\\someone"), "~");
  assert.equal(at("box", "/srv/someone"), "someone"); // another machine's home is not this one's
  assert.equal(at("far", "/srv/someone"), "someone"); // a machine whose home is not known
  assert.equal(placeLabel({ shown: false, spaceName: "", machine: null, cwd: "/srv/someone" }), "someone"); // no homes given
  assert.equal(placeLabel({ shown: true, spaceName: "infra", machine: null, cwd: "/srv/someone" }, homes), "infra");
});

test("currentEntry: the shown session of the terminal in front", () => {
  const entries = entriesOf();
  assert.equal(currentEntry(entries, "a1").name, "fix-login");
  assert.equal(currentEntry(entries, "a2").name, "add-tests");
  assert.equal(currentEntry(entries, "a5"), null); // a shell
  for (const odd of [null, undefined, "", 5]) assert.equal(currentEntry(entries, odd), null);
  assert.equal(currentEntry(null, "a1"), null);
});

const stated = [{ machine: null, error: null, parked: { 102: "bbbb2222", 104: "dddd4444" }, sessions: sessions.map((session, at) =>
  ({ ...session, state: ["needs", "working", "working", "needs", "failed", "done", "none"][at], startedAt: 1000 + at })) }];
const statusOutline = (rows) => rows.map((r) =>
  r.type === "group" ? `[${r.name} ${r.count}]` : r.type === "note" ? `(${r.text})` : `${r.entry.name}${r.entry.shown ? "" : "*"}`);

test("buildStatusRows: headings with counts, shown sessions first", () => {
  const rows = buildStatusRows(entriesOf(stated), stated);
  assert.deepEqual(statusOutline(rows), [
    "[Needs input 3]", "fix-login", "deploy-check", "nightly-report*",
    "[Working 2]", "add-tests", "api-refactor",
    "[Completed 1]", "docs-cleanup*",
    "[Other 1]", "elsewhere*",
  ]);
  assert.ok(rows.every((r) => r.type === "group" || r.depth === 0));
  assert.deepEqual(rows.filter((r) => r.type === "group").map((r) => r.key), ["needs", "working", "done", "none"]);
});

test("buildStatusRows: no empty heading, notes last, damaged input", () => {
  const only = [{ ...stated[0], sessions: stated[0].sessions.slice(1, 3) }, { machine: "box", error: "failed", sessions: [], parked: {} }];
  assert.deepEqual(statusOutline(buildStatusRows(entriesOf(only), only)),
    ["[Working 2]", "add-tests", "api-refactor", "(Could not list sessions on box)"]);
  assert.deepEqual(buildStatusRows([], []), []);
  assert.deepEqual(buildStatusRows(null, null), []);
  const odd = entriesOf(stated).map((e) => ({ ...e, state: "bogus" }));
  assert.deepEqual(buildStatusRows(odd, stated).filter((r) => r.type === "group").map((r) => [r.key, r.count]), [["none", 7]]);
});

test("guidesOf: the lines in front of each row", () => {
  const rows = buildRows(entriesOf(), tree, snapshot);
  const drawn = guidesOf(rows).map((marks, at) => `${marks.join("")}${outline([rows[at]])[0].trim()}`);
  assert.deepEqual(drawn, [
    "[projects]",
    "├[web]",
    "│├fix-login",
    "│└add-tests",
    "└api-refactor",
    "[ops]",
    "└deploy-check",
    `[${NO_FOLDER}]`,
    "├docs-cleanup*",
    "├elsewhere*",
    "└nightly-report*",
  ]);
});

test("guidesOf: a plain list has no lines; odd rows count as the top level", () => {
  const rows = buildRows(entriesOf(), undefined, snapshot);
  assert.ok(guidesOf(rows).every((marks) => marks.length === 0));
  assert.deepEqual(guidesOf([]), []);
  assert.deepEqual(guidesOf([{ depth: 0 }, { depth: 1 }, { depth: 2 }, { depth: 1 }, {}, null, { depth: -2 }, { depth: 1.5 }]),
    [[], ["├"], ["│", "└"], ["└"], [], [], [], []]);
});

test("buildRows: a note is a row of the top level", () => {
  const failed = [...snapshot, { machine: "box", error: "failed", sessions: [], parked: {} }];
  const rows = buildRows(entriesOf(failed), tree, failed);
  assert.equal(rows.at(-1).type, "note");
  assert.equal(rows.at(-1).depth, 0);
  assert.deepEqual(guidesOf(rows).at(-1), []);
});

// ---- a session stays under the folder it was last shown in ----

const KEY_ADD = "|bbbb2222-0000"; // add-tests
const left = [{ ...snapshot[0], parked: { 104: "dddd4444" } }]; // add-tests has left its terminal
const placesOf = (object) => new Map(Object.entries(object));
const treeWith = (children) => ({ ...tree, children: { ...tree.children, ...children } });

test("placeKey: the machine and the session id", () => {
  assert.equal(placeKey({ machine: null, sessionId: "aaaa1111-0000" }), "|aaaa1111-0000");
  assert.equal(placeKey({ machine: "box", sessionId: "aaaa1111-0000" }), "box|aaaa1111-0000");
  for (const bad of [null, {}, { sessionId: "" }, { sessionId: "a/b" }, { sessionId: 5 }]) assert.equal(placeKey(bad), null);
});

test("readPlaces and writePlaces: only well-formed places survive", () => {
  const places = placesOf({ [KEY_ADD]: { ref: "folder:f2", space: "s1" } });
  assert.deepEqual(readPlaces(writePlaces(places)), places);
  for (const bad of [null, undefined, "", "{", "[]", "5", '"x"']) assert.equal(readPlaces(bad).size, 0);
  const mixed = JSON.stringify({
    [KEY_ADD]: { ref: "folder:f2", space: "s1", extra: 1 },
    "no-bar": { ref: "folder:f2", space: "s1" },
    "|a": { ref: "space:s1", space: "s1" },
    "|b": { ref: "folder:", space: "s1" },
    "|c": { ref: "folder:f2", space: "" },
    "|d": { ref: "folder:f2" },
    "|e": "folder:f2",
    "|f": null,
  });
  assert.deepEqual(readPlaces(mixed), places);
  const many = {};
  for (let i = 0; i < PLACES_MAX + 3; i++) many[`|s${i}`] = { ref: "folder:f1", space: "s1" };
  const kept = readPlaces(JSON.stringify(many));
  assert.equal(kept.size, PLACES_MAX);
  assert.equal(kept.has("|s2"), false); // the oldest go
  assert.equal(kept.has("|s3"), true);
});

test("trackPlaces: a session shown under a folder is remembered, once", () => {
  const first = trackPlaces(entriesOf(), tree, new Map(), new Map(), 1000);
  assert.equal(first.changed, true);
  assert.deepEqual(Object.fromEntries(first.places), {
    "|aaaa1111-0000": { ref: "folder:f2", space: "s1" },
    [KEY_ADD]: { ref: "folder:f2", space: "s1" },
    "|cccc3333-0000": { ref: "folder:f1", space: "s2" },
    "|dddd4444-0000": { ref: "folder:f3", space: "s3" },
  });
  assert.equal(first.held.size, 0);
  const again = trackPlaces(entriesOf(), tree, first.places, first.seen, 2000);
  assert.equal(again.changed, false);
  assert.equal(again.places, first.places);
  // The space moved to another folder: the place follows.
  const moved = trackPlaces(entriesOf(), treeWith({ "folder:f2": [], "folder:f3": ["space:s3", "space:s1"] }), first.places, new Map(), 3000);
  assert.deepEqual(moved.places.get(KEY_ADD), { ref: "folder:f3", space: "s1" });
  assert.deepEqual(first.places.get(KEY_ADD), { ref: "folder:f2", space: "s1" }); // the input is not changed
});

test("stays: a session that left its terminal is listed right after its space's sessions", () => {
  const places = trackPlaces(entriesOf(), tree, new Map(), new Map(), 1000).places;
  const entries = entriesOf(left);
  assert.equal(byName(entries, "add-tests").shown, false);
  const { held, changed } = trackPlaces(entries, tree, places, new Map(), 2000);
  assert.equal(changed, false);
  assert.deepEqual([...held.keys()], [byName(entries, "add-tests").key]);
  assert.deepEqual(outline(buildRows(entries, tree, left, held)), [
    "[projects]",
    "  [web]",
    "    fix-login",
    "    add-tests*",
    "  api-refactor",
    "[ops]",
    "  deploy-check",
    `[${NO_FOLDER}]`,
    "  docs-cleanup*",
    "  elsewhere*",
    "  nightly-report*",
  ]);
  // Without `held` it is as before.
  const plain = outline(buildRows(entries, tree, left));
  assert.equal(plain.indexOf("  add-tests*") > plain.indexOf(`[${NO_FOLDER}]`), true);
});

test("stays: when the remembered space is no longer in the folder, after the folder's own sessions", () => {
  const entries = entriesOf(left);
  const at = (ref, space) => trackPlaces(entries, tree, placesOf({ [KEY_ADD]: { ref, space }, "|ffff6666-0000": { ref, space } }), new Map(), 0).held;
  assert.deepEqual(outline(buildRows(entries, tree, left, at("folder:f1", "s-closed"))).slice(0, 7), [
    "[projects]",
    "  [web]",
    "    fix-login",
    "  api-refactor",
    "  add-tests*",
    "  docs-cleanup*",
    "[ops]",
  ]);
  // Before a folder that follows the folder's own sessions; first when it has none.
  const turned = treeWith({ "folder:f1": ["space:s2", "folder:f2"] });
  assert.deepEqual(outline(buildRows(entries, turned, left, at("folder:f1", "s-closed"))).slice(0, 6), [
    "[projects]",
    "  api-refactor",
    "  add-tests*",
    "  docs-cleanup*",
    "  [web]",
    "    fix-login",
  ]);
  const bare = treeWith({ "folder:f1": ["folder:f2"] });
  assert.deepEqual(outline(buildRows(entries, bare, left, at("folder:f1", "s2"))).slice(0, 5), [
    "[projects]",
    "  add-tests*",
    "  docs-cleanup*",
    "  [web]",
    "    fix-login",
  ]);
  // A folder that held nothing else gets its heading.
  assert.deepEqual(outline(buildRows(entries, tree, left, at("folder:f4", "s-closed"))).slice(-6, -3), ["[empty]", "  add-tests*", "  docs-cleanup*"]);
});

test("the user took the space out of its folder: forgotten, No folder", () => {
  const places = trackPlaces(entriesOf(), tree, new Map(), new Map(), 1000).places;
  const out = treeWith({ root: [...tree.children.root, "space:s1"], "folder:f2": [] });
  const result = trackPlaces(entriesOf(), out, places, new Map(), 2000);
  assert.equal(result.changed, true);
  assert.equal(result.places.has(KEY_ADD), false);
  assert.equal(result.places.has("|aaaa1111-0000"), false);
  assert.equal(result.places.has("|cccc3333-0000"), true);
  assert.equal(result.held.size, 0);
  assert.equal(result.seen.size, 0);
  const rows = outline(buildRows(entriesOf(), out, snapshot, result.held));
  assert.deepEqual(rows.slice(rows.indexOf(`[${NO_FOLDER}]`), rows.indexOf(`[${NO_FOLDER}]`) + 3), [`[${NO_FOLDER}]`, "  fix-login", "  add-tests"]);
});

test("just opened in a new space outside every folder: held for a minute, then forgotten", () => {
  // add-tests was last shown in a space that is gone; now it is shown in s1, which is in no folder yet.
  const fresh = treeWith({ "folder:f2": [] });
  const places = placesOf({ [KEY_ADD]: { ref: "folder:f2", space: "s-old" } });
  const entries = entriesOf();
  const key = byName(entries, "add-tests").key;
  const first = trackPlaces(entries, fresh, places, new Map(), 5000);
  assert.deepEqual(first.places.get(KEY_ADD), { ref: "folder:f2", space: "s-old" }); // kept while it waits
  assert.deepEqual([...first.held.keys()], [key]);
  assert.deepEqual([...first.seen], [[`${KEY_ADD}\ns1`, 5000]]);
  const rows = outline(buildRows(entries, fresh, snapshot, first.held));
  assert.deepEqual(rows.slice(0, 4), ["[projects]", "  [web]", "    add-tests", "  api-refactor"]);
  assert.equal(rows.includes("  fix-login"), true); // its neighbour in s1 was never under a folder

  const later = trackPlaces(entries, fresh, places, first.seen, 5000 + SETTLE_MS - 1);
  assert.equal(later.held.has(key), true);
  assert.deepEqual([...later.seen], [[`${KEY_ADD}\ns1`, 5000]]); // the first time stays
  const over = trackPlaces(entries, fresh, places, later.seen, 5000 + SETTLE_MS);
  assert.equal(over.held.size, 0);
  assert.equal(over.places.has(KEY_ADD), false);
  assert.equal(over.seen.size, 0);

  // folders-status filed the space in time: the new place is remembered.
  const filed = trackPlaces(entries, tree, places, first.seen, 9000);
  assert.deepEqual(filed.places.get(KEY_ADD), { ref: "folder:f2", space: "s1" });
  assert.equal(filed.held.size, 0);
  assert.equal(filed.seen.size, 0);
});

test("the remembered folder is gone: No folder, as before", () => {
  const places = placesOf({ [KEY_ADD]: { ref: "folder:removed", space: "s1" } });
  const hidden = trackPlaces(entriesOf(left), tree, places, new Map(), 0);
  assert.equal(hidden.held.size, 0);
  const gone = outline(buildRows(entriesOf(left), tree, left, hidden.held));
  assert.equal(gone.indexOf("  add-tests*") > gone.indexOf(`[${NO_FOLDER}]`), true);
  // Shown in another space outside every folder: nothing to wait for.
  const shown = trackPlaces(entriesOf(), treeWith({ "folder:f2": [] }), placesOf({ [KEY_ADD]: { ref: "folder:removed", space: "s-old" } }), new Map(), 0);
  assert.equal(shown.held.size, 0);
  assert.equal(shown.places.has(KEY_ADD), false);
  // A held place whose folder the tree cannot reach is still listed once.
  const odd = new Map([[byName(entriesOf(left), "add-tests").key, { ref: "folder:removed", space: "s1" }]]);
  const rows = buildRows(entriesOf(left), tree, left, odd).filter((r) => r.type === "session");
  assert.equal(rows.filter((r) => r.entry.name === "add-tests").length, 1);
  assert.equal(rows.length, sessions.length);
});

test("trackPlaces: without folders, or with damaged input, nothing is remembered or forgotten", () => {
  const places = placesOf({ [KEY_ADD]: { ref: "folder:f2", space: "s1" } });
  for (const none of [null, undefined, {}, { folders: {} }, "x"]) {
    const result = trackPlaces(entriesOf(left), none, places, new Map(), 0);
    assert.equal(result.places, places);
    assert.equal(result.changed, false);
    assert.equal(result.held.size, 0);
  }
  assert.equal(trackPlaces(null, tree, null, null, 0).places.size, 0);
  assert.equal(trackPlaces([null, 5, { shown: true, space: "s1" }], tree, "x", "y", NaN).changed, false);
  // A session without a session id has no place.
  const anonymous = entriesOf().map((entry) => ({ ...entry, sessionId: null }));
  assert.equal(trackPlaces(anonymous, tree, new Map(), new Map(), 0).places.size, 0);
});

test("trackPlaces: at most PLACES_MAX places, the oldest go", () => {
  const full = new Map();
  for (let i = 0; i < PLACES_MAX; i++) full.set(`box|s${i}`, { ref: "folder:f1", space: "s1" });
  const result = trackPlaces(entriesOf(), tree, full, new Map(), 0);
  assert.equal(result.places.size, PLACES_MAX);
  assert.equal(result.places.has("box|s0"), false);
  assert.equal(result.places.has("box|s3"), false);
  assert.equal(result.places.has("box|s4"), true);
  assert.equal(result.places.has(KEY_ADD), true);
});

test("prunePlaces: a machine that answered forgets the sessions it no longer lists", () => {
  const places = placesOf({
    [KEY_ADD]: { ref: "folder:f2", space: "s1" },
    "|ended-0000": { ref: "folder:f2", space: "s1" },
    "box|ended-0000": { ref: "folder:f1", space: "box/s9" },
    "far|ended-0000": { ref: "folder:f1", space: "far/s9" },
  });
  const result = prunePlaces(places, [
    snapshot[0],
    { machine: "box", error: "failed", sessions: [], parked: {} }, // could not be asked: kept
  ]);
  assert.equal(result.changed, true);
  assert.deepEqual([...result.places.keys()], [KEY_ADD, "box|ended-0000", "far|ended-0000"]);
  assert.equal(places.size, 4); // the input is not changed
  const answered = prunePlaces(result.places, [snapshot[0], { machine: "box", error: null, sessions: [], parked: {} }]);
  assert.deepEqual([...answered.places.keys()], [KEY_ADD, "far|ended-0000"]);
  const same = prunePlaces(answered.places, snapshot);
  assert.equal(same.changed, false);
  assert.equal(same.places, answered.places);
  for (const bad of [null, "x", [null, 5, { machine: null }]]) assert.equal(prunePlaces(places, bad).changed, false);
});

test("machineAt: the machine a folder is under", () => {
  const remote = readTree({
    folders: { f1: { name: "projects" }, f2: { name: "far" }, f3: { name: "deep" } },
    children: { root: ["folder:f1", "machine:box"], "machine:box": ["folder:f2"], "folder:f2": ["folder:f3"] },
  });
  assert.equal(machineAt(remote, "folder:f1"), null);
  assert.equal(machineAt(remote, "folder:f2"), "box");
  assert.equal(machineAt(remote, "folder:f3"), "box");
  assert.equal(machineAt(remote, "folder:none"), null);
  assert.equal(machineAt(null, "folder:f1"), null);
});

test("pendingFor: what folders-status needs to file the new space, and when it is written", () => {
  const places = placesOf({ [KEY_ADD]: { ref: "folder:f2", space: "s1" } });
  const entry = byName(entriesOf(left), "add-tests");
  const ids = ["s1", "s2", "s3"];
  assert.deepEqual(pendingFor(entry, places, tree, null, ids, 1000),
    { ref: "folder:f2", machine: null, before: ["s1", "s2", "s3"], until: 1000 + 60000 });
  assert.deepEqual(pendingFor(entry, places, tree, undefined, [...ids, null, 5], 1000).before, ids);
  // No folders, no place, a folder that is gone.
  assert.equal(pendingFor(entry, places, null, null, ids, 1000), null);
  assert.equal(pendingFor(entry, places, { folders: {} }, null, ids, 1000), null);
  assert.equal(pendingFor(entry, new Map(), tree, null, ids, 1000), null);
  assert.equal(pendingFor(byName(entriesOf(left), "docs-cleanup"), places, tree, null, ids, 1000), null);
  assert.equal(pendingFor(entry, placesOf({ [KEY_ADD]: { ref: "folder:removed", space: "s1" } }), tree, null, ids, 1000), null);
  assert.equal(pendingFor({ ...entry, sessionId: null }, places, tree, null, ids, 1000), null);
  // One that still runs is left alone; one that ran out, or is no pending at all, is replaced.
  const other = { ref: "folder:f3", machine: null, before: [], until: 1000 };
  assert.equal(pendingFor(entry, places, tree, other, ids, 1000), null);
  assert.equal(pendingFor(entry, places, tree, other, ids, 1001).ref, "folder:f2");
  assert.equal(pendingFor(entry, places, tree, { until: 99999 }, ids, 1000).ref, "folder:f2");
  // The folder's machine must be the session's.
  assert.equal(pendingFor({ ...entry, machine: "box" }, placesOf({ [`box${KEY_ADD}`]: { ref: "folder:f2", space: "box/s1" } }), tree, null, ids, 1000), null);
  const remote = { folders: { f9: { name: "far" } }, children: { root: ["machine:box"], "machine:box": ["folder:f9"] } };
  assert.deepEqual(pendingFor({ ...entry, machine: "box" }, placesOf({ [`box${KEY_ADD}`]: { ref: "folder:f9", space: "box/s1" } }), remote, null, ["box/s1"], 1000),
    { ref: "folder:f9", machine: "box", before: ["box/s1"], until: 61000 });
  assert.equal(pendingFor(entry, placesOf({ [KEY_ADD]: { ref: "folder:f9", space: "s1" } }), remote, null, ids, 1000), null);
});
