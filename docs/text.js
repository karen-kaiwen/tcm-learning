// 文字處理：異體字、簡繁比對、搜尋與計次。全部在瀏覽器執行，不會送出任何內容。
import S2T from "./s2t.js";

// 底本用字 → 通行字（一對一，只影響顯示與比對，原始資料不變）
const GLYPH = Object.fromEntries(
  ("脉脈 𤼵發 𤍠熱 隂陰 㣲微 黄黃 煑煮 觧解 内內 虗虛 胷胸 夲本 𫝆今 𦀇經 强強 来來 𨵿關 絶絕 脇脅 靣面 䧟陷 " +
   "脾 𭃡初 将將 𤷒痹 爲為 𠘧几 竒奇 𢖍衡 髪髮 賛贊 埿泥 冝宜 荅答 温溫 荣榮 痺痹 衞衛 烟煙 裩褌")
    .split(" ").map((p) => [...p]),
);
// 意義相同、常互相替代的字：開啟「異體字合併」時視為同一字
const MERGE = Object.fromEntries(
  "硬鞕 咳欬 澀濇 里裏 裡裏 癢痒 沉沈 讝譫 蝱虻".split(" ").map((p) => [...p]),
);
const PHRASES = [["黃耆", "黃芪"], ["瓜蔞", "栝蔞", "栝樓", "括蔞"]];

const s2t = new Map();
for (const row of S2T.split(",")) {
  const [s, ...t] = [...row];
  s2t.set(s, t);
}

const glyph = (c) => GLYPH[c] || c;
// 只用於簡體的字先轉成繁體（「发」→「發」）；繁體也使用的字（「干」「后」）保持不變
const toTraditional = (c) => { const t = s2t.get(c); return t && !t.includes(c) ? t[0] : c; };
const plainFold = (c) => glyph(toTraditional(c));
const merged = (c) => { const g = plainFold(c); return MERGE[g] || g; };

export const NOTE = /⟦(.*?)⟧/gu;
export const stripNotes = (s) => s.replace(NOTE, "");
export const standard = (s) => [...s].map(glyph).join("");
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");

export function fold(text, merge = true) {
  return [...text].map(merge ? merged : plainFold).join("");
}

// 一個查詢字可能對應的字：本字、簡體對應的繁體、異體
function charPattern(c, merge) {
  const f = merge ? merged : plainFold;
  const set = new Set([c, ...(s2t.get(c) || [])].map(f));
  const list = [...set].map(escRe);
  return list.length > 1 ? `[${list.join("")}]` : list[0];
}

const plain = (word, merge) => [...word].map((c) => charPattern(c, merge)).join("");

export function pattern(word, merge = true) {
  if (merge) {
    const chars = [...word];
    for (const group of PHRASES) {
      for (let i = 0; i + 2 <= chars.length; i++) {
        const re = new RegExp(`^${plain(chars.slice(i, i + 2).join(""), true)}$`, "u");
        if (!group.some((w) => re.test(fold(w)))) continue;
        const any = `(?:${group.map((w) => plain(w, true)).join("|")})`;
        return plain(chars.slice(0, i).join(""), true) + any + plain(chars.slice(i + 2).join(""), true);
      }
    }
  }
  return plain(word, merge);
}

export const matcher = (word, merge = true) => new RegExp(pattern(word, merge), "gu");

export function count(text, re, merge = true) {
  return (fold(stripNotes(text), merge).match(re) || []).length;
}

// 把符合的位置標成 <mark>。text 是要顯示的字串；fold 為逐字一對一，位置可直接對回。
export function highlight(text, regexes, merge = true) {
  const chars = [...text];
  const folded = chars.map(merge ? merged : plainFold);
  const joined = folded.join("");
  const at = []; // UTF-16 位置 → 第幾個字
  folded.forEach((c, i) => { for (let k = 0; k < c.length; k++) at.push(i); });
  const on = new Array(chars.length).fill(false);
  for (const re of regexes) {
    for (const m of joined.matchAll(re)) {
      if (!m[0]) continue;
      for (let i = at[m.index]; i <= at[m.index + m[0].length - 1]; i++) on[i] = true;
    }
  }
  let html = "", open = false;
  chars.forEach((c, i) => {
    if (on[i] !== open) { html += open ? "</mark>" : "<mark>"; open = on[i]; }
    html += esc(c);
  });
  return html + (open ? "</mark>" : "");
}

const DIGIT = "〇一二三四五六七八九";
export function chineseNumber(s) {
  if (/^\d+$/.test(s)) return +s;
  let total = 0, n = 0;
  for (const c of s.replace(/零/g, "〇")) {
    if (c === "百") { total += (n || 1) * 100; n = 0; }
    else if (c === "十") { total += (n || 1) * 10; n = 0; }
    else if (c === "廿") { total += 20; n = 0; }
    else if (DIGIT.includes(c)) n = DIGIT.indexOf(c);
    else return NaN;
  }
  return total + n;
}

// 「一兩十六銖」「半斤」「一兩半」→ 兩數；不是重量就回傳 null
export function liang(dose) {
  const UNIT = { 斤: 16, 兩: 1, 銖: 1 / 24 };
  let sum = 0, found = false;
  for (const m of dose.matchAll(/([一二三四五六七八九十半]+)([斤兩銖])(半?)/gu)) {
    const n = m[1] === "半" ? 0.5 : chineseNumber(m[1]);
    sum += (n + (m[3] ? 0.5 : 0)) * UNIT[m[2]];
    found = true;
  }
  return found ? sum : null;
}
