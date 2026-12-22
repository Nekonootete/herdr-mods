// スペースのグループ。グループの一覧と、どのスペースがどのグループに入っているかを
// shared の "space.groups" に保存する。
//   { list: [{ id: "g...", name: "DR", folded: false }], of: { <スペースの id>: <グループの id> } }

import { div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { closeOverlay, openOverlay, props, run, setShared, shared, spaces } from "herdr";
import { MARKS, markOf, setMark } from "./high.js";

export const MOD = "sheet-side-groups";
const KEY = "space.groups";
const ROW = 31;

const icon = (name, size) => svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();

export function readGroups() {
  const saved = shared(KEY);
  const list = Array.isArray(saved?.list)
    ? saved.list.filter(g => g && typeof g.id === "string" && typeof g.name === "string")
    : [];
  const ids = new Set(list.map(g => g.id));
  const of = {};
  for (const [space, group] of Object.entries(saved?.of ?? {})) if (ids.has(group)) of[space] = group;
  return { list, of };
}

const write = (groups) => setShared(KEY, groups);

export function createGroup(name, space) {
  const { list, of } = readGroups();
  const id = `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  write({ list: [...list, { id, name, folded: false }], of: space ? { ...of, [space]: id } : of });
}

export function renameGroup(id, name) {
  const { list, of } = readGroups();
  write({ list: list.map(g => g.id === id ? { ...g, name } : g), of });
}

// グループだけを消す。入っていたスペースは閉じず、グループの外に出る。
export function deleteGroup(id) {
  const { list, of } = readGroups();
  write({ list: list.filter(g => g.id !== id), of: Object.fromEntries(Object.entries(of).filter(([, g]) => g !== id)) });
}

// グループの一覧の中で、id を target の位置へ移す。スペースの無いグループの並びはこの一覧の順で決まる。
export function moveGroup(id, target) {
  const { list, of } = readGroups();
  const from = list.findIndex(g => g.id === id);
  const to = list.findIndex(g => g.id === target);
  if (from < 0 || to < 0 || from === to) return;
  const next = [...list];
  next.splice(to, 0, next.splice(from, 1)[0]);
  write({ list: next, of });
}

// group が null ならグループから出す。
export function setGroup(space, group) {
  const { list, of } = readGroups();
  const next = { ...of };
  if (group) next[space] = group;
  else delete next[space];
  write({ list, of: next });
}

export function toggleFold(id) {
  const { list, of } = readGroups();
  write({ list: list.map(g => g.id === id ? { ...g, folded: !g.folded } : g), of });
}

// もう無いスペースの割り当てを消す。
export function pruneSpaces(ids) {
  const { list, of } = readGroups();
  const kept = Object.fromEntries(Object.entries(of).filter(([space]) => ids.has(space)));
  if (Object.keys(kept).length !== Object.keys(of).length) write({ list, of: kept });
}

// 次にできるスペースを入れるグループと、付ける印(「高」か「中」)。名前の入力画面とサイドバーは別のコピーだが、
// モジュールはコピーどうしで共有されるので、ここに置いて受け渡す。
let incoming = null;

// name のスペースを作る。machine が undefined なら、作るマシンは space.new に任せる(選択中のスペースのマシン)。
// null はこのコンピューター。できたスペースは、サイドバーが takeNewSpace で group に入れ、mark があれば印を付ける。
// space.new はできたスペースの id を返さない。
function createSpace({ group, machine, name, mark }) {
  incoming = { group, machine, name, mark, before: new Set(spaces().map(s => s.id)), until: Date.now() + 10000 };
  run("space.new", machine === undefined ? { name } : { name, machine: machine ?? "" });
}

// createSpace で作ったスペースが現れたら、そのグループに入れて畳んであれば開き、印を付ける。
// 10秒たっても現れなければ(作れなかったときなど)待つのをやめる。
export function takeNewSpace(sp) {
  if (!incoming) return;
  const { group, machine, name, mark, before, until } = incoming;
  if (Date.now() > until) { incoming = null; return; }
  const fresh = sp.filter(s => !before.has(s.id) && (machine === undefined || (s.machine ?? null) === machine));
  const space = fresh.find(s => s.name === name) ?? fresh[0];
  if (!space) return;
  incoming = null;
  if (mark) setMark(space.id, mark);
  const { list, of } = readGroups();
  if (!group || !list.some(g => g.id === group)) return;
  write({ list: list.map(g => g.id === group ? { ...g, folded: false } : g), of: { ...of, [space.id]: group } });
}

// 新しいグループ(space を渡すとそのスペースを入れる)、または group の名前を変える入力画面。
export function openNameDialog({ group, space } = {}) {
  openOverlay({ mod: MOD, kind: "dialog", width: 340, props: { menu: "group-name", group, space } });
}

// 新しいスペースの名前を聞く画面。group が null ならグループの外に作る。
// machine はグループに入れるときにスペースを作るマシン(null はこのコンピューター)。
export function openSpaceNameDialog({ group, machine }) {
  openOverlay({ mod: MOD, kind: "dialog", width: 340, props: { menu: "space-name", group, machine } });
}

// スペースの名前と印(「高」か「中」)を変える画面。
export function openSpaceRenameDialog(space) {
  openOverlay({ mod: MOD, kind: "dialog", width: 340, props: { menu: "space-rename", space } });
}

export function openSpaceGroupMenu(space) {
  const { list, of } = readGroups();
  const items = list.length + 1 + (of[space] ? 1 : 0);
  openOverlay({ mod: MOD, kind: "popup", width: 216, height: 10 + ROW * items + 9,
    props: { menu: "group-move", space } });
}

// machine は見出しのマシン(null はこのコンピューター)。New space でスペースを作るマシンになる。
export function openGroupMenu(group, machine) {
  openOverlay({ mod: MOD, kind: "popup", width: 200, height: 10 + ROW * 3 + 9,
    props: { menu: "group-actions", group, machine: machine ?? null } });
}

// スペースの「Move to group」と、グループ見出しの右クリックで開くメニュー。
export class GroupMenu {
  constructor(options, cx) {
    this.options = options;
    this.at = 0;
    this.focus = cx.focus_handle();
    this.focus.focus();
  }

  items() {
    const close = () => closeOverlay(props().overlay);
    const { list, of } = readGroups();
    if (this.options.menu === "group-actions") {
      const id = this.options.group;
      const machine = this.options.machine ?? null;
      return [
        // サイドバーの New space ボタンで、このグループの見出しを選んでいたときと同じ。
        { label: "New space", icon: "plus", action: () => { close(); openSpaceNameDialog({ group: id, machine }); } },
        { label: "Rename group", icon: "square-pen", action: () => { close(); openNameDialog({ group: id }); } },
        { label: "Delete group", icon: "x", separated: true, action: () => { close(); deleteGroup(id); } },
      ];
    }
    const space = this.options.space;
    const current = of[space] ?? null;
    return [
      ...list.map(g => ({ label: g.name, icon: "folder", checked: g.id === current,
        action: () => { close(); setGroup(space, g.id); } })),
      { label: "New group…", icon: "folder-plus", action: () => { close(); openNameDialog({ space }); } },
      ...(current ? [{ label: "Remove from group", icon: "minus", separated: true,
        action: () => { close(); setGroup(space, null); } }] : []),
    ];
  }

  render(t) {
    const menu = this.items();
    return v_flex().id("group-menu").track_focus(this.focus).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "escape") closeOverlay(props().overlay);
        else if (e.key === "up" || e.key === "down") this.at = (this.at + (e.key === "down" ? 1 : menu.length - 1)) % menu.length;
        else if (e.key === "enter") menu[this.at]?.action();
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .children(menu.map((item, i) => {
        const row = h_flex().id(`group-menu-item-${i}`).h(ROW).px(8).gap(9).rounded(7).items_center().flex_none()
          .text_color(t.foreground).when(i === this.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
          .on_click((_e, cx) => { this.at = i; item.action(); cx.notify(); })
          .child(icon(item.icon, 14).text_color(t.muted))
          .child(div().flex_1().truncate().child(item.label))
          .when(Boolean(item.checked), el => el.child(icon("check", 14)));
        return item.separated ? v_flex().flex_none().child(div().mx(7).my(4).h(1).bg(t.border)).child(row) : row;
      }));
  }
}

// グループの名前、新しいスペースの名前(menu が "space-name")、またはスペースの名前の変更
// (menu が "space-rename")を入れる画面。スペースのときは「高」か「中」を付けるかも選ぶ。
// Enter で保存、Esc でやめる。
export class NameDialog {
  constructor(options, cx) {
    this.options = options;
    this.forSpace = options.menu === "space-name";
    this.renaming = options.menu === "space-rename";
    const group = options.group && !this.forSpace ? readGroups().list.find(g => g.id === options.group) : null;
    const target = this.renaming ? spaces().find(s => s.id === options.space) : null;
    this.text = target?.name ?? group?.name ?? "";
    this.original = this.text.trim();
    this.mark = this.renaming ? markOf(options.space) : null;
    this.input = InputState.new({ value: this.text });
    if (this.text) this.input.set_selected_range({ start: 0, end: this.text.length });
    this.input.on("change", (_e, cx) => { this.text = this.input.value(); cx.notify(); });
    this.input.on("submit", () => this.submit());
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
    this.handle = cx.focus_handle();
  }

  submit() {
    const name = this.text.trim();
    const { group, space, machine } = this.options;
    if (this.renaming) {
      closeOverlay(props().overlay);
      if (!spaces().some(s => s.id === space)) return;
      // 名前を変えたときだけ送る。Herdr が付けた名前のまま送ると、その名前で固定されてしまう。
      // 空にすると Herdr が付ける名前に戻る。
      if (name !== this.original) run("space.rename", { id: space, name });
      if (this.mark !== markOf(space)) setMark(space, this.mark);
      return;
    }
    if (!name) return;
    closeOverlay(props().overlay);
    // グループの外なら、作るマシンは space.new に任せる(選択中のスペースのマシン)。
    if (this.forSpace) createSpace({ group: group ?? null, machine: group ? machine ?? null : undefined, name, mark: this.mark });
    else if (group) renameGroup(group, name);
    else createGroup(name, space && spaces().some(s => s.id === space) ? space : null);
  }

  // 付けられる印は1つだけ。チェックした印をもう一度押すと外す。
  toggleMark(mark, cx) {
    this.mark = this.mark === mark ? null : mark;
    this.input.focus();
    cx.notify();
  }

  // 優先度の「高」「中」のチェック。「優先度」の右に横に並べる。
  markChecks(t) {
    return h_flex().mt(14).gap(18).items_center()
      .child(div().text_size(11.5).text_color(t.dim).child("優先度"))
      .children(MARKS.map(({ id, label }) => {
        const on = this.mark === id;
        return h_flex().id(`space-mark-${id}`).gap(8).items_center().cursor_pointer()
          .on_click((_e, cx) => this.toggleMark(id, cx))
          .child(h_flex().size(16).flex_none().items_center().justify_center().rounded(4).border_1()
            .border_color(on ? t.solid : t.input).bg(on ? t.solid : t.background)
            .when(on, el => el.child(icon("check", 12).text_color(t.solid_foreground))))
          .child(div().text_size(12.5).child(label));
      }));
  }

  render(t) {
    const p = props() ?? {};
    const ready = this.renaming || this.text.trim().length > 0;
    const title = this.renaming ? "Rename space"
      : this.forSpace
        ? this.options.group ? `New space in ${readGroups().list.find(g => g.id === this.options.group)?.name ?? "group"}` : "New space"
        : this.options.group ? "Rename group" : "New group";
    const button = (id, text, primary, action) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium()
      .when(primary && !ready, el => el.opacity(0.5))
      .when(!primary || ready, el => el.cursor_pointer().hover(s => s.opacity(0.88)))
      .on_click(action).child(text);
    return v_flex().id("group-name").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); } })
      .w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground)
      .child(h_flex().items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().child(title))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(div().pt(16).pb(7).text_size(11.5).text_color(t.dim).child("Name"))
      .child(Input.new(this.input).h(36).px(10).rounded(9).border_1().border_color(t.accent).bg(t.background)
        .text_size(12.8).text_color(t.foreground))
      .when(this.forSpace || this.renaming, el => el.child(this.markChecks(t)))
      .child(h_flex().pt(20).gap(8).justify_end()
        .child(button("group-name-cancel", "Cancel", false, () => closeOverlay(p.overlay)))
        .child(button("group-name-save", "Save", true, () => this.submit())));
  }
}
