// Run: npm test   (node --test, no dependencies). All names and numbers here are made up.
import test from "node:test";
import assert from "node:assert/strict";
import { parseCachedUsage, parseBridge, untilText, tokensText, safeSessionId, usageRows } from "../mods/session-panel/usage.js";

const NOW = Date.parse("2030-01-10T12:00:00Z");
const iso = (minutesFromNow) => new Date(NOW + minutesFromNow * 60000).toISOString();

// The shape of the cache, with made-up values. Fields the mod does not use
// are here to show they are ignored.
function cacheFile(change = (usage) => usage) {
  const utilization = change({
    five_hour: { utilization: 38, utilization_precise: 38.4, resets_at: iso(130), used_dollars: null, remaining_dollars: null },
    seven_day: { utilization: 61, utilization_precise: 60.6, resets_at: iso(4 * 24 * 60 + 30) },
    seven_day_opus: null,
    limits: [
      { kind: "session", group: "session", percent: 38, severity: "normal", resets_at: iso(130), scope: null, is_active: true },
      { kind: "weekly_all", group: "weekly", percent: 61, severity: "normal", resets_at: iso(4 * 24 * 60 + 30), scope: null, is_active: false },
      { kind: "weekly_scoped", group: "weekly", percent: 12.5, severity: "normal", resets_at: iso(2 * 24 * 60),
        scope: { model: { id: null, display_name: "Fable" }, surface: null }, is_active: false },
    ],
    meter: { show_from: 50, warning: 75, critical: 90 },
  });
  return JSON.stringify({
    someSetting: true,
    projects: { "~/project-a": { note: "not read" } },
    cachedUsageUtilization: { fetchedAtMs: NOW - 60000, accountUuid: "not-a-real-id", utilization },
  });
}

test("parseCachedUsage: used percent becomes percent left, three rows in order", () => {
  const got = parseCachedUsage(cacheFile(), NOW);
  assert.equal(got.fetchedAt, NOW - 60000);
  assert.deepEqual(got.rows.map((r) => [r.key, r.label, r.leftPercent]), [
    ["five_hour", "5h", 62],
    ["week", "Week", 39],
    ["week:Fable", "Fable wk", 88],
  ]);
  assert.equal(got.rows[0].resetsAt, NOW + 130 * 60000);
  assert.equal(got.rows.every((r) => r.reset === false), true);
});

test("parseCachedUsage: nothing but the listed fields comes out", () => {
  const got = parseCachedUsage(cacheFile(), NOW);
  assert.deepEqual(Object.keys(got).sort(), ["fetchedAt", "rows"]);
  for (const r of got.rows) assert.deepEqual(Object.keys(r).sort(), ["key", "label", "leftPercent", "reset", "resetsAt"]);
  assert.equal(JSON.stringify(got).includes("not-a-real-id"), false);
});

test("parseCachedUsage: a window whose reset time has passed reads as full", () => {
  const got = parseCachedUsage(cacheFile((u) => ({ ...u, five_hour: { utilization: 97, resets_at: iso(-5) } })), NOW);
  assert.deepEqual(got.rows[0], { key: "five_hour", label: "5h", leftPercent: 100, resetsAt: null, reset: true });
  assert.equal(got.rows[1].leftPercent, 39);
});

test("parseCachedUsage: missing or null parts drop only their own row", () => {
  const noWeek = parseCachedUsage(cacheFile((u) => ({ ...u, seven_day: null })), NOW);
  assert.deepEqual(noWeek.rows.map((r) => r.key), ["five_hour", "week:Fable"]);
  const noLimits = parseCachedUsage(cacheFile((u) => ({ ...u, limits: undefined })), NOW);
  assert.deepEqual(noLimits.rows.map((r) => r.key), ["five_hour", "week"]);
  const oddLimits = parseCachedUsage(cacheFile((u) => ({ ...u, limits: [null, 3, { kind: "weekly_scoped" }, { kind: "weekly_scoped", percent: "x", scope: { model: { display_name: "Fable" } } }] })), NOW);
  assert.deepEqual(oddLimits.rows.map((r) => r.key), ["five_hour", "week"]);
});

test("parseCachedUsage: falls back to the precise number, clamps, tolerates a missing reset time", () => {
  const got = parseCachedUsage(cacheFile((u) => ({
    ...u,
    five_hour: { utilization: null, utilization_precise: 10.4 },
    seven_day: { utilization: 140, resets_at: "not a date" },
  })), NOW);
  assert.deepEqual(got.rows[0], { key: "five_hour", label: "5h", leftPercent: 90, resetsAt: null, reset: false });
  assert.equal(got.rows[1].leftPercent, 0);
  assert.equal(got.rows[1].resetsAt, null);
});

test("parseCachedUsage: two scoped limits with the same model name give one row", () => {
  const got = parseCachedUsage(cacheFile((u) => ({ ...u, limits: [...u.limits, { ...u.limits[2], percent: 99 }] })), NOW);
  assert.deepEqual(got.rows.filter((r) => r.key.startsWith("week:")).map((r) => r.leftPercent), [88]);
});

test("parseCachedUsage: null for anything that is not a usable cache", () => {
  for (const bad of [null, undefined, "", "{", "[]", "{}", JSON.stringify({ cachedUsageUtilization: null }),
    JSON.stringify({ cachedUsageUtilization: { fetchedAtMs: 1, utilization: {} } }),
    JSON.stringify({ cachedUsageUtilization: { utilization: [] } }), 42]) {
    assert.equal(parseCachedUsage(bad, NOW), null);
  }
});

// ---- bridge file ----

function bridgeFile(change = {}) {
  return JSON.stringify({
    v: 1,
    session_id: "aaaa1111-2222-3333-4444-555566667777",
    at: NOW - 5000,
    model: "Fable",
    context: { used_percentage: 40, remaining_percentage: 60, window_size: 200000, input_tokens: 64000, output_tokens: 900 },
    rate_limits: { five_hour: { used_percentage: 25.2, resets_at: (NOW + 90 * 60000) / 1000 }, seven_day: null },
    ...change,
  });
}

test("parseBridge: percent left, and tokens left on the same scale", () => {
  const got = parseBridge(bridgeFile(), NOW);
  assert.equal(got.sessionId, "aaaa1111-2222-3333-4444-555566667777");
  assert.equal(got.at, NOW - 5000);
  assert.equal(got.model, "Fable");
  assert.equal(got.leftPercent, 60);
  assert.equal(got.leftTokens, 96000); // 64000 tokens are 40% -> 60% is 96000
  assert.equal(got.windowSize, 200000);
  assert.deepEqual(got.rows, [{ key: "five_hour", label: "5h", leftPercent: 75, resetsAt: NOW + 90 * 60000, reset: false }]);
});

test("parseBridge: early in a session the numbers are null, not zero", () => {
  const got = parseBridge(bridgeFile({ context: { used_percentage: null, remaining_percentage: null, window_size: 200000, input_tokens: 0 }, rate_limits: null }));
  assert.equal(got.leftPercent, null);
  assert.equal(got.leftTokens, null);
  assert.equal(got.windowSize, 200000);
  assert.deepEqual(got.rows, []);
});

test("parseBridge: small use counts tokens from the window size, never more than the window has", () => {
  const low = parseBridge(bridgeFile({ context: { used_percentage: 2, remaining_percentage: 98, window_size: 200000, input_tokens: 4000 } }));
  assert.equal(low.leftTokens, 196000);
  const capped = parseBridge(bridgeFile({ context: { used_percentage: 10, remaining_percentage: 90, window_size: 100000, input_tokens: 60000 } }));
  assert.equal(capped.leftTokens, 40000);
  const onlyUsed = parseBridge(bridgeFile({ context: { used_percentage: 30 } }));
  assert.equal(onlyUsed.leftPercent, 70);
  assert.equal(onlyUsed.leftTokens, null);
  assert.equal(onlyUsed.windowSize, null);
});

test("parseBridge: missing parts and odd values do not throw", () => {
  const bare = parseBridge(JSON.stringify({ session_id: "fix-login" }));
  assert.deepEqual(bare, { sessionId: "fix-login", at: null, model: null, leftPercent: null, leftTokens: null, windowSize: null, rows: [] });
  const odd = parseBridge(bridgeFile({ model: 7, context: "x", rate_limits: [], at: "soon" }));
  assert.equal(odd.model, null);
  assert.equal(odd.leftPercent, null);
  assert.equal(odd.at, null);
});

test("parseBridge: null without a safe session id, or for text that is not JSON", () => {
  for (const bad of [null, "", "nope", "[]", "{}", JSON.stringify({ session_id: "../x" }), JSON.stringify({ session_id: 5 }), JSON.stringify({ session_id: "a b" })]) {
    assert.equal(parseBridge(bad), null);
  }
});

// ---- small text helpers ----

test("untilText", () => {
  const at = (minutes) => NOW + minutes * 60000;
  assert.equal(untilText(at(130), NOW), "2h10m");
  assert.equal(untilText(at(120), NOW), "2h");
  assert.equal(untilText(at(125), NOW), "2h05m");
  assert.equal(untilText(at(12), NOW), "12m");
  assert.equal(untilText(NOW + 20000, NOW), "1m");
  assert.equal(untilText(at(59.5), NOW), "1h");
  assert.equal(untilText(at(4 * 24 * 60 + 300), NOW), "4d");
  assert.equal(untilText(at(24 * 60), NOW), "1d");
  assert.equal(untilText(at(-1), NOW), "");
  assert.equal(untilText(NOW, NOW), "");
  assert.equal(untilText(null, NOW), "");
  assert.equal(untilText(at(5), undefined), "");
});

test("tokensText", () => {
  assert.equal(tokensText(950), "950");
  assert.equal(tokensText(12400), "12k");
  assert.equal(tokensText(96000), "96k");
  assert.equal(tokensText(999600), "1M");
  assert.equal(tokensText(1240000), "1.2M");
  assert.equal(tokensText(null), "");
  assert.equal(tokensText(-1), "");
});

test("safeSessionId", () => {
  assert.equal(safeSessionId("aaaa1111-2222-3333-4444-555566667777"), true);
  for (const bad of ["", "../etc", "a/b", "a\\b", "a.json", null, 12, "x".repeat(65)]) assert.equal(safeSessionId(bad), false);
});

test("usageRows: the newer source wins per window; scoped weeks come from the cache", () => {
  const cached = parseCachedUsage(cacheFile(), NOW); // taken one minute ago
  const fresh = parseBridge(bridgeFile(), NOW); // taken five seconds ago, has 5h only
  assert.deepEqual(usageRows(cached, fresh).map((r) => [r.key, r.leftPercent, r.at]), [
    ["five_hour", 75, NOW - 5000],
    ["week", 39, NOW - 60000],
    ["week:Fable", 88, NOW - 60000],
  ]);
  const old = parseBridge(bridgeFile({ at: NOW - 3600000 }), NOW);
  assert.equal(usageRows(cached, old)[0].leftPercent, 62);
  assert.deepEqual(usageRows(null, fresh).map((r) => r.key), ["five_hour"]);
  assert.deepEqual(usageRows(cached, null).map((r) => r.key), ["five_hour", "week", "week:Fable"]);
  assert.deepEqual(usageRows(null, null), []);
});
