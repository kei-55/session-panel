// Run: npm test   (node --test, no dependencies). All names and numbers here are made up.
// Runs tools/statusline-bridge.mjs for real, writing into a temporary folder.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, utimesSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseBridge } from "../mods/session-panel/usage.js";

const BRIDGE = fileURLToPath(new URL("../tools/statusline-bridge.mjs", import.meta.url));
const ID = "aaaa1111-2222-3333-4444-555566667777";

// What Claude Code sends, shaped as in the status line documentation.
function statusInput(change = {}) {
  return {
    cwd: "/work/project-a",
    session_id: ID,
    session_name: "fix-login",
    transcript_path: "/work/transcripts/made-up.jsonl",
    model: { id: "made-up-model-id", display_name: "Fable" },
    workspace: { current_dir: "/work/project-a", project_dir: "/work/project-a" },
    cost: { total_cost_usd: 1.5, total_duration_ms: 60000 },
    context_window: {
      total_input_tokens: 64000, total_output_tokens: 900, context_window_size: 200000,
      used_percentage: 40, remaining_percentage: 60,
      current_usage: { input_tokens: 1000, output_tokens: 900, cache_creation_input_tokens: 3000, cache_read_input_tokens: 60000 },
    },
    rate_limits: { five_hour: { used_percentage: 25.2, resets_at: 1900000000 }, seven_day: { used_percentage: 70, resets_at: 1900400000 } },
    ...change,
  };
}

function run(dir, input, args = []) {
  return spawnSync(process.execPath, [BRIDGE, ...args], {
    input: typeof input === "string" ? input : JSON.stringify(input),
    env: { ...process.env, SESSION_PANEL_DIR: dir },
    encoding: "utf8",
    timeout: 20000,
  });
}

function withDir(body) {
  const dir = mkdtempSync(join(tmpdir(), "session-panel-test-"));
  try { return body(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("writes the session's file with only the kept fields", () => withDir((dir) => {
  const result = run(dir, statusInput());
  assert.equal(result.status, 0);
  const text = readFileSync(join(dir, `${ID}.json`), "utf8");
  const file = JSON.parse(text);
  assert.deepEqual(Object.keys(file).sort(), ["at", "context", "model", "rate_limits", "session_id", "v"]);
  assert.deepEqual(file.context, { used_percentage: 40, remaining_percentage: 60, window_size: 200000, input_tokens: 64000, output_tokens: 900 });
  assert.deepEqual(file.rate_limits.five_hour, { used_percentage: 25.2, resets_at: 1900000000 });
  for (const leaked of ["project-a", "transcript", "fix-login", "made-up-model-id", "cost"]) assert.equal(text.includes(leaked), false, leaked);
  assert.equal(readdirSync(dir).some((name) => name.endsWith(".tmp")), false);
  if (process.platform !== "win32") assert.equal(statSync(join(dir, `${ID}.json`)).mode & 0o777, 0o600);
}));

test("the file reads back through parseBridge", () => withDir((dir) => {
  run(dir, statusInput());
  const got = parseBridge(readFileSync(join(dir, `${ID}.json`), "utf8"), 1800000000000);
  assert.equal(got.sessionId, ID);
  assert.equal(got.model, "Fable");
  assert.equal(got.leftPercent, 60);
  assert.equal(got.leftTokens, 96000);
  assert.deepEqual(got.rows.map((r) => [r.key, r.leftPercent, r.resetsAt]), [["five_hour", 75, 1900000000000], ["week", 30, 1900400000000]]);
}));

test("with no command it prints a short line of its own", () => withDir((dir) => {
  assert.equal(run(dir, statusInput()).stdout, "Fable | context 60% left\n");
}));

test("null and missing fields are fine", () => withDir((dir) => {
  const result = run(dir, statusInput({ context_window: { context_window_size: 200000, used_percentage: null, remaining_percentage: null, current_usage: null }, rate_limits: undefined }));
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "Fable\n");
  const got = parseBridge(readFileSync(join(dir, `${ID}.json`), "utf8"));
  assert.equal(got.leftPercent, null);
  assert.equal(got.windowSize, 200000);
  assert.deepEqual(got.rows, []);
}));

test("the wrapped command gets the same stdin, and its output and exit code pass through", () => withDir((dir) => {
  const echo = "process.stdin.setEncoding('utf8');let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);console.log('mine:'+j.model.display_name+':'+j.cwd);process.exit(Number(process.argv[1]||0))})";
  const ok = run(dir, statusInput(), ["--", process.execPath, "-e", echo]);
  assert.equal(ok.stdout, "mine:Fable:/work/project-a\n");
  assert.equal(ok.status, 0);
  assert.equal(existsSync(join(dir, `${ID}.json`)), true);
  const failing = run(dir, statusInput(), ["--", process.execPath, "-e", echo, "3"]);
  assert.equal(failing.status, 3);
}));

test("a single argument after -- runs as a shell command line", () => withDir((dir) => {
  const result = run(dir, statusInput(), ["--", `"${process.execPath}" -e "console.log('from shell')"`]);
  assert.equal(result.stdout.trim(), "from shell");
  assert.equal(result.status, 0);
}));

test("input that is not JSON, or has no safe id, writes nothing and still runs the command", () => withDir((dir) => {
  for (const input of ["", "not json", statusInput({ session_id: "../outside" }), statusInput({ session_id: undefined })]) {
    const result = run(dir, input, ["--", process.execPath, "-e", "console.log('still here')"]);
    assert.equal(result.stdout, "still here\n");
    assert.equal(result.status, 0);
  }
  assert.deepEqual(readdirSync(dir).filter((name) => name.endsWith(".json")), []);
  assert.equal(run(dir, "not json").stdout, "");
}));

test("a folder that cannot be written does not break the status line", () => withDir((dir) => {
  const blocked = join(dir, "a-file");
  writeFileSync(blocked, "x");
  const result = run(join(blocked, "below"), statusInput(), ["--", process.execPath, "-e", "console.log('still here')"]);
  assert.equal(result.stdout, "still here\n");
  assert.equal(result.status, 0);
}));

test("a command that cannot start gives a non-zero exit, with the file still written", () => withDir((dir) => {
  const result = run(dir, statusInput(), ["--", join(dir, "no-such-program"), "x"]);
  assert.notEqual(result.status, 0);
  assert.equal(existsSync(join(dir, `${ID}.json`)), true);
}));

test("files older than seven days are removed; newer ones and other files stay", () => withDir((dir) => {
  const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  const recent = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  const make = (name, when) => { writeFileSync(join(dir, name), "{}"); utimesSync(join(dir, name), when, when); };
  make("old-session.json", old);
  make("old-session.json.123.tmp", old);
  make("recent-session.json", recent);
  make("notes.txt", old);
  run(dir, statusInput());
  assert.deepEqual(readdirSync(dir).sort(), [".swept", `${ID}.json`, "notes.txt", "recent-session.json"].sort());

  // within the hour, the sweep does not run again
  make("old-again.json", old);
  run(dir, statusInput());
  assert.equal(existsSync(join(dir, "old-again.json")), true);
}));
