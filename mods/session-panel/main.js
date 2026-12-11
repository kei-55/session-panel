// session-panel: the running Claude Code sessions, one small row each, and a
// small "AI" box under them.
//   A session Herdr shows: a click goes to its space, tab and terminal.
//   A session Herdr does not show (dim): a click selects it and "Open" starts
//   a new space that attaches to it (background sessions only).
// Two ways to list them, chosen in the header and remembered:
//   Folders  the folders of the folders-status mod as a tree, drawn with
//            lines; without that mod, one plain list.
//   Status   Needs input / Working / Completed, with how long each has run
//            and a one-line summary under the session in view.
// The "AI" box: what is left of the plan's limits, and of the context window
// of the session in view (see usage.js for where those come from).
// The list comes from `claude agents --json`, asked every few seconds while
// the window is visible and the panel is in sight. Nothing is sent anywhere.
// Stored: which of the two lists was chosen, and under which folder each
// session was last shown, so that a session that leaves its terminal stays
// under that folder. Open asks folders-status (through the value that mod
// keeps for "new space in this folder") to put the new space there too.
//
// treeLines (how the tree's lines are drawn) is taken from folders.js of the
// folders-status mod (MIT License, see LICENSE and NOTICE).
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, terminals, panes, focused, shared, setShared, run, theme, window, layout, checking } from "herdr";
import {
  FOLDERS_KEY, machinesToAsk, buildEntries, buildRows, buildStatusRows, guidesOf, placeLabel, panelHidden,
  currentEntry, ageText, tokensText, percentOf, levelOf, safeId,
  PENDING_KEY, readPlaces, writePlaces, trackPlaces, prunePlaces, pendingFor,
} from "./model.js";
import { collect, collectUsage, readBridge, readDetail } from "./source.js";
import { untilText } from "./usage.js";

const POLL_MS = 5000;
const STUCK_MS = 60000; // a poll that has not come back by then no longer blocks the next
const OPENING_MS = 20000; // how long a row says "Opening…" after Open
const KEEP_FAILS = 2; // failed polls in a row that keep a machine's last good list
const USAGE_MS = 60000; // how often the plan's usage is read
const CONTEXT_MS = 10000; // how often the context and the summaries are read

const MOD = "session-panel"; // this mod's name in a layout's blocks
const VIEW_KEY = "view"; // localStorage: "folders" or "status"
const PLACES_KEY = "places"; // localStorage: the folder each session was last shown under

const HEX = /^#[0-9a-fA-F]{6}$/;

// Tree lines, as in folders-status: a level's vertical line sits under the
// middle of the folder icon of the row it hangs from; its elbow ends just
// before a child row's content.
const PAD = 10;
const INDENT = 14;
const LINE = 1.5;
const LINE_X = 15;
const STUB = PAD + INDENT - LINE_X - 2;
const FOLDER_ROW = 22;
const SESSION_ROW = 24;

const STALE_MS = 15 * 60000; // a usage number older than this is shown as old

// "25m", "10h", "3d": how long ago, in one unit.
function agoText(ms) {
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

const MARKS = { needs: "*", working: "*", done: "✓", failed: "×" };

// Nobody can see the panel: the window is not presented, or the layout hides
// the block (a hidden column, another child of its stack).
function outOfSight() {
  if (window()?.visible === false) return true;
  try { return panelHidden(layout(), MOD); } catch { return false; }
}

function storedView() {
  try { return localStorage.getItem(VIEW_KEY) === "status" ? "status" : "folders"; } catch { return "folders"; }
}

// The lines are borders of elements placed over the row. A line that goes on
// runs from the row's very top to its very bottom, and the list has no gap
// between rows, so one row's piece meets the next.
// `shift`: how far the row's own left edge is from the list's (its border).
function treeLines(marks, middle, t, shift = 0) {
  const at = (level) => div().absolute().left(level * INDENT + LINE_X - shift).border_color(t.dim ?? t.border);
  return marks.flatMap((mark, level) => {
    if (mark === " ") return [];
    // The last child: down to the middle, then across, with a round corner.
    if (mark === "└") return [at(level).top(0).h(middle + LINE / 2).w(STUB).border_l(LINE).border_b(LINE).rounded_bl(4)];
    const down = at(level).top(0).bottom(0).w(LINE).border_l(LINE);
    return mark === "├" ? [down, at(level).top(middle - LINE / 2).h(LINE).w(STUB).border_b(LINE)] : [down];
  });
}

function storedPlaces() {
  try { return readPlaces(localStorage.getItem(PLACES_KEY)); } catch { return new Map(); }
}

export default class Sessions extends View {
  init(_props, cx) {
    this.snapshot = null; // null until the first poll comes back
    this.stamp = "";
    this.fails = new Map(); // machine -> failed polls in a row
    this.homes = new Map(); // machine -> home folder
    this.busySince = 0;
    this.paused = false;
    this.selected = null; // key of the selected row (a session Herdr does not show)
    this.opening = new Map(); // key -> when Open was pressed
    this.view = storedView();
    this.places = storedPlaces(); // session -> the folder and space it was last shown in
    this.seen = new Map(); // a session in a new space outside every folder -> since when
    this.minute = 0; // the minute the Status list's ages were drawn in
    // The "AI" box and the summaries. `usage`: undefined until read, then
    // what usage.js made of the cache, or null. `context`: the same for the
    // session `contextKey`. `details`: session key -> its one-line summary.
    this.usage = undefined;
    this.usageStamp = "";
    this.usageAt = 0;
    this.usageMachine = undefined; // the machine whose cache is read
    this.usageFor = undefined; // the machine `usage` was read on
    this.context = undefined;
    this.contextKey = null;
    this.contextStamp = "";
    this.sideAt = 0;
    this.sideFor = "";
    this.details = new Map();
    this.watch = { current: null, wanted: [] }; // what the last render had in view
    if (checking()) return; // `herdr-app check`: start no programs
    cx.timer.every(POLL_MS, (cx) => this.tick(cx));
    this.refresh(cx);
  }

  tick(cx) {
    if (outOfSight()) {
      this.paused = true; // render starts it again
      return;
    }
    this.refresh(cx);
    this.side(cx);
    const minute = Math.floor(Date.now() / 60000);
    if (this.view === "status" && minute !== this.minute) cx.notify(); // the ages move on
    else if (this.seen.size > 0) cx.notify(); // a newly opened space's minute may be over
  }

  // One poll at a time: a tick that finds the last one still out is skipped.
  refresh(cx) {
    const now = Date.now();
    if (this.busySince && now - this.busySince < STUCK_MS) return;
    this.busySince = now;
    let machines, current;
    try {
      machines = machinesToAsk(spaces());
      current = terminals();
    } catch {
      this.busySince = 0;
      return;
    }
    cx.spawn(async (cx) => {
      let changed = false;
      try {
        changed = this.take(await collect(machines, current, this.homes));
      } catch { /* the last list stays */ }
      if (this.busySince === now) this.busySince = 0;
      if (changed) cx.notify();
    });
  }

  // Keeps a new snapshot; true when the panel has to be drawn again. A
  // machine that fails once or twice keeps its last good list, so one slow
  // answer does not empty the panel.
  take(snapshot) {
    // The sessions a machine no longer lists are forgotten (never after a failed poll).
    try { this.keep(prunePlaces(this.places, snapshot)); } catch { /* the places stay */ }
    const before = new Map((this.snapshot ?? []).map((part) => [part.machine, part]));
    const next = snapshot.map((part) => {
      if (!part.error) {
        this.fails.delete(part.machine);
        return part;
      }
      const count = (this.fails.get(part.machine) ?? 0) + 1;
      this.fails.set(part.machine, count);
      const last = before.get(part.machine);
      return last && !last.error && count <= KEEP_FAILS ? last : part;
    });
    const stamp = JSON.stringify(next);
    if (this.snapshot && stamp === this.stamp) return false;
    this.snapshot = next;
    this.stamp = stamp;
    return true;
  }

  // The slower reads: the plan's usage once a minute; the context of the
  // session in view and the summaries every ten seconds, and at once when
  // what is in view changes. Only called while the panel is in sight.
  side(cx) {
    if (this.snapshot === null) return; // which machine to ask is not known yet
    const now = Date.now();
    const machine = this.usageMachine;
    if (machine !== undefined && (now - this.usageAt >= USAGE_MS || this.usageFor !== machine)) {
      this.usageAt = now;
      this.usageFor = machine;
      cx.spawn(async (cx) => {
        let cached = null;
        try { cached = (await collectUsage(machine, this.homes))?.cached ?? null; } catch { /* reads as unavailable */ }
        if (this.usageFor !== machine) return;
        const stamp = JSON.stringify(cached);
        if (this.usage !== undefined && stamp === this.usageStamp) return;
        this.usage = cached;
        this.usageStamp = stamp;
        cx.notify();
      });
    }
    const { current, wanted } = this.watch;
    const key = `${current?.key ?? ""}\n${wanted.map((entry) => entry.key).join("\n")}`;
    if (now - this.sideAt < CONTEXT_MS && key === this.sideFor) return;
    this.sideAt = now;
    this.sideFor = key;
    if (current?.key !== this.contextKey) {
      this.contextKey = current?.key ?? null;
      this.context = undefined;
      this.contextStamp = "";
    }
    if (current) {
      cx.spawn(async (cx) => {
        let value = null;
        try { value = await readBridge(current.machine, this.homes, current.sessionId); } catch { /* reads as not set up */ }
        if (this.contextKey !== current.key) return;
        const stamp = JSON.stringify(value);
        if (this.context !== undefined && stamp === this.contextStamp) return;
        this.context = value;
        this.contextStamp = stamp;
        cx.notify();
      });
    }
    for (const entry of wanted) {
      cx.spawn(async (cx) => {
        let text = "";
        try { text = await readDetail(entry.machine, this.homes, entry.id); } catch { /* no summary */ }
        if ((this.details.get(entry.key) ?? "") === text) return;
        this.details.set(entry.key, text);
        cx.notify();
      });
    }
  }

  // Takes what trackPlaces or prunePlaces made; written only when it changed.
  keep(result) {
    if (!result.changed) return;
    this.places = result.places;
    try { localStorage.setItem(PLACES_KEY, writePlaces(this.places)); } catch { /* remembered until the mod restarts */ }
  }

  setView(view, cx) {
    this.view = view;
    try { localStorage.setItem(VIEW_KEY, view); } catch { /* not remembered, still switched */ }
    cx.notify();
  }

  go(entry) {
    if (entry.space) run("space.select", { id: entry.space });
    if (entry.tab) {
      run("tab.select", { id: entry.tab });
      run("pane.focus", { terminal: entry.terminal });
    } else {
      // In Herdr, but in no pane (sent to the background): look at it over the tab.
      run("terminal.peek", { terminal: entry.terminal });
    }
  }

  open(entry, cx) {
    const args = { argv: ["claude", "attach", entry.id], machine: entry.machine ?? "" };
    if (entry.cwd) args.folder = entry.cwd;
    // The new space belongs in the folder the session was last shown under:
    // folders-status files the next new space of that machine there.
    let pending = null;
    try {
      pending = pendingFor(entry, this.places, shared(FOLDERS_KEY), shared(PENDING_KEY), spaces().map((s) => s.id), Date.now());
      if (pending) setShared(PENDING_KEY, pending);
    } catch { pending = null; /* opened all the same, outside the folder */ }
    try {
      run("space.new", args);
    } catch (e) {
      if (pending) try { setShared(PENDING_KEY, null); } catch { /* it runs out by itself */ }
      throw e;
    }
    this.opening.set(entry.key, Date.now());
    this.selected = null;
    // The new terminal shows up in the next polls; ask a little sooner than the timer would.
    cx.timer.after(1500, (cx) => this.refresh(cx));
    cx.notify();
  }

  // ---- the header ----

  toggle(t) {
    const part = (view, label) => div().id(`sv-${view}`).px(7).h(17).flex().items_center().text_size(10.5).cursor_pointer()
      .text_color(this.view === view ? t.foreground : t.dim)
      .when(this.view === view, (el) => el.bg(t.selected))
      .when(this.view !== view, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => this.setView(view, cx))
      .child(label);
    return h_flex().flex_none().rounded(5).border_1().border_color(t.border).overflow_hidden()
      .child(part("folders", "Folders"))
      .child(part("status", "Status"));
  }

  // ---- rows ----

  // `marks`: the tree lines in front of the row (none in a plain list).
  folderRow(t, row, marks) {
    const color = row.color ? (HEX.test(row.color) ? row.color : t[row.color]) : null;
    return h_flex().id(`sf-${row.key}`).relative().h(FOLDER_ROW).flex_none().pl(PAD + row.depth * INDENT).pr(10).gap(5).items_center()
      .text_size(11).text_color(t.dim)
      .when(!row.plain, (el) => el.child(svg("mods/workspace-chrome/folder.svg").size(11).flex_none().text_color(color ?? t.dim)))
      .child(div().flex_1().min_w(0).truncate().child(row.name))
      .children(treeLines(marks, FOLDER_ROW / 2, t));
  }

  groupRow(t, row) {
    return h_flex().id(`sg-${row.key}`).h(FOLDER_ROW).flex_none().mt(4).px(PAD).gap(6).items_center().text_size(11)
      .child(div().flex_none().font_semibold().text_color(t.dim).child(row.name))
      .child(div().flex_none().text_color(t.dim).child(String(row.count)));
  }

  mark(t, state) {
    const color = state === "needs" ? t.ansi3 : state === "working" ? t.ansi2 : state === "failed" ? t.ansi1 : t.dim;
    return div().w(9).flex_none().flex().justify_center().font_bold().text_color(color ?? t.dim).child(MARKS[state] ?? "");
  }

  // `end`: what the right end says when nothing else takes its place.
  sessionRow(t, row, here, now, marks, end) {
    const entry = row.entry;
    const current = entry.shown && entry.terminal === here;
    const selected = !entry.shown && this.selected === entry.key;
    const opening = !entry.shown && now - (this.opening.get(entry.key) ?? 0) < OPENING_MS;
    const button = selected && entry.openable && !opening;
    const clickable = entry.shown || entry.openable;
    return h_flex().id(`ss-${entry.key}`).relative().h(SESSION_ROW).flex_none().pl(PAD + row.depth * INDENT).pr(10).gap(6).items_center()
      .when(current || selected, (el) => el.bg(t.selected))
      .when(clickable, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
      .when(!clickable, (el) => el.tooltip("Running in a terminal outside Herdr"))
      .on_click((_e, cx) => {
        try {
          if (entry.shown) {
            this.selected = null;
            this.go(entry);
          } else if (entry.openable) {
            this.selected = selected ? null : entry.key;
          }
        } catch { /* a command Herdr refused changes nothing here */ }
        cx.notify();
      })
      .child(this.mark(t, entry.state))
      .child(div().flex_1().min_w(0).truncate().text_color(entry.shown ? t.foreground : t.dim).child(entry.name))
      .when(opening, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child("Opening…")))
      .when(!opening && !button && Boolean(end), (el) => el.child(
        div().flex_none().max_w(90).truncate().text_size(10.5).text_color(t.dim).child(end)))
      .when(button, (el) => el.child(
        div().id(`so-${entry.key}`).flex_none().px(8).h(17).rounded(5).flex().items_center()
          .bg(t.solid).text_color(t.solid_foreground).text_size(10.5).font_bold().cursor_pointer()
          .on_click((_e, cx) => {
            cx.stop_propagation();
            try { this.open(entry, cx); } catch { cx.notify(); }
          })
          .child("Open")))
      // This row has a 2 px border, and what is placed in it starts after that.
      // The accent line of the row in view is drawn over the row, not as its border:
      // a border would move this row's tree lines off the folder rows' lines.
      .when(current, (el) => el.child(div().absolute().left(0).top(0).bottom(0).w(2).bg(t.accent)))
      .children(treeLines(marks, SESSION_ROW / 2, t));
  }

  // The one-line summary under a row of the Status list.
  detailRow(t, entry, text, current) {
    return div().id(`sd-${entry.key}`).flex_none().pl(PAD + 13).pr(10).pb(4).truncate().text_size(11).text_color(t.dim)
      .bg(t.selected).border_l(2).border_color(current ? t.accent : t.accent + "00")
      .child(text);
  }

  noteRow(t, row) {
    return div().id(`sn-${row.key}`).flex_none().px(12).py(4).text_size(11).text_color(t.dim).child(row.text);
  }

  // ---- the "AI" box ----

  // One line: a label, a bar of what is left, the percent, and a short text.
  // `old`: the number is from an earlier fetch; the bar and the percent go dim
  // and `end` (how old it is) takes the warning color.
  meter(t, id, label, left, end, tip, old = false) {
    const level = levelOf(left);
    const color = old ? t.dim : (level === "ok" ? t.ansi2 : level === "mid" ? t.ansi3 : t.ansi1) ?? t.accent;
    return h_flex().id(id).h(19).flex_none().gap(6).items_center().text_size(11)
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .child(div().w(56).flex_none().truncate().text_color(t.dim).child(label))
      .child(h_flex().flex_1().min_w(0).h(5).rounded(3).overflow_hidden().bg(t.border)
        .when(left > 0, (el) => el.child(div().h(5).flex_basis(0).flex_grow(left).bg(color)))
        .when(left < 100, (el) => el.child(div().h(5).flex_basis(0).flex_grow(100 - left))))
      .child(div().w(30).flex_none().text_color(old ? t.dim : t.foreground).flex().justify_end().child(`${left}%`))
      .child(div().w(42).flex_none().text_size(10).text_color(old ? t.ansi3 ?? t.dim : t.dim).flex().justify_end().child(end));
  }

  plain(t, id, label, text) {
    return h_flex().id(id).h(19).flex_none().gap(6).items_center().text_size(11)
      .child(div().w(56).flex_none().truncate().text_color(t.dim).child(label))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(text));
  }

  usageRows(t, now) {
    if (this.usage === undefined) return [this.plain(t, "su-wait", "5h", "…")];
    const rows = Array.isArray(this.usage?.rows) ? this.usage.rows : [];
    if (rows.length === 0) return [this.plain(t, "su-five_hour", "5h", "unavailable"), this.plain(t, "su-week", "Week", "unavailable")];
    return rows.slice(0, 6).map((row, at) => {
      const label = typeof row?.label === "string" && row.label ? row.label : row?.key === "five_hour" ? "5h" : "Week";
      const left = percentOf(row?.leftPercent);
      if (left === null) return this.plain(t, `su-${at}`, label, "unavailable");
      let until = "";
      try { until = untilText(row.resetsAt, now) ?? ""; } catch { /* no reset time */ }
      // Claude Code refreshes its cached usage only now and then: say so when the number is old.
      const age = Number.isFinite(row?.at) ? now - row.at : 0;
      if (age > STALE_MS) {
        const ago = `${agoText(age)} ago`;
        return this.meter(t, `su-${at}`, label, left, ago,
          `${label}: ${left}% left as of ${ago}, when Claude Code last fetched it. It may be lower now.`, true);
      }
      return this.meter(t, `su-${at}`, label, left, String(until), `${label}: ${left}% left${until ? `, resets in ${until}` : ""}`);
    });
  }

  contextRow(t, current) {
    if (!current) return this.plain(t, "sc", "Context", "no session in view");
    if (this.context === undefined || this.contextKey !== current.key) return this.plain(t, "sc", "Context", "…");
    if (this.context === null) return div().id("sc").h(19).flex_none().flex().items_center().truncate().text_size(11).text_color(t.dim)
      .tooltip("Add the statusline bridge to Claude Code's settings (see the README)")
      .child("Context: needs statusline setup");
    const left = percentOf(this.context.leftPercent);
    if (left === null) return this.plain(t, "sc", "Context", "unavailable");
    const model = typeof this.context.model === "string" ? this.context.model : "";
    return this.meter(t, "sc", "Context", left, tokensText(this.context.leftTokens),
      `${current.name}${model ? ` · ${model}` : ""}: ${left}% of the context left`);
  }

  aiBox(t, current, now) {
    return v_flex().id("sessions-ai").flex_none().px(PAD).pt(7).pb(8).border_t(1).border_color(t.border)
      .child(h_flex().h(16).flex_none().mb(3).items_center().text_size(10.5).text_color(t.dim)
        .child(div().flex_1().font_medium().child("AI · % left"))
        .child(div().flex_none().child("Claude Code")))
      .children(this.usageRows(t, now))
      .child(this.contextRow(t, current));
  }

  // ---- the whole panel ----

  body(t, cx) {
    if (this.paused && !outOfSight()) {
      this.paused = false;
      this.refresh(cx);
    }
    const loaded = this.snapshot !== null;
    const entries = loaded ? buildEntries(this.snapshot, terminals(), panes(), spaces()) : [];
    const status = this.view === "status";
    const now = Date.now();
    const folders = loaded ? shared(FOLDERS_KEY) : null;
    let held = new Map();
    if (loaded) {
      const tracked = trackPlaces(entries, folders, this.places, this.seen, now);
      this.seen = tracked.seen;
      held = tracked.held;
      this.keep(tracked);
    }
    const rows = !loaded ? [] : status ? buildStatusRows(entries, this.snapshot) : buildRows(entries, folders, this.snapshot, held);
    this.minute = Math.floor(now / 60000);
    for (const [key, at] of this.opening) if (now - at >= OPENING_MS) this.opening.delete(key);
    if (this.selected && !entries.some((e) => e.key === this.selected && !e.shown)) this.selected = null;
    const at = focused();
    const here = at?.terminal ?? at?.shown ?? null;
    const current = currentEntry(entries, here);

    // What the slower reads are for: the session in view, and (Status list
    // only) the rows that show a summary.
    const picked = this.selected ? entries.find((e) => e.key === this.selected) ?? null : null;
    const wanted = status ? [current, picked].filter((e) => e && e.kind === "background" && safeId(e.id)) : [];
    for (const key of this.details.keys()) if (!wanted.some((e) => e.key === key)) this.details.delete(key);
    this.watch = { current, wanted };
    if (loaded) {
      const answered = this.snapshot.filter((part) => !part.error);
      this.usageMachine = (current && answered.some((part) => part.machine === current.machine) ? current.machine
        : (answered.find((part) => part.sessions.length > 0) ?? answered[0])?.machine);
      if (!checking()) this.side(cx);
    }

    const marks = status ? [] : guidesOf(rows);
    const drawn = [];
    rows.forEach((row, i) => {
      if (row.type === "session") {
        const end = status ? ageText(row.entry.startedAt, now) : placeLabel(row.entry, this.homes);
        drawn.push(this.sessionRow(t, row, here, now, marks[i] ?? [], end));
        const text = status ? this.details.get(row.entry.key) : "";
        if (text && wanted.some((e) => e.key === row.entry.key)) drawn.push(this.detailRow(t, row.entry, text, row.entry === current));
      } else if (row.type === "folder") drawn.push(this.folderRow(t, row, marks[i] ?? []));
      else if (row.type === "group") drawn.push(this.groupRow(t, row));
      else drawn.push(this.noteRow(t, row));
    });
    const empty = !rows.some((row) => row.type === "session");
    return v_flex().id("sessions").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(12)
      .child(h_flex().h(32).flex_none().px(PAD).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_none().text_size(10.5).font_medium().text_color(t.dim).child("SESSIONS"))
        .child(div().flex_1().min_w(0).text_size(11).text_color(t.dim).child(loaded ? String(entries.length) : ""))
        .child(this.toggle(t)))
      .child(v_flex().id("sessions-list").flex_1().min_h(0).py(4).overflow_y_scrollbar()
        .when(empty, (el) => el.child(div().px(12).py(4).text_size(11).text_color(t.dim)
          .child(loaded ? "No sessions running" : "Loading sessions…")))
        .children(drawn))
      .child(this.aiBox(t, current, now));
  }

  render(cx) {
    const t = theme();
    try {
      return this.body(t, cx);
    } catch (e) {
      // Never leave the panel blank: say that something went wrong, and keep polling.
      const text = String(e?.message ?? e ?? "").replace(/\s+/g, " ").slice(0, 160);
      return v_flex().size_full().p(12).gap(4).text_size(11).text_color(t.dim)
        .child(div().child("Sessions could not be drawn"))
        .child(div().child(text));
    }
  }
}
