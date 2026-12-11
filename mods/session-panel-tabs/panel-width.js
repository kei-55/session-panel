// session-panel-tabs: the side panel's width per kind of content.
// New file (not from Herdr). MIT License.
//
// The Sessions list is narrow; Files and Changes want their usual width.
// This module decides, from what the layout shows now, when to ask for one
// `layout.resize` and which widths to remember. It imports nothing, so it
// can be tested with plain Node.

export const SESSIONS = "sessions";
export const DEFAULT_SESSIONS_WIDTH = 240;
// How long a requested width may take to show up in layout().
export const SETTLE_MS = 1000;

const valid = px => typeof px === "number" && Number.isFinite(px) && px > 0;
const same = (a, b) => Math.abs(a - b) < 0.5;

// "sessions", "other" (Files, Changes, anything else) or null (panel closed).
export const widthKind = shown => (shown === SESSIONS ? "sessions" : shown ? "other" : null);

export const initialWidthState = () => ({ kind: undefined, pending: null });

// One step, called on every render.
//   state  { kind, pending }  from the previous step (initialWidthState() at first)
//   saved  { sessions?, other? }  remembered widths in px
//   shown  the panel's active child id, or null when the panel is hidden
//   px     the panel's width in layout() right now
//   now    Date.now()
// Returns { state, saved, resize }. `saved` is the same object when nothing
// changed. `resize` is a px value to send once, or null.
//
// A resize is only ever requested when the kind changes, so a width that
// never arrives (clamped, or refused by the app) cannot cause a loop: after
// SETTLE_MS the width that is there is taken as the person's choice.
export function stepWidth(state, saved, shown, px, now) {
  if (!valid(px)) return { state, saved, resize: null };
  const kind = widthKind(shown);
  if (kind === null) {
    return { state: state.kind === null && !state.pending ? state : { kind: null, pending: null }, saved, resize: null };
  }
  const keep = (from) => (valid(from[kind]) && same(from[kind], px) ? from : { ...from, [kind]: px });
  const settled = state.kind === kind && !state.pending ? state : { kind, pending: null };

  if (kind !== state.kind) {
    // A panel that is already open when the view starts has the width the
    // layout saved: take it as it is.
    if (state.kind === undefined && (kind === "other" || valid(saved[kind]))) {
      return { state: settled, saved: keep(saved), resize: null };
    }
    // Before the first narrowing, remember what Files and Changes had.
    const next = kind === "sessions" && !valid(saved.other) ? { ...saved, other: px } : saved;
    const want = valid(next[kind]) ? next[kind] : kind === "sessions" ? DEFAULT_SESSIONS_WIDTH : null;
    // An earlier request may still be on its way: then ask again even if the width looks right.
    if (want === null || (same(want, px) && !state.pending)) return { state: settled, saved: keep(next), resize: null };
    return { state: { kind, pending: { px: want, until: now + SETTLE_MS } }, saved: next, resize: want };
  }

  // Wait for the requested width to land; after that, a different width is a drag.
  if (state.pending && !same(px, state.pending.px) && now < state.pending.until) {
    return { state, saved, resize: null };
  }
  return { state: settled, saved: keep(saved), resize: null };
}
