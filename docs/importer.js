// 依規則把純文字拆成篇、條、方，或拆成一則則心得。不使用 AI。
import { chineseNumber, fold, standard } from "./text.js";

const CN = "〇零一二三四五六七八九十百廿\\d";
const FORMULA_LINE = /^(.{1,24}(?:湯|散|丸|飲|膏|煎|丹|酒|導))方(?:[：:]?)$/u;
const METHOD = new RegExp(`^[右上以][${CN}]+味`);

function headingLevel(line) {
  if (/^#{1,6}\s/.test(line)) return 1;
  if (/[。；，]/.test(line) || [...line].length > 30) return 0;
  if (new RegExp(`^卷(第)?[${CN}上中下]+$`).test(line)) return 2;
  return new RegExp(`(第[${CN}]+[篇章節]?|篇|論|序)([（(].*[)）])?$`).test(line) ? 1 : 0;
}

export function parseHerbs(line) {
  const DOSE = /^(.+?)((?:各)?[一二三四五六七八九十半]+(?:斤|兩|銖|升|合|枚|個|把|尺|錢|分|片|粒|莖|斗|兩半).*)$/u;
  return line.trim().split(/[\s　、]+/).filter(Boolean).map((part) => {
    const m = /^([^（(]+)(?:[（(](.*?)[)）])?$/u.exec(part);
    const [name, note = ""] = m ? [m[1], m[2]] : [part];
    const d = DOSE.exec(name);
    return d ? [d[1], [d[2], note].filter(Boolean).join("，")] : [name, note];
  });
}

export function parseBook(text, id, title) {
  const book = { id, title, chapters: [], formulas: [] };
  let juan = "", chapter = null, item = null, formula = null;
  const open = (name) => { chapter = { juan, title: name, items: [] }; book.chapters.push(chapter); item = formula = null; };
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const level = headingLevel(line);
    if (level === 2) { juan = line; continue; }
    if (level === 1) { open(line.replace(/^#+\s*/, "")); continue; }
    if (!chapter) open("正文");
    const f = FORMULA_LINE.exec(line);
    if (f && item) {
      formula = { clause: item.id, herbs: [], text: [] };
      const same = book.formulas.find((x) => x.name === f[1]);
      if (same) same.versions.push(formula); else book.formulas.push({ name: f[1], versions: [formula] });
      (item.formulas ||= []).push(f[1]);
      continue;
    }
    if (formula && !formula.herbs.length && !/[。]/.test(line)) { formula.herbs = parseHerbs(line); continue; }
    if (formula && !formula.text.length && METHOD.test(line)) { formula.text.push(line); continue; }
    formula = null;
    const m = new RegExp(`^(?:第\\s*([${CN}]+)\\s*條|(\\d+)\\s*[.、．:：)）])\\s*[：:]?\\s*(.+)$`, "u").exec(line);
    const no = m ? chineseNumber(m[1] || m[2]) : NaN;
    item = { id: `p${book.chapters.length}-${chapter.items.length + 1}`, text: m ? m[3] : line };
    if (no) item.no = no;
    chapter.items.push(item);
  }
  book.chapters = book.chapters.filter((c) => c.items.length);
  return book;
}

// 心得裡寫到的「第 12 條」或方名 → 連結目標
export function findLinks(text, books) {
  const out = [];
  const main = books[0];
  const nos = new Map(books.flatMap((b) => b.chapters.flatMap((c) => c.items.filter((i) => i.no && b === main).map((i) => [i.no, i.id]))));
  for (const m of text.matchAll(new RegExp(`第?\\s*([${CN}]+)\\s*[條条]`, "gu"))) {
    const id = nos.get(chineseNumber(m[1]));
    if (id) out.push(`c-${main.id}-${id}`);
  }
  let rest = fold(text);
  const names = books.flatMap((b) => b.formulas.map((f, i) => ({ key: `f-${b.id}-${i}`, name: fold(standard(f.name)) })))
    .sort((a, b) => b.name.length - a.name.length);
  for (const { key, name } of names) {
    if (rest.includes(name)) { out.push(key); rest = rest.replaceAll(name, "　"); }
  }
  return [...new Set(out)];
}

// 空行分段；第一行很短、沒有句號時當作標題
export function parseNotes(text, books) {
  return text.replace(/\r\n?/g, "\n").split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean).map((block) => {
    const [first, ...more] = block.split("\n");
    const head = more.length && [...first].length <= 30 && !/[。，；]/.test(first);
    const body = head ? more.join("\n") : block;
    return { title: head ? first.replace(/^#+\s*/, "") : "", body, links: findLinks(block, books) };
  });
}
