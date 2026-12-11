#!/usr/bin/env node
// statusline-bridge: lets the session-panel mod show how much context a
// Claude Code session has left.
//
// Claude Code hands its status line command a JSON document on stdin
// (https://code.claude.com/docs/en/statusline). This script copies a few
// numbers from it into ~/.claude/session-panel/<session_id>.json, then runs
// your own status line command, if you name one after `--`, with the same
// stdin, so your status line looks exactly as before.
//
//   node statusline-bridge.mjs                      prints a short line itself
//   node statusline-bridge.mjs -- <command> [args]  runs your command instead
//   node statusline-bridge.mjs -- "<command line>"  one argument: run in a shell
//
// Kept: session_id, model.display_name, the numbers of context_window, and
// the 5-hour / 7-day numbers of rate_limits. Nothing else: no folder names, no
// transcript path, no cost. The transcript is never opened. Nothing is sent
// anywhere. Node's standard library only.
//
// SESSION_PANEL_DIR overrides the folder (used by the tests).
// Whatever goes wrong while saving, the status line still shows.

import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, renameSync, readdirSync, statSync, unlinkSync, utimesSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const SAFE_ID = /^[0-9A-Za-z_-]{1,64}$/;
const KEEP_MS = 7 * 24 * 60 * 60 * 1000; // files older than this are removed
const SWEEP_EVERY_MS = 60 * 60 * 1000;
const SWEEP_MARK = ".swept";

function num(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function windowOf(part) {
  if (!part || typeof part !== "object") return null;
  const used = num(part.used_percentage);
  return used === null ? null : { used_percentage: used, resets_at: num(part.resets_at) };
}

// The few fields kept, from the status line JSON. Null without a usable id.
function pick(input, now) {
  if (!input || typeof input !== "object") return null;
  const id = input.session_id;
  if (typeof id !== "string" || !SAFE_ID.test(id)) return null;
  const context = input.context_window && typeof input.context_window === "object" ? input.context_window : {};
  const limits = input.rate_limits && typeof input.rate_limits === "object" ? input.rate_limits : {};
  const name = input.model && typeof input.model === "object" ? input.model.display_name : null;
  return {
    v: 1,
    session_id: id,
    at: now,
    model: typeof name === "string" ? name.slice(0, 40) : null,
    context: {
      used_percentage: num(context.used_percentage),
      remaining_percentage: num(context.remaining_percentage),
      window_size: num(context.context_window_size),
      input_tokens: num(context.total_input_tokens),
      output_tokens: num(context.total_output_tokens),
    },
    rate_limits: {
      five_hour: windowOf(limits.five_hour),
      seven_day: windowOf(limits.seven_day),
    },
  };
}

// Removes this script's own old files, at most once an hour.
function sweep(dir, now) {
  const mark = join(dir, SWEEP_MARK);
  try {
    if (now - statSync(mark).mtimeMs < SWEEP_EVERY_MS) return;
  } catch { /* no mark yet */ }
  try {
    writeFileSync(mark, "", { mode: 0o600 });
    utimesSync(mark, new Date(now), new Date(now));
  } catch { return; }
  for (const name of readdirSync(dir)) {
    if (!/^[0-9A-Za-z_-]{1,64}\.json(\.\d+\.tmp)?$/.test(name)) continue;
    try {
      const file = join(dir, name);
      if (now - statSync(file).mtimeMs > KEEP_MS) unlinkSync(file);
    } catch { /* gone already, or not ours to remove */ }
  }
}

function save(record) {
  const dir = process.env.SESSION_PANEL_DIR || join(homedir(), ".claude", "session-panel");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `${record.session_id}.json`);
  const temp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, JSON.stringify(record), { mode: 0o600 });
    renameSync(temp, file);
  } catch (error) {
    try { unlinkSync(temp); } catch { /* nothing left behind */ }
    throw error;
  }
  sweep(dir, record.at);
}

function readStdin() {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve(Buffer.alloc(0));
    const chunks = [];
    process.stdin.on("data", (chunk) => chunks.push(chunk));
    process.stdin.on("end", () => resolve(Buffer.concat(chunks)));
    process.stdin.on("error", () => resolve(Buffer.concat(chunks)));
  });
}

// Runs the wrapped command with the same stdin; its output goes straight
// through, and its exit code becomes ours.
function runWrapped(command, input) {
  return new Promise((resolve) => {
    let child;
    try {
      child = command.length === 1
        ? spawn(command[0], { shell: true, stdio: ["pipe", "inherit", "inherit"] })
        : spawn(command[0], command.slice(1), { stdio: ["pipe", "inherit", "inherit"] });
    } catch {
      return resolve(127);
    }
    child.on("error", () => resolve(127));
    child.on("close", (code) => resolve(code ?? 1));
    child.stdin.on("error", () => { /* the command did not read its input */ });
    child.stdin.end(input);
  });
}

// The line printed when no command is wrapped.
function ownLine(record) {
  if (!record) return "";
  const context = record.context;
  const left = context.remaining_percentage ?? (context.used_percentage === null ? null : 100 - context.used_percentage);
  const parts = [];
  if (record.model) parts.push(record.model);
  if (left !== null) parts.push(`context ${Math.round(Math.min(100, Math.max(0, left)))}% left`);
  return parts.join(" | ");
}

async function main() {
  const split = process.argv.indexOf("--", 2);
  const command = split === -1 ? [] : process.argv.slice(split + 1);
  const input = await readStdin();

  let record = null;
  try {
    record = pick(JSON.parse(input.toString("utf8")), Date.now());
    if (record) save(record);
  } catch { /* saving is a side job: never let it break the status line */ }

  if (command.length > 0) {
    process.exitCode = await runWrapped(command, input);
    return;
  }
  const line = ownLine(record);
  if (line) process.stdout.write(`${line}\n`);
}

main().catch(() => { /* stay quiet: an error here must not blank the status line with noise */ });
