// session-panel: the "AI" block's numbers. Pure functions only: nothing here
// imports herdr or gpui, reads a file, or keeps anything between calls.
//
// Two sources:
//   1. Claude Code's own cache of plan usage, `cachedUsageUtilization` in
//      ~/.claude.json. Unofficial: the shape may change without notice, so
//      every step tolerates missing or odd fields and gives null instead.
//   2. The file tools/statusline-bridge.mjs writes from the official status
//      line JSON (https://code.claude.com/docs/en/statusline).
//
// Used or left? The cache stores USED percent, on a 0-100 scale:
//   - `five_hour` / `seven_day` carry `utilization` next to `used_dollars`,
//     `limit_dollars` and `remaining_dollars`: utilization is the used share.
//   - `limits[]` carry `percent` next to `severity`, and a sibling `meter`
//     with `show_from` < `warning` < `critical` thresholds: it rises with use.
//   - limits[kind=session].percent equals five_hour.utilization, and
//     limits[kind=weekly_all].percent equals seven_day.utilization.
// The status line's `used_percentage` is documented as used, 0-100.
// The panel shows what is LEFT, so everything here returns 100 - used.

const SAFE_ID = /^[0-9A-Za-z_-]{1,64}$/;

function num(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function text(value, max = 40) {
  if (typeof value !== "string") return null;
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return clean ? clean.slice(0, max) : null;
}

// Used percent (0-100) -> whole percent left, 0-100. Null stays null.
function leftOf(used) {
  const n = num(used);
  if (n === null) return null;
  return Math.round(Math.min(100, Math.max(0, 100 - n)));
}

// A reset time in any of the shapes seen (ISO text, epoch seconds, epoch
// milliseconds) -> epoch milliseconds, or null.
function toMs(value) {
  if (typeof value === "string") {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  const n = num(value);
  if (n === null || n <= 0) return null;
  return n < 1e11 ? Math.round(n * 1000) : Math.round(n);
}

// One row. Once its window's reset time has passed, the number described a
// window that is over: the new window starts full, so the row says 100 with
// `reset: true` and no reset time (the next one is not known yet).
function row(key, label, used, resets, now) {
  const leftPercent = leftOf(used);
  if (leftPercent === null) return null;
  const resetsAt = toMs(resets);
  if (resetsAt !== null && num(now) !== null && resetsAt <= now) {
    return { key, label, leftPercent: 100, resetsAt: null, reset: true };
  }
  return { key, label, leftPercent, resetsAt, reset: false };
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// The text of ~/.claude.json -> { fetchedAt, rows } or null.
// rows: [{ key: "five_hour" | "week" | "week:<name>", label, leftPercent,
//          resetsAt, reset }]. Only these fields are read: fetchedAtMs,
// utilization.five_hour, utilization.seven_day, and the weekly_scoped entries
// of utilization.limits. Nothing else of the file leaves this function.
export function parseCachedUsage(source, now) {
  if (typeof source !== "string" || !source) return null;
  let cache;
  try {
    cache = JSON.parse(source)?.cachedUsageUtilization;
  } catch {
    return null;
  }
  if (!isObject(cache) || !isObject(cache.utilization)) return null;
  const usage = cache.utilization;
  const rows = [];
  const add = (made) => { if (made) rows.push(made); };

  const windowUsed = (part) => (isObject(part) ? num(part.utilization) ?? num(part.utilization_precise) : null);
  add(row("five_hour", "5h", windowUsed(usage.five_hour), usage.five_hour?.resets_at, now));
  add(row("week", "Week", windowUsed(usage.seven_day), usage.seven_day?.resets_at, now));

  const seen = new Set();
  for (const limit of Array.isArray(usage.limits) ? usage.limits : []) {
    if (!isObject(limit) || limit.kind !== "weekly_scoped") continue;
    const name = text(limit.scope?.model?.display_name);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    add(row(`week:${name}`, `${name} wk`, num(limit.percent) ?? num(limit.percent_precise), limit.resets_at, now));
  }

  if (rows.length === 0) return null;
  return { fetchedAt: toMs(cache.fetchedAtMs), rows };
}

// The text of a bridge file -> { sessionId, at, model, leftPercent,
// leftTokens, windowSize, rows } or null. leftPercent and leftTokens are null
// early in a session. `rows` are the official 5h / week numbers when the
// status line had them (same shape as parseCachedUsage's rows; pass `now` to
// have passed windows marked), else an empty array.
//
// Percent left is the documented `remaining_percentage`: left of the
// auto-compact window (of the whole window when auto-compact is off). Tokens
// left are counted on that same scale so the two numbers agree.
export function parseBridge(source, now = null) {
  if (typeof source !== "string" || !source) return null;
  let file;
  try {
    file = JSON.parse(source);
  } catch {
    return null;
  }
  if (!isObject(file) || typeof file.session_id !== "string" || !SAFE_ID.test(file.session_id)) return null;
  const context = isObject(file.context) ? file.context : {};

  const used = num(context.used_percentage);
  const leftPercent = num(context.remaining_percentage) !== null
    ? Math.round(Math.min(100, Math.max(0, context.remaining_percentage)))
    : leftOf(used);
  const size = num(context.window_size);
  const windowSize = size !== null && size > 0 ? Math.round(size) : null;
  const inside = num(context.input_tokens);

  let leftTokens = null;
  if (leftPercent !== null) {
    const usedPercent = used ?? 100 - leftPercent;
    if (inside !== null && inside > 0 && usedPercent >= 5) {
      // tokens so far / percent so far = tokens per percent of the window in use
      leftTokens = Math.round((inside * leftPercent) / usedPercent);
    } else if (windowSize !== null) {
      leftTokens = Math.round((windowSize * leftPercent) / 100);
    }
    if (leftTokens !== null && windowSize !== null) {
      leftTokens = Math.max(0, Math.min(leftTokens, windowSize - Math.max(0, inside ?? 0)));
    }
  }

  const rows = [];
  const limits = isObject(file.rate_limits) ? file.rate_limits : {};
  const add = (made) => { if (made) rows.push(made); };
  add(row("five_hour", "5h", limits.five_hour?.used_percentage, limits.five_hour?.resets_at, now));
  add(row("week", "Week", limits.seven_day?.used_percentage, limits.seven_day?.resets_at, now));

  return {
    sessionId: file.session_id,
    at: toMs(file.at),
    model: text(file.model),
    leftPercent,
    leftTokens,
    windowSize,
    rows,
  };
}

// Time until a reset: "12m", "2h10m", "4d". "" when unknown or already past.
export function untilText(resetsAt, now) {
  const end = num(resetsAt);
  const start = num(now);
  if (end === null || start === null || end <= start) return "";
  const minutes = Math.max(1, Math.ceil((end - start) / 60000));
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) {
    const rest = minutes % 60;
    return `${Math.floor(minutes / 60)}h${rest ? `${String(rest).padStart(2, "0")}m` : ""}`;
  }
  return `${Math.floor(minutes / (24 * 60))}d`;
}

// A token count for a narrow row: 950, "12k", "1.2M". "" for null.
export function tokensText(tokens) {
  const n = num(tokens);
  if (n === null || n < 0) return "";
  if (n < 1000) return String(Math.round(n));
  if (n < 999500) return `${Math.round(n / 1000)}k`;
  return `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
}

// True when `id` is safe to put in a file name (the bridge uses the same rule).
export function safeSessionId(id) {
  return typeof id === "string" && SAFE_ID.test(id);
}

// The rows to show, from both sources: for "five_hour" and "week" the newer
// of the cache (cached.fetchedAt) and the status line (bridge.at) wins, since
// Claude Code refreshes its cache only now and then while the status line
// reports on every reply. Model-scoped weeks exist only in the cache. Each row
// gains `at`, when its number was taken (epoch ms or null), so the view can
// mark an old one. Either argument may be null.
export function usageRows(cached, bridge) {
  const fromCache = (cached?.rows ?? []).map((r) => ({ ...r, at: cached.fetchedAt ?? null }));
  const fromBridge = (bridge?.rows ?? []).map((r) => ({ ...r, at: bridge.at ?? null }));
  const rows = [];
  for (const key of ["five_hour", "week"]) {
    const a = fromCache.find((r) => r.key === key);
    const b = fromBridge.find((r) => r.key === key);
    const best = a && b ? ((b.at ?? 0) >= (a.at ?? 0) ? b : a) : a ?? b;
    if (best) rows.push(best);
  }
  return rows.concat(fromCache.filter((r) => r.key.startsWith("week:")));
}
