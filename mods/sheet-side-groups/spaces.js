// Workspace spaces adapted from Herdr's shipped spaces mod. Worktrees sit under their checkout,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Agent state lives in the agents list, not here. Click to
// switch, right-click for its menu, drag to reorder.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, machines, panes, run, openOverlay, exec, hc, shared, setShared, watchFolder, window, checking, layoutOptions } from "herdr";
import { MOD, moveGroup, openGroupMenu, pruneSpaces, readGroups, setGroup, takeNewSpace, toggleFold } from "./groups.js";
import { MARKS, markBadge, markOf, pruneMarks } from "./high.js";

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
export function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

function spaceLocations(sp, ps) {
  const spaceByTab = new Map();
  const cwdBySpace = new Map();
  for (const s of sp) for (const tab of s.tabs ?? []) spaceByTab.set(tab.id, s.id);
  // Pane order decides the first live folder, even for a space with multiple tabs.
  for (const pane of ps) {
    const id = spaceByTab.get(pane.tab);
    if (id && pane.cwd && !cwdBySpace.has(id)) cwdBySpace.set(id, pane.cwd);
  }
  const locations = sp.map(s => {
    const machine = s.machine ?? null;
    const cwd = cwdBySpace.get(s.id) ?? s.folder;
    return { machine, cwd, key: JSON.stringify([machine, cwd]) };
  });
  return { spaceByTab, locations };
}
// 同じマシンの同じグループのスペースを、そのグループで一番上にあるスペースの位置に集める。
// グループの外のスペースは位置を変えない。ワークツリーは上のスペースについていくが、
// 自分で別のグループに入れたワークツリーはそちらへ行く。各行の group にグループの id(なければ null)を入れる。
// 自分でグループに入れたワークツリーは、元のスペースの位置ではなく自分の位置で数える。元のスペースの位置で数えると、
// グループをドラッグで動かしても、元のスペースのところへ戻ってしまう。
// 各行の block は、ドラッグで一緒に動くまとまり(グループか、グループの外のスペースとそのワークツリー)のキー。
// グループの中は優先度の「高」「中」、印の無いスペースの順に並べ、同じ優先度どうしは今の順のままにする。
function byGroup(rows, of) {
  const units = [];
  for (const r of rows) {
    const last = units[units.length - 1];
    if (r.tree && last && (!of[r.w.id] || of[r.w.id] === last.group)) last.rows.push(r);
    else units.push({ rows: [r], group: of[r.w.id] ?? null, machine: r.w.machine ?? null });
  }
  units.sort((a, b) => a.rows[0].i - b.rows[0].i);
  const out = [];
  const done = new Set();
  for (const u of units) {
    if (done.has(u)) continue;
    const found = u.group ? units.filter(v => !done.has(v) && v.group === u.group && v.machine === u.machine) : [u];
    const members = [...MARKS.map(m => m.id), null].flatMap(mark => found.filter(v => markOf(v.rows[0].w.id) === mark));
    for (const v of members) {
      done.add(v);
      const block = u.group ? groupKey(u.group, u.machine) : `space:${u.rows[0].w.id}`;
      for (const r of v.rows) out.push({ ...r, group: u.group, block });
    }
  }
  return out;
}

const groupKey = (group, machine) => `group:${group}:${machine ?? ""}`;

const RAIL_CELL = 32;
// グループに入ったスペースの行の左の余白。
const GROUP_INDENT = 26;
// A space's name and its git tail never shrink below this, so a short one ("api")
// stays readable instead of turning into an ellipsis next to a long branch.
const SIDE_MIN = 48;
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// A repo's name from its git folder: the folder holding .git, a bare repo's own
// name, or the folder holding a hidden bare repo (<project>/.bare).
const repoName = (common) => {
  if (common.endsWith("/.git")) return base(common.slice(0, -5));
  const own = base(common);
  return own === ".bare" ? base(common.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
};
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Places looked at together (two git runs each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;
// グループを動かした後、Herdr の並びに反映されるのを待つ時間。
const MOVE_WAIT = 1500;

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

export const PALETTE = [
  ["ansi6", "Cyan"], ["ansi3", "Yellow"], ["ansi4", "Blue"],
  ["ansi5", "Magenta"], ["ansi2", "Green"], ["ansi1", "Red"],
];
export const DEFAULT_COLOR = PALETTE[0][0];
// A colored square with the space's first letter, or its leading emoji. Theme colors can be
// too pale under a letter, so color names map to one strong color per hue, light and dark alike.
const STRONG = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9", ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };
const lettersOn = () => layoutOptions().space_marks === "letter";
// The color a space shows: the swatches in its menu use the same one.
export const markFill = (t, color) => lettersOn() && STRONG[color ?? DEFAULT_COLOR] || colorFill(t, color);
const luminance = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const letterMark = (name, fill, size, text) => h_flex().size(size).flex_none().rounded(5).bg(fill)
  .items_center().justify_center().text_size(text).font_bold()
  // White on the strong colors; on a custom color, whichever of white or near-black reads better.
  .text_color(/^#[0-9a-f]{6}$/i.test(fill) && !Object.values(STRONG).includes(fill) && luminance(fill) > 0.18 ? "#1b1b1b" : "#ffffff")
  .child(EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?"));

const colorFill = (t, color) => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)
  ? color : t[color ?? DEFAULT_COLOR] ?? t[DEFAULT_COLOR];

// Keep the whole leading emoji in the avatar (same rule in spaces and picker).
// Newer pictographs such as 🖥 may be drawn as emoji without VS16. A trailing
// selector, modifier or joiner can signal that we matched only part of a glyph.
const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;

// A space speaks up only when something in it needs you.
function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

function tone(t, status) {
  return t[status] ?? t.unknown;
}

export async function coreMachines() {
  const result = await hc(["machine", "ls", "--json"]);
  return result.code === 0 ? (JSON.parse(result.stdout).machines ?? []).filter(m => !m.temporary) : null;
}

export class SpaceList {
  constructor(cx, persist) {
    this.persist = persist;
    this.git = {}; // location key -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // location key -> when it was last looked at
    this.unsure = new Set(); // locations git couldn't answer for (a machine away)
    this.pending = new Set(); // locations to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its location key at the last look
    this.watching = new Map(); // local repos' pending folder watches
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.pressedGroup = null; // ドラッグ中のグループの見出しのキー
    this.over = null;
    this.blocks = new Map(); // 上から順に、まとまりのキー -> { machine, ids }
    this.emptyKeys = new Map(); // スペースの無いグループのキー -> グループの id
    this.moving = null; // グループを動かした後の並び: { target, at }。Herdr に反映されるまでこの並びで出す
    this.activeAt = -1; // the active space's place among the list's children (headers and rows), -1 when not drawn
    // 見出しをクリックして選んだグループ: { group, machine, active }。active はそのときに選択中だったスペース。
    // 一覧の下の空いたところをクリックすると group が null になり、グループの外を選んだことになる。
    // 選択中のスペースが変わるか、スペースの行をクリックすると選ぶのをやめる。
    this.chosen = null;
    this.groupOf = new Map(); // スペース -> 一覧でその行が入っているグループ(ワークツリーは上のスペースのグループ)
    this.machines = [];
    this.machinesLoaded = false;
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
      for (const state of Object.values(this.reconnecting)) state.busy = false;
    } catch { this.reconnecting = {}; }
    try { this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]")); } catch { this.folded = new Set(); }
    if (checking()) return;
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => { if (window()?.visible) this.refreshMachines(cx); });
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, cx => { if (window()?.visible) this.checkNew(cx); });
  }

  save(key, value) {
    if (this.persist) localStorage.setItem(key, JSON.stringify(value));
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces(), ms = machines();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes(), ms);
    if (due.size) this.refreshGit(due, cx);
    const expired = this.moving && now - this.moving.at >= MOVE_WAIT;
    if (expired) this.moving = null;
    if (expired || sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now, ms)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps, ms) {
    // Moved there: what it knew of that place may be old.
    const { spaceByTab, locations } = spaceLocations(sp, ps);
    const at = Object.fromEntries(sp.map((s, i) => [s.id, locations[i].key]));
    const placeByKey = new Map();
    for (const loc of locations) if (loc.cwd) placeByKey.set(loc.key, loc.machine);
    const keys = new Set(placeByKey.keys());
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      pending.cancel();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const busy = {};
    for (const p of ps) {
      const space = spaceByTab.get(p.tab);
      if (!p.terminal || !space) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[space], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    const returned = new Set();
    for (const m of ms) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) returned.add(m.name);
      this.ready[m.name] = ready;
    }
    const active = window()?.active;
    for (const [key, machine] of placeByKey) {
      if (returned.has(machine)) due.add(key);
      if (active && (this.git[key] || this.unsure.has(key)) && !this.folded.has(machine)
        && now - (this.checked[key] ?? 0) > FALLBACK) due.add(key);
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try {
        const known = await coreMachines();
        if (known) {
          this.machines = known;
          this.machinesLoaded = true;
          // Another version may have re-paired the machine while this store was inactive.
          let repaired = false;
          for (const machine of known) {
            if (machine.state !== "connected" || !Object.hasOwn(this.reconnecting, machine.name)) continue;
            if (this.reconnecting[machine.name].busy) continue;
            delete this.reconnecting[machine.name];
            repaired = true;
          }
          if (repaired) this.save("machines.reconnecting", this.reconnecting);
        }
      } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    this.save("machines.reconnecting", this.reconnecting);
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          this.save("machines.reconnecting", this.reconnecting);
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        this.save("machines.folded", [...this.folded]);
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      this.save("machines.reconnecting", this.reconnecting);
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await both(
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      const name = repoName(repo);
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)", ahead, behind, repo: JSON.stringify([on, repo]), linked: repo !== `${top}/.git` };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  // スペース追加ボタンで作るスペースを入れるグループと、作るマシン。選んだグループの見出しが先で、
  // なければ選択中のスペースが入っているグループ。グループの外を選んだときと、どちらもないときは group が null。
  newSpaceTarget(sp) {
    const { list, of } = readGroups();
    const known = id => Boolean(id) && list.some(g => g.id === id);
    const active = sp.find(s => s.active) ?? null;
    if (this.chosen && this.chosen.active === (active?.id ?? null)) {
      if (!this.chosen.group) return { group: null };
      if (known(this.chosen.group)) return { group: this.chosen.group, machine: this.chosen.machine };
    }
    const group = active ? this.groupOf.get(active.id) ?? of[active.id] : null;
    return known(group) ? { group, machine: active.machine ?? null } : { group: null };
  }

  // 一覧の最後の空いたところ。クリックするとグループの外を選び、どの行にも色を付けない。
  // 一覧が長くても、クリックできるように高さを少し残す。
  blank(sp) {
    return div().id("sheet-spaces-blank").flex_grow_1().flex_shrink_0().min_h(24)
      .on_click((_e, cx) => {
        this.chosen = { group: null, machine: null, active: sp.find(s => s.active)?.id ?? null };
        cx.notify();
      });
  }

  menu(w) {
    openOverlay({ mod: MOD, kind: "popup", width: 216, height: 290, props: { menu: "space", space: w.id } });
  }

  orderingDue(now, ms) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => ms.some(m => m.name === name && m.layout === "ready"));
  }

  // ドラッグ中のグループを target のまとまりに落としたとき、その上("top")と下("bottom")のどちらに入るか。
  // 落とせないときは null。スペースの無いグループは一覧の最後に出るので、同じく空のグループとだけ入れ替えられる。
  dropSide(target) {
    const from = this.pressedGroup;
    if (from === null || from === target) return null;
    const side = keys => {
      const a = keys.indexOf(from), b = keys.indexOf(target);
      return a < 0 || b < 0 ? null : b < a ? "top" : "bottom";
    };
    if (this.emptyKeys.has(from)) return side([...this.emptyKeys.keys()]);
    if (this.blocks.get(from)?.machine !== this.blocks.get(target)?.machine) return null;
    return side([...this.blocks.keys()]);
  }

  hoverGroup(target, cx) {
    const over = this.dropSide(target) ? target : null;
    if (this.over === over) return;
    this.over = over;
    cx.notify();
  }

  dropGroup(target, cx) {
    const from = this.pressedGroup;
    const side = this.over === target ? this.dropSide(target) : null;
    this.pressedGroup = this.over = null;
    cx.notify();
    if (!side) return;
    if (this.emptyKeys.has(from)) {
      moveGroup(this.emptyKeys.get(from), this.emptyKeys.get(target));
      return;
    }
    const keys = [...this.blocks.keys()].filter(k => k !== from);
    keys.splice(keys.indexOf(target) + (side === "bottom" ? 1 : 0), 0, from);
    const order = spaces().map(s => s.id);
    const ids = keys.flatMap(k => this.blocks.get(k).ids).filter(id => order.includes(id));
    // 描いた後に増えたスペースは最後に置く。
    const next = [...ids, ...order.filter(id => !ids.includes(id))];
    this.moving = { target: next, at: Date.now() };
    this.ordering = null;
    this.moveSpaces(order, next);
  }

  // order の並びを target の並びに変える。動かしたスペースの id を返す。
  moveSpaces(order, target) {
    // Simulate the batch so later indexes include earlier moves.
    const now = [...order];
    const moved = [];
    for (let i = 0; i < target.length; i++) {
      const from = now.indexOf(target[i]);
      if (from === i) continue;
      run("space.move", { id: target[i], index: i + 1 });
      moved.push(target[i]);
      now.splice(i, 0, now.splice(from, 1)[0]);
    }
    return moved;
  }

  dropLine(t, side) {
    return div().absolute().left(0).right(0).h(2).bg(t.accent)
      .when(side === "top", line => line.top(0)).when(side === "bottom", line => line.bottom(0));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered(sp, ms) {
    const { locations } = spaceLocations(sp, panes());
    const now = Date.now();
    const list = sp.map((w, i) => {
      const key = locations[i].key;
      if (!this.shown.has(w.id) && (key in this.git || now - (this.born[w.id] ??= now) > 1500))
        this.shown.add(w.id);
      return { w, i, g: this.git[key] ?? null };
    });
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const worktrees = new Map();
    for (const r of list) {
      if (!nested(r)) continue;
      if (!worktrees.has(r.g.repo)) worktrees.set(r.g.repo, []);
      worktrees.get(r.g.repo).push({ ...r, tree: true });
    }
    let out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: false });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      for (const k of worktrees.get(r.g.repo) ?? []) out.push(k);
    }
    out = byGroup(out, readGroups().of);
    // An attempted write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    if (this.moving) {
      const at = new Map(this.moving.target.map((id, i) => [id, i]));
      const settled = order.length !== at.size || order.every((id, i) => at.get(id) === i);
      if (settled || now - this.moving.at >= MOVE_WAIT) this.moving = null;
      else if (order.every(id => at.has(id))) {
        // 途中まで動いた並びを見て並べ直すと、動かしている最中の命令とぶつかる。
        out.sort((a, b) => at.get(a.w.id) - at.get(b.w.id));
        this.keepBlocks(out);
        return out.filter(r => this.shown.has(r.w.id));
      } else this.moving = null;
    }
    this.keepBlocks(out);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, ms]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(now, ms)) {
      this.ordering = { key, at: Date.now(), machines: [] };
      const moved = new Set(this.moveSpaces(order, target));
      this.ordering.machines = [...new Set(out.filter(r => moved.has(r.w.id)).map(r => r.w.machine ?? null))];
    }
    return out.filter(r => this.shown.has(r.w.id));
  }

  keepBlocks(rows) {
    this.blocks = new Map();
    for (const r of rows) {
      if (!this.blocks.has(r.block)) this.blocks.set(r.block, { machine: r.w.machine ?? null, ids: [] });
      this.blocks.get(r.block).ids.push(r.w.id);
    }
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed, sp, ms, colors) {
    const rows = this.ordered(sp, ms);
    this.groupOf = new Map(rows.map(r => [r.w.id, r.group]));
    if (this.chosen && this.chosen.active !== (sp.find(s => s.active)?.id ?? null)) this.chosen = null;
    const fromIndex = this.pressed === null ? -1 : sp.findIndex(s => s.id === this.pressed);
    const draw = r => {
      const fill = markFill(t, colors[r.w.id]);
      return collapsed ? this.compact(r, t, fill) : this.row(r, t, fill, fromIndex, sp);
    };
    // Where the active space's row lands among the children this returns: the list scrolls by its direct
    // children, and machine headers, login notes and loading rows count too.
    this.activeAt = -1;
    let before = 0;
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = m => {
      const layout = ms.find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || sp.some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, el => el.justify_center()).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    const groups = readGroups();
    // スペースが1つもないグループは、このコンピューターの欄の最後に出す。
    const used = new Set(rows.map(r => r.group).filter(Boolean));
    const emptyGroups = collapsed ? [] : groups.list.filter(g => !used.has(g.id));
    this.emptyKeys = new Map(emptyGroups.map(g => [groupKey(g.id, null), g.id]));
    const section = (mine, m) => this.section(mine, m, t, collapsed, draw, groups, m === null ? emptyGroups : [], sp);
    if (!remote.length) {
      if (loading(null) && !rows.length) return [loadingRow(null)];
      const { items, active } = section(rows, null);
      this.activeAt = active;
      return items;
    }
    const machineNames = [null, ...remote];
    return machineNames.flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const icon = svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none();
      const badge = div().absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(t.chrome).bg(connected ? t.ansi2 : t.dim);
      const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
        .when(collapsed, el => el.mt(4).w(RAIL_CELL).justify_center().rounded(6).tooltip(login ? `${m} needs a login: run ${login}. Click for Copy.` : m ? `${m} · ${connected ? "connected" : (machine?.state ?? "asleep").replace(/_/g, " ")}` : "This computer"))
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (collapsed && login) { run("app.settings", { section: "machines" }); return; }
          folded ? this.folded.delete(m) : this.folded.add(m);
          this.save("machines.folded", [...this.folded]);
          cx.notify();
        })
        .when(machine?.keeps_running_after_logout === false, el => el.child(div().id(`machine-logout-${m}`)
          .flex_none().text_color(t.blocked).tooltip("Agents stop when you disconnect. Click for the fix.")
          .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "machine-add", kind: "dialog", width: 560 }); }).child("⚠")))
        .when(!collapsed, el => el.child(icon))
        .when(collapsed, el => el.child(div().relative().flex_none().child(icon).when(Boolean(m), el => el.child(badge))))
        .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ?? "This computer"))
          .when(!connected && !rebuilt && !login, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child("+")))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .when(collapsed, el => el.w(RAIL_CELL).rounded(6).justify_center().tooltip(`New space on ${m ?? "this computer"}`)
          .child(h_flex().size(18).rounded(5).border_1().border_color(t.dim).items_center().justify_center()
            .child(svg("mods/workspace-chrome/plus.svg").size(10))))
        .when(!collapsed, el => el.child(svg("mods/workspace-chrome/plus.svg").size(12)).child("New space there"));
      if (!collapsed && rebuilt) { before += 1; return [head]; }
      const cell = collapsed ? railCell : (el) => el;
      const guidance = !collapsed && login ? [v_flex().px(8).pb(6).gap(3).flex_none()
        .child(div().text_size(11).text_color(t.blocked).child("needs a login: run"))
        .child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(t.muted).child(login))
          .child(div().id(`machine-login-copy-${m}`).flex_none().px(5).py(2).rounded(4)
            .text_size(11).text_color(t.foreground).bg(t.raised).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(login); this.copiedLogin = login; cx.notify(); })
            .child(this.copiedLogin === login ? "Copied" : "Copy")))] : [];
      const listed = section(mine, m);
      const placeholder = mine.length ? [] : [loading(m) ? loadingRow(m) : cell(empty)];
      const items = [cell(head), ...guidance, ...(folded ? [] : [...placeholder, ...listed.items])];
      const first = folded || listed.active < 0 ? -1 : placeholder.length + listed.active;
      if (first >= 0) this.activeAt = before + 1 + guidance.length + first;
      before += items.length;
      return items;
    });
  }

  // マシン1台分の行に、グループの見出しを差し込む。畳んだグループの中のスペースは出さない。
  // active: 選択中のスペースの行(畳んだグループの中なら、その見出し)が items の何番目か。
  section(rows, m, t, collapsed, draw, groups, emptyGroups, sp) {
    const byId = new Map(groups.list.map(g => [g.id, g]));
    const items = [];
    let active = -1;
    let current = null;
    for (const [n, r] of rows.entries()) {
      const g = r.group ? byId.get(r.group) : null;
      if (g && g.id !== current) items.push(this.groupHead(g, rows.filter(x => x.group === g.id), m, t, collapsed, sp));
      current = g?.id ?? null;
      if (g?.folded) {
        if (r.w.active) active = items.length - 1;
        continue;
      }
      if (r.w.active) active = items.length;
      items.push(draw({ ...r, first: r.block !== rows[n - 1]?.block, last: r.block !== rows[n + 1]?.block }));
    }
    for (const g of emptyGroups) items.push(this.groupHead(g, [], m, t, collapsed, sp));
    return { items, active };
  }

  // グループの見出し。クリックで畳む・開く。右クリックでスペースの追加、名前の変更、削除。
  // スペースをここへドラッグすると、そのグループに入る。見出しをドラッグすると、グループごと上下に動く。
  groupHead(g, members, m, t, collapsed, sp) {
    const key = groupKey(g.id, m);
    const id = `group-${g.id}-${m ?? "local"}`;
    const hasActive = members.some(r => r.w.active);
    // 選んだ見出し、または(どの見出しも選んでいないとき)選択中のスペースを畳んで隠している見出しを、選択中の色にする。
    const chosen = this.chosen?.group === g.id && this.chosen.machine === m;
    const selected = chosen || (!this.chosen && g.folded && hasActive);
    const toggle = (_e, cx) => {
      this.chosen = { group: g.id, machine: m, active: sp.find(s => s.active)?.id ?? null };
      toggleFold(g.id);
      cx.notify();
    };
    if (collapsed) {
      return railCell(h_flex().id(id).w(RAIL_CELL).h(g.folded ? 26 : 12).rounded(6).justify_center().items_center()
        .cursor_pointer().hover(s => s.bg(t.hover)).when(selected, el => el.bg(t.selected))
        .tooltip(`${g.name} (${members.length})`)
        .on_click(toggle)
        .on_mouse_down("right", () => openGroupMenu(g.id, m))
        .child(g.folded ? svg("mods/workspace-chrome/folder.svg").size(14).text_color(t.muted) : div().w(16).h(1).bg(t.border)));
    }
    const needs = members.find(r => r.w.status === "blocked") ?? members.find(r => r.w.status === "done");
    const dropping = this.pressed !== null && this.over === key;
    const side = this.over === key ? this.dropSide(key) : null;
    // 下へ動かすときの線は、開いているグループなら最後のスペースの行に出す。
    const line = side === "top" || (side === "bottom" && (g.folded || !members.length)) ? side : null;
    return h_flex().relative().id(id).h(26).flex_none().px(8).gap(7).items_center().rounded(7)
      .text_size(11.5).font_medium().text_color(t.dim)
      .when(selected, el => el.bg(t.selected).text_color(t.foreground))
      .hover(s => s.bg(t.hover))
      .when(dropping, el => el.border_1().border_color(t.accent))
      .when(this.pressedGroup === key && this.over !== null, el => el.opacity(0.5))
      .when(Boolean(line), el => el.child(this.dropLine(t, line)))
      .cursor_pointer()
      .on_mouse_down("left", () => {
        this.pressedGroup = key;
        this.over = null;
      })
      .on_click(toggle)
      .on_mouse_down("right", () => openGroupMenu(g.id, m))
      .on_mouse_move((_e, cx) => {
        if (this.pressedGroup !== null) { this.hoverGroup(key, cx); return; }
        if (this.pressed === null) return;
        const source = sp.find(s => s.id === this.pressed);
        const over = source && (source.machine ?? null) === m ? key : null;
        if (this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        if (this.pressedGroup !== null) { this.dropGroup(key, cx); return; }
        const from = this.pressed;
        const over = this.over;
        if (from === null) return;
        this.pressed = null;
        this.over = null;
        if (over === key) setGroup(from, g.id);
        cx.notify();
      })
      .child(svg(`mods/workspace-chrome/chevron-${g.folded ? "right" : "down"}.svg`).size(11).flex_none())
      .child(div().flex_1().min_w(0).truncate().text_color("#9fd3ee").child(g.name))
      .when(g.folded && Boolean(needs), el => el.child(div().flex_none().text_size(10).text_color(tone(t, needs.w.status)).child("●")));
  }

  row({ w, i, g, tree, group, block, first, last }, t, fill, fromIndex, sp) {
    const side = this.over === block ? this.dropSide(block) : null;
    // グループの上に入る線は見出しに出すので、ここではグループの外のスペースだけ。
    const line = (side === "top" && first && !group) || (side === "bottom" && last) ? side : null;
    const on = w.active;
    const emoji = EMOJI.exec(w.name)?.[0];
    const letters = lettersOn();
    // 一番左のタブ。名前を付けたときだけ、スペース名の右に出す(付けていないタブの名前は「1」なので出さない)。
    const leftmost = (w.tabs ?? []).reduce((a, b) => (a && a.index <= b.index ? a : b), null);
    const firstTab = leftmost?.named ? leftmost : null;
    // 名前の画面で優先度を「高」「中」にしたスペースだけ、その印を出す。グループに入った行とワークツリーの行は
    // 名前の左が空いているので、名前を動かさずにそこ(グループの見出しの矢印の下)に置く。
    const mark = markOf(w.id);
    const roomy = Boolean(group) || Boolean(tree);
    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .when(Boolean(group), (el) => el.pl(GROUP_INDENT))
      .h(tree ? 28 : 30)
      .flex_none()
      .justify_center()
      .rounded(7)
      // グループの見出しを選んでいる間は、選択中のスペースの行に色を付けない。
      .when(on && !this.chosen, (el) => el.bg(t.selected))
      .when(!on || Boolean(this.chosen), (el) => el.hover((s) => s.bg(t.hover)))
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(fromIndex < i, line => line.bottom(0))
          .when(fromIndex > i, line => line.top(0)),
      ))
      .when(Boolean(line), (el) => el.child(this.dropLine(t, line)))
      .on_mouse_down("left", () => {
        this.pressed = w.id;
        this.over = w.id;
      })
      .on_mouse_move((_e, cx) => {
        if (this.pressedGroup !== null) { this.hoverGroup(block, cx); return; }
        if (this.pressed === null) return;
        const source = sp.find(s => s.id === this.pressed);
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
        if (this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        if (this.pressedGroup !== null) { this.dropGroup(block, cx); return; }
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === w.id && from !== w.id) {
          // 落とした先の行と同じグループに入れる(グループの外の行なら、グループから出す)。
          if ((readGroups().of[from] ?? null) !== (group ?? null)) setGroup(from, group ?? null);
          const index = spaces().findIndex(s => s.id === w.id);
          if (index !== -1) run("space.move", { id: from, index: index + 1 });
        } else if (from === w.id) {
          this.chosen = null;
          run("space.select", { id: w.id });
        }
        cx.notify();
      })
      .on_mouse_down("right", () => this.menu(w))
      .when(Boolean(mark) && roomy, el => el.child(markBadge(t, mark).absolute().left(6).top(0).h(tree ? 28 : 30)))
      .child(
        h_flex()
          .gap(9)
          .items_center()
          .min_w(0)
          .overflow_hidden()
          .when(Boolean(tree), el => el.pl(22).child(svg("mods/workspace-chrome/branch.svg").size(13).flex_none().text_color(t.dim)))
          // 左が空いていない行(グループの外のスペース)は、名前を右にずらして印を出す。
          .when(Boolean(mark) && !roomy, el => el.child(markBadge(t, mark)))
          .when(!tree && letters, el => el.child(letterMark(w.name, fill, 18, 10.5)))
          // 色の四角は出さない。名前が絵文字で始まるときだけ、その絵文字を印として出す。
          .when(!tree && !letters && Boolean(emoji), el => el.child(h_flex().w(15).flex_none().items_center().justify_center()
            .child(div().text_size(13).child(emoji))))
          // タブ名は縮めず、行の右端に寄せる。幅が足りないときはスペース名のほうを省略する。
          .child(div().min_w(firstTab ? 0 : SIDE_MIN).truncate().text_color(on ? t.foreground : t.muted)
            .when(Boolean(firstTab), el => el.flex_1()).when(!firstTab, el => el.flex_initial())
            .child(emoji && !tree ? w.name.slice(emoji.length).trimStart() : w.name))
          .when(Boolean(firstTab), el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(firstTab.name)))
          // リポジトリ名・ブランチ名・リモートとのコミット数の差(↑↓)は出さない。
          .when(!firstTab, el => el.child(div().flex_1())),
      );
  }

  compact({ w }, t, fill) {
    const emoji = EMOJI.exec(w.name)?.[0];
    return railCell(h_flex()
      .id(`space-${w.id}`)
      .relative()
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .justify_center()
      .items_center()
      .when(w.active && !this.chosen, (el) => el.bg(t.selected))
      .when(!w.active || Boolean(this.chosen), (el) => el.hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => {
        this.chosen = null;
        run("space.select", { id: w.id });
        cx.notify();
      })
      .on_mouse_down("right", () => this.menu(w))
      .tooltip(w.name)
      // The same mark as the open list (the color dot a size up), so a folded space is still recognised.
      .child(lettersOn() ? letterMark(w.name, fill, 18, 10.5)
        : emoji ? div().text_size(14).child(emoji)
        : div().size(12).rounded(4).bg(fill).opacity(w.active ? 1 : 0.75))
      .child(div().absolute().right(2).text_size(10).text_color(tone(t, w.status)).child(glyph(w.status))));
  }

  rows(t, collapsed, sp) {
    const ms = machines();
    const colors = { ...(shared("space.colors") ?? {}) };
    let changed = false;
    // Absent spaces can be on a machine whose layout has not loaded yet.
    const loaded = sp.length && this.machinesLoaded && ms.length && ms.every(m => m.layout === "ready")
      && this.machines.every(m => m.state === "connected" && ms.some(slot => slot.name === m.name));
    if (loaded) {
      const ids = new Set(sp.map(p => p.id));
      for (const id of Object.keys(colors)) {
        if (ids.has(id)) continue;
        delete colors[id];
        changed = true;
      }
    }
    const counts = new Map(PALETTE.map(([token]) => [token, 0]));
    for (const color of Object.values(colors)) if (counts.has(color)) counts.set(color, counts.get(color) + 1);
    for (const p of sp) {
      if (colors[p.id] || p.name === "~") continue;
      let color = DEFAULT_COLOR;
      for (const [token, count] of counts) if (count < counts.get(color)) color = token;
      colors[p.id] = color;
      counts.set(color, counts.get(color) + 1);
      changed = true;
    }
    if (changed) setShared("space.colors", colors);
    // 名前を聞いて作ったスペースが現れたら、グループに入れ、印を付ける。並べ替えより先に入れておく。
    takeNewSpace(sp);
    // 色と同じく、どのマシンのスペースも読み込めたときだけ、無くなったスペースをグループから外し、印も消す。
    if (loaded) {
      const ids = new Set(sp.map(p => p.id));
      pruneSpaces(ids);
      pruneMarks(ids);
    }
    return this.grouped(t, collapsed, sp, ms, colors);
  }
}
