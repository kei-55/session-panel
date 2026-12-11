// Checks for the two layouts and the two tab-row mods (session-panel-tabs, session-panel-tabs-classic).
// Run: node --test test/
//
// Some checks compare with Herdr's shipped files. Point HERDR_DEFAULTS at a
// copy of Herdr's defaults/ folder (https://github.com/herdrdev/herdr-app) to
// run them; without it they are skipped. The folders layout is compared with
// the folders-status layout it was made from when that project sits next to
// this one (../folders-status, or FOLDERS_STATUS); otherwise that is skipped too.

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { DEFAULT_SESSIONS_WIDTH, SETTLE_MS, initialWidthState, stepWidth, widthKind } from "../mods/session-panel-tabs/panel-width.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");
const layoutFile = name => JSON.parse(read("layouts", `${name}.json`));
const defaults = process.env.HERDR_DEFAULTS;
const upstream = defaults && existsSync(join(defaults, "layouts", "main.json")) ? defaults : null;
const needsUpstream = { skip: upstream ? false : "set HERDR_DEFAULTS to Herdr's defaults/ folder" };

const foldersDir = process.env.FOLDERS_STATUS ?? join(root, "..", "folders-status");
const foldersLayout = join(foldersDir, "layouts", "folders-status.json");
const needsFolders = { skip: existsSync(foldersLayout) ? false : "folders-status is not next to this project" };

// Each layout, the tab-row mod it uses, the shipped mod that one was copied from,
// and the other mods it refers to.
const LAYOUTS = ["session-panel", "session-panel-folders"];
const TABS = {
  "session-panel": { mod: "session-panel-tabs", from: "sheet-tabs", others: ["changes", "files", "session-panel", "sheet-pane", "sheet-side"] },
  "session-panel-folders": { mod: "session-panel-tabs-classic", from: "tabs", others: ["changes", "files", "folders-status", "pane", "session-panel", "workspace-chrome", "workspace-status"] },
};

function nodes(node, out = []) {
  out.push(node);
  for (const child of node.children ?? []) nodes(child, out);
  return out;
}
const find = (tree, id) => nodes(tree).find(node => node.id === id);

// Every mod name a layout refers to (blocks, pane headers, ...).
function mods(value, out = new Set()) {
  if (Array.isArray(value)) value.forEach(item => mods(item, out));
  else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (key === "mod" && typeof item === "string") out.add(item);
      else mods(item, out);
    }
  }
  return out;
}

// Paths at which two JSON values differ, e.g. "children.1.children.0.content.mod".
function diff(a, b, path = "", out = []) {
  if (a === b) return out;
  const object = v => v !== null && typeof v === "object";
  if (!object(a) || !object(b) || Array.isArray(a) !== Array.isArray(b)) { out.push(path); return out; }
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const next = path ? `${path}.${key}` : key;
    if (!(key in a) || !(key in b)) out.push(next);
    else diff(a[key], b[key], next, out);
  }
  return out;
}

// The path of the node with this id, in diff()'s notation.
function pathOf(tree, id, path = "") {
  if (tree.id === id) return path;
  for (const [i, child] of (tree.children ?? []).entries()) {
    const found = pathOf(child, id, path ? `${path}.children.${i}` : `children.${i}`);
    if (found !== null) return found;
  }
  return null;
}

test("only new layout names are added (never main or keys)", () => {
  const files = readdirSync(join(root, "layouts"));
  assert.deepEqual(files.sort(), LAYOUTS.map(name => `${name}.json`).sort());
  assert.ok(!files.some(file => /^main/.test(file)));
  assert.ok(!existsSync(join(root, "keys.json")));
});

for (const name of LAYOUTS) {
  test(`${name}: valid JSON with unique ids`, () => {
    const tree = layoutFile(name);
    assert.equal(tree.id, "root");
    const ids = nodes(tree).map(node => node.id);
    assert.ok(ids.every(id => typeof id === "string" && id), "every node has an id");
    assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], "no id twice");
    assert.ok(read("layouts", `${name}.json`).endsWith("}\n"));
  });

  test(`${name}: the panel stack has files, changes and sessions`, () => {
    const tree = layoutFile(name);
    const panel = find(tree, "panel"), body = find(tree, "panel-body");
    assert.equal(body.type, "stack");
    assert.equal(body.active, "files");
    assert.deepEqual(body.children.map(child => child.id), ["files", "changes", "sessions"]);
    assert.deepEqual(body.children[2], { id: "sessions", type: "block", content: { mod: "session-panel" } });
    assert.equal(body.children[0].content.mod, "files");
    assert.equal(body.children[1].content.mod, "changes");
    assert.ok(panel.children.includes(body), "panel-body is inside panel");
    assert.equal(panel.hidden, true, "the panel starts closed");
    assert.equal(typeof panel.size.px, "number");
    // The Sessions width must fit between the panel's limits, or the resize would not show.
    assert.ok(panel.min <= DEFAULT_SESSIONS_WIDTH && DEFAULT_SESSIONS_WIDTH <= panel.max);
    assert.ok(panel.min <= panel.size.px && panel.size.px <= panel.max);
  });

  test(`${name}: the tab row is ${TABS[name].mod}`, () => {
    const tabs = find(layoutFile(name), "tabs");
    assert.deepEqual(tabs.content, { mod: TABS[name].mod });
  });

  test(`${name}: refers to the expected mods`, () => {
    assert.deepEqual([...mods(layoutFile(name))].sort(), [TABS[name].mod, ...TABS[name].others].sort());
  });
}

// The three intended changes, as diff() paths in the layout a copy was made from.
const intended = base => [
  `${pathOf(base, "tabs")}.content.mod`,
  `${pathOf(base, "panel")}.min`,
  `${pathOf(base, "panel-body")}.children.2`,
].sort();

test("session-panel: differs from Herdr's main only where intended", needsUpstream, () => {
  const main = JSON.parse(readFileSync(join(upstream, "layouts", "main.json"), "utf8"));
  assert.deepEqual(diff(main, layoutFile("session-panel")).sort(), intended(main));
  assert.equal(find(main, "tabs").content.mod, "sheet-tabs", "main still uses the mod this one was copied from");
});

test("session-panel-folders: differs from the folders-status layout only where intended", needsFolders, () => {
  const base = JSON.parse(readFileSync(foldersLayout, "utf8"));
  assert.deepEqual(diff(base, layoutFile("session-panel-folders")).sort(), intended(base));
  assert.equal(find(base, "tabs").content.mod, "tabs", "that layout still uses the mod this one was copied from");
});

test("session-panel-folders: the sidebar is folders-status alone", () => {
  const tree = layoutFile("session-panel-folders");
  assert.deepEqual(find(tree, "spaces").content, { mod: "folders-status", props: { agentOrder: true } });
  assert.equal(find(tree, "agents"), undefined);
});

// ---- the tab-row mods ----

const modFiles = name => readdirSync(join(root, "mods", name));
const scripts = name => modFiles(name).filter(file => file.endsWith(".js"));

test("no mod folder besides the expected ones holds a tab row", () => {
  assert.deepEqual(readdirSync(join(root, "mods")).filter(name => name.startsWith("session-panel-tabs")).sort(), ["session-panel-tabs", "session-panel-tabs-classic"]);
});

test("mod.json", () => {
  assert.deepEqual(JSON.parse(read("mods", "session-panel-tabs", "mod.json")), { place: "none", title: "Tabs + Sessions" });
  assert.deepEqual(JSON.parse(read("mods", "session-panel-tabs-classic", "mod.json")), { place: "none", title: "Tabs + Sessions (classic)" });
});

test("both mods carry the same panel-width.js and sessions.svg, and import no other mod", () => {
  for (const file of ["panel-width.js", "sessions.svg"]) {
    assert.equal(read("mods", "session-panel-tabs-classic", file), read("mods", "session-panel-tabs", file), file);
  }
  for (const { mod } of Object.values(TABS)) {
    for (const file of scripts(mod)) {
      const froms = [...read("mods", mod, file).matchAll(/^import .* from "([^"]+)"/gm)].map(m => m[1]);
      for (const from of froms) {
        if (from.startsWith(".")) {
          assert.match(from, /^\.\/[\w-]+\.js$/, `${mod}/${file}: ${from} stays in its own folder`);
          assert.ok(existsSync(join(root, "mods", mod, from)), `${mod}/${file}: ${from} exists`);
        } else assert.ok(["herdr", "gpui-kit", "gpui-base"].includes(from), `${mod}/${file}: ${from}`);
      }
    }
  }
});

for (const { mod, from } of Object.values(TABS)) {
  const mainJs = read("mods", mod, "main.js");

  test(`${mod}: no self-reference to the original mod is left, and its assets match its code`, () => {
    for (const file of scripts(mod)) {
      const code = read("mods", mod, file).replace(/^\/\/.*$/gm, "");
      assert.ok(!code.includes(`mods/${from}/`), `${file}: asset path of the original`);
      assert.ok(!code.includes(`mod: "${from}"`), `${file}: overlay name of the original`);
    }
    // The svg files the code names under its own folder, with template parts spelled out.
    const named = new Set();
    for (const [, asset] of mainJs.matchAll(new RegExp("mods/" + mod + "/(.+?\\.svg)", "g"))) {
      if (asset.includes("${side}")) ["left", "right"].forEach(side => named.add(asset.replace("${side}", side)));
      else if (asset.includes("${")) ["win-restore", "win-max"].forEach(icon => named.add(`${icon}.svg`));
      else named.add(asset);
    }
    assert.ok(named.has("sessions.svg"));
    // Every named file is there, and no unused file is shipped.
    assert.deepEqual(modFiles(mod).filter(file => file.endsWith(".svg")).sort(), [...named].sort());
  });

  test(`${mod}: stays inside what a mod may use`, () => {
    for (const file of scripts(mod)) {
      const code = read("mods", mod, file).replace(/^\s*\/\/.*$/gm, "");
      for (const banned of ["fetch(", "setTimeout", "setInterval", "require(", "node:", "exec(", "readTextFile"]) {
        assert.ok(!code.includes(banned), `${file} uses ${banned}`);
      }
    }
  });

  test(`${mod}: the Sessions button and its wiring are there`, () => {
    assert.ok(mainJs.includes(`panelButton(SESSIONS, "Sessions", "mods/${mod}/sessions.svg")`));
    assert.match(mainJs, /this\.syncPanel\(space, panel, body, panels(, cx)?\)/);
    assert.match(mainJs, /this\.syncWidth\(panel, body, cx\)/);
    assert.match(mainJs, /run\("layout\.resize", \{ id: "panel", px: step\.resize \}\)/);
    // Files and Changes keep following the shared setting.
    assert.match(mainJs, /shared\("workspace\.panels"\) \?\? \["files", "changes"\]/);
    assert.match(mainJs, /enabled\.includes\("files"\), el => el\.child\(panelButton\("files"/);
    assert.match(mainJs, /enabled\.includes\("changes"\), el => el\.child\(panelButton\("changes"/);
    assert.match(read("mods", mod, "sessions.svg"), /^<svg [^>]*stroke="currentColor"/);
  });
}


test("the copy differs from Herdr's sheet-tabs only where marked", needsUpstream, () => {
  const TABS_MOD = "session-panel-tabs", mainJs = read("mods", TABS_MOD, "main.js");
  const from = join(upstream, "mods", "sheet-tabs");
  const rewrite = text => text.replaceAll("mods/sheet-tabs/", "mods/session-panel-tabs/").replaceAll('mod: "sheet-tabs"', 'mod: "session-panel-tabs"');
  const body = text => text.replace(/^(\/\/.*\n)+/, "");
  assert.equal(body(read("mods", TABS_MOD, "sidebar.js")), readFileSync(join(from, "sidebar.js"), "utf8"));
  for (const file of ["foot-left.svg", "foot-right.svg"]) {
    assert.equal(read("mods", TABS_MOD, file), readFileSync(join(from, file), "utf8"), file);
  }
  const ours = new Set(mainJs.replaceAll("/* session-panel: path */ ", "").replaceAll(" /* session-panel: name */", "").split("\n"));
  const gone = rewrite(readFileSync(join(from, "main.js"), "utf8")).split("\n").filter(line => !ours.has(line));
  assert.deepEqual(gone.map(line => line.trim().slice(0, 24)), [
    "const panelWidths = (ena",
    "const iconWidths = enabl",
    "this.syncPanel(space, pa",
  ]);
  // Every function the copy imports from "herdr" is declared in the shipped types.
  const types = readFileSync(join(upstream, "herdr.d.ts"), "utf8");
  for (const file of ["main.js", "sidebar.js"]) {
    const names = read("mods", TABS_MOD, file).match(/import \{([^}]+)\} from "herdr"/)[1].split(",").map(s => s.trim());
    for (const name of names) assert.match(types, new RegExp(`export function ${name}\\b`), `herdr.${name}`);
  }
});

test("the classic copy differs from Herdr's tabs only where marked", needsUpstream, () => {
  const mod = "session-panel-tabs-classic", from = join(upstream, "mods", "tabs");
  for (const file of ["win-close.svg", "win-max.svg", "win-min.svg", "win-restore.svg"]) {
    assert.equal(read("mods", mod, file), readFileSync(join(from, file), "utf8"), file);
  }
  const ours = new Set(read("mods", mod, "main.js").split("\n"));
  const gone = readFileSync(join(from, "main.js"), "utf8").replaceAll("mods/tabs/", `mods/${mod}/`).split("\n").filter(line => !ours.has(line));
  assert.deepEqual(gone.map(line => line.trim().slice(0, 24)), [
    "import { spaces, panes, ",
    "render() {",
    "this.syncPanel(space, pa",
  ]);
  const types = readFileSync(join(upstream, "herdr.d.ts"), "utf8");
  const names = read("mods", mod, "main.js").match(/import \{([^}]+)\} from "herdr"/)[1].split(",").map(s => s.trim());
  for (const name of names) assert.match(types, new RegExp(`export function ${name}\\b`), `herdr.${name}`);
});

// ---- panel widths (panel-width.js) ----

// Plays renders: each step is [shown, px, ms since start]; returns what was asked for.
function play(steps, saved = {}, state = initialWidthState()) {
  const resizes = [];
  for (const [shown, px, at] of steps) {
    const step = stepWidth(state, saved, shown, px, at);
    ({ state, saved } = step);
    if (step.resize !== null) resizes.push(step.resize);
  }
  return { state, saved, resizes };
}

test("widthKind", () => {
  assert.equal(widthKind("sessions"), "sessions");
  assert.equal(widthKind("files"), "other");
  assert.equal(widthKind("changes"), "other");
  assert.equal(widthKind(null), null);
});

test("first Sessions click narrows the panel once and remembers the old width", () => {
  const { saved, resizes, state } = play([
    [null, 368, 0],
    ["sessions", 368, 10],
    ["sessions", 368, 20], // not landed yet
    ["sessions", 240, 30],
    ["sessions", 240, 40],
  ]);
  assert.deepEqual(resizes, [DEFAULT_SESSIONS_WIDTH]);
  assert.deepEqual(saved, { other: 368, sessions: 240 });
  assert.deepEqual(state, { kind: "sessions", pending: null });
});

test("back to Files restores its width; Sessions again restores the narrow one", () => {
  const { saved, resizes } = play([
    [null, 368, 0], ["sessions", 368, 10], ["sessions", 240, 20],
    ["files", 240, 30], ["files", 368, 40],
    ["changes", 368, 50], // same kind: nothing
    ["sessions", 368, 60], ["sessions", 240, 70],
  ]);
  assert.deepEqual(resizes, [240, 368, 240]);
  assert.deepEqual(saved, { other: 368, sessions: 240 });
});

test("a dragged width is remembered for its kind", () => {
  const { saved, resizes } = play([
    [null, 368, 0], ["sessions", 368, 10], ["sessions", 240, 20],
    ["sessions", 251, 30], ["sessions", 300, 40], // drag
    ["files", 300, 50], ["files", 368, 60],
    ["files", 420, 70], // drag
    [null, 420, 80],
    ["sessions", 420, 90], ["sessions", 300, 100],
    ["changes", 300, 110],
  ]);
  assert.deepEqual(resizes, [240, 368, 300, 420]);
  assert.deepEqual(saved, { other: 420, sessions: 300 });
});

test("a panel already open at start keeps the layout's width", () => {
  assert.deepEqual(play([["files", 400, 0], ["files", 400, 10]]).resizes, []);
  assert.deepEqual(play([["files", 400, 0]], { other: 368, sessions: 240 }).saved, { other: 400, sessions: 240 });
  assert.deepEqual(play([["sessions", 260, 0]], { other: 368, sessions: 240 }).resizes, []);
  // Sessions open at start with nothing remembered: treat it as the first click.
  assert.deepEqual(play([["sessions", 368, 0], ["sessions", 240, 10]]).resizes, [240]);
});

test("after a restart with the panel closed, the next panel gets its width", () => {
  const saved = { other: 368, sessions: 240 };
  assert.deepEqual(play([[null, 240, 0], ["files", 240, 10], ["files", 368, 20]], saved).resizes, [368]);
  assert.deepEqual(play([[null, 240, 0], ["sessions", 240, 10]], saved).resizes, []);
});

test("a width that never arrives does not cause a resize loop", () => {
  const steps = [[null, 368, 0], ["sessions", 368, 10]];
  for (let at = 20; at < SETTLE_MS * 5; at += 50) steps.push(["sessions", 368, at]);
  const { saved, resizes, state } = play(steps);
  assert.deepEqual(resizes, [240]);
  assert.equal(state.pending, null);
  // What is there is taken as the choice, so nothing is asked again later either.
  assert.equal(saved.sessions, 368);
  assert.deepEqual(play([["sessions", 368, 0], ["sessions", 368, 10]], saved, state).resizes, []);
});

test("a quick switch while a resize is pending does not record a half-way width", () => {
  const { saved, resizes } = play([
    [null, 368, 0], ["sessions", 368, 10],
    ["files", 368, 20], // back before 240 landed
    ["files", 368, 30],
  ]);
  // The second request makes sure the first one, still on its way, does not win.
  assert.deepEqual(resizes, [240, 368]);
  assert.equal(saved.other, 368);
  assert.equal(saved.sessions, undefined);
});

test("unknown widths and a closed panel change nothing", () => {
  const start = initialWidthState(), saved = {};
  assert.deepEqual(stepWidth(start, saved, "sessions", undefined, 0), { state: start, saved, resize: null });
  const closed = stepWidth(start, saved, null, 368, 0);
  assert.equal(closed.saved, saved);
  assert.equal(closed.resize, null);
  const again = stepWidth(closed.state, saved, null, 368, 10);
  assert.equal(again.state, closed.state);
});
