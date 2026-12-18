// スペース名の左に出す「高」(赤)と「中」(緑)の印。印を付けたスペースを shared の "space.high" に保存する。
//   { <スペースの id>: "high" | "mid" }
// 「中」を足す前は「高」を true で保存していたので、true も「高」として読む。

import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { setShared, shared } from "herdr";

const KEY = "space.high";

// 印の種類。名前の画面のチェックはこの順に並べる。color はテーマの色の名前。
export const MARKS = [
  { id: "high", label: "高", color: "ansi1" },
  { id: "mid", label: "中", color: "ansi2" },
];

function readMarks() {
  const saved = shared(KEY);
  return saved && typeof saved === "object" ? saved : {};
}

// space に付けた印の id。付けていなければ null。
export function markOf(space) {
  const saved = readMarks()[space];
  if (saved === true) return "high";
  return MARKS.some(m => m.id === saved) ? saved : null;
}

// mark が null なら印を外す。
export function setMark(space, mark) {
  const next = { ...readMarks() };
  if (mark) next[space] = mark;
  else delete next[space];
  setShared(KEY, next);
}

// もう無いスペースの印を消す。
export function pruneMarks(ids) {
  const saved = readMarks();
  const kept = Object.fromEntries(Object.entries(saved).filter(([space]) => ids.has(space)));
  if (Object.keys(kept).length !== Object.keys(saved).length) setShared(KEY, kept);
}

// 色の四角があった場所と同じ幅に、印の文字を出す。
export function markBadge(t, mark) {
  const { label, color } = MARKS.find(m => m.id === mark);
  return h_flex().w(15).flex_none().items_center().justify_center()
    .child(div().text_size(12.5).font_bold().text_color(t[color]).child(label));
}
