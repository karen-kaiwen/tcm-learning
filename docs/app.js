import { openStore, trial } from "./store.js";
import { chineseNumber, count, esc, fold, highlight, liang, matcher, NOTE, standard, stripNotes } from "./text.js";
import { DEFAULT_TABLE, detect, mask, parseTable, rank } from "./symptoms.js";
import { findLinks, parseBook, parseNotes } from "./importer.js";

// 隨網站附上的書。內容更新時，rev 要和 tools/build_books.py 裡的一起加一
const BUILTIN = [{ id: "shl", rev: 2, file: "data/shanghan.json" }, { id: "gl", rev: 1, file: "data/guilin.json" }];
const isBuiltin = (id) => BUILTIN.some((b) => b.id === id);

const $ = (sel, root = document) => root.querySelector(sel);
const main = $("#main");
let store, books = [], notes = [], records = [], settings = {};
let clauses = [];           // 全部條文：{ key, book, chapter, label, no, text, formulas }
let formulas = [];          // 全部方劑：{ key, book, name, versions }
let byKey = new Map();
let original = false;       // true = 顯示底本原字
let gram = 3;               // 1 兩折算克數
const last = { q: "", stats: "惡寒、惡風、汗出、桂枝", symptom: {} };

const NAV = [["home", "搜尋"], ["read", "原文"], ["formulas", "方劑"], ["symptoms", "症狀查書"], ["stats", "字詞統計"], ["notes", "心得"], ["data", "資料"]];
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const newId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const show = (s) => (original ? s : standard(s));
const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem("tcm-kb-ui:" + k); localStorage.setItem("tcm-kb-ui:" + k, v); } catch { /* 無法使用時不記住偏好 */ } return null; };

let toastTimer;
function toast(msg) {
  $("#toast").textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("#toast").textContent = ""; }, 4000);
}
function ask(msg) {
  const d = $("#ask");
  $("p", d).textContent = msg;
  d.returnValue = "no";
  d.showModal();
  return new Promise((done) => {
    d.onclick = (e) => { if (e.target.value) d.close(e.target.value); };
    d.onclose = () => done(d.returnValue === "yes");
  });
}
// 存取失敗時告訴使用者，不讓輸入內容消失
async function attempt(fn, button) {
  if (button) button.disabled = true;
  try { await fn(); return true; }
  catch (e) { toast("沒有存成功：" + e.message); return false; }
  finally { if (button) button.disabled = false; }
}

// ── 資料整理 ─────────────────────────────────────────
function index() {
  clauses = []; formulas = []; byKey = new Map();
  for (const book of books) {
    book.formulas.forEach((f, i) => formulas.push({ ...f, key: `f-${book.id}-${i}`, book, label: standard(f.name), folded: fold(f.name) }));
    book.chapters.forEach((ch, ci) => ch.items.forEach((it, i) => {
      if (!/^[\w-]+$/.test(it.id)) return; // id 會進網址與屬性，格式不對的不收
      const label = it.no || it.ref ? `第 ${it.no || it.ref} 條` : `${shortTitle(ch.title)} ${i + 1}`;
      clauses.push({ ...it, key: `c-${book.id}-${it.id}`, book, chapter: ch, ci, label });
    }));
  }
  const names = [...formulas].sort((a, b) => b.folded.length - a.folded.length);
  const own = new Map(books.map((b) => [b, new Set(formulas.filter((f) => f.book === b).map((f) => f.folded))]));
  for (const c of clauses) {
    let rest = fold(stripNotes(c.text));
    c.mentions = [];
    // 本條下附的方一定算；其餘依方名比對，長的方名優先
    for (const n of c.formulas || []) c.mentions.push(formulas.find((f) => f.book === c.book && f.name === n).key);
    for (const f of names) {
      if (rest.includes(f.folded) && (f.book === c.book || !own.get(c.book).has(f.folded))) {
        rest = rest.replaceAll(f.folded, "　");
        if (!c.mentions.includes(f.key)) c.mentions.push(f.key);
      }
    }
    byKey.set(c.key, c);
  }
  for (const f of formulas) byKey.set(f.key, f);
}
const shortTitle = (t) => standard(t).replace(/^辨(?!脈法)/, "").replace(/病?脈證並治/, "").replace(/第[一二三四五六七八九十]+$/, "");
const short = (book) => book.short || standard(book.title);
const inBook = (book, text) => (books.length > 1 ? short(book) + " " : "") + text;
const linkLabel = (key) => { const x = byKey.get(key); return x ? (x.versions ? x.label : inBook(x.book, x.label)) : "（已刪除的條文）"; };
// 查詢範圍：全部的書或其中一本，各頁共用
const scope = () => { const id = pref("scope"); return books.some((b) => b.id === id) ? id : ""; };
const inScope = (x) => !scope() || x.book.id === scope();
const scopePicker = () => (books.length > 1 ? `<label class="scope">範圍<select id="scope"><option value="">全部的書</option>${books.map((b) => `<option value="${b.id}"${b.id === scope() ? " selected" : ""}>${esc(standard(b.title))}</option>`).join("")}</select></label>` : "");
const bindScope = (redraw) => { if ($("#scope")) $("#scope").onchange = (e) => { pref("scope", e.target.value); redraw(); }; };
const notesFor = (key) => notes.filter((n) => n.links.includes(key));
const byDate = (a, b) => (b.date + b.id).localeCompare(a.date + a.id);

// ── 共用片段 ─────────────────────────────────────────
function classic(text, res = []) {
  // 夾注以小字顯示；本文標示符合的字
  return text.split(NOTE).map((part, i) => (i % 2 ? `<small>（${esc(show(part))}）</small>` : highlight(show(part), res))).join("").replace(/\n/g, "<br>");
}
const formulaLinks = (keys, named = false) => keys.map((k) => `<a class="badge" href="#${k}">${esc(named ? inBook(byKey.get(k).book, linkLabel(k)) : linkLabel(k))}</a>`).join(" ");
function clauseRow(c, res = [], extra = "", named = true) {
  const n = notesFor(c.key).length;
  return `<div class="clause" id="row-${c.key}"><a class="no" href="#${c.key}">${named && books.length > 1 ? `<small>${esc(short(c.book))}</small> ` : ""}${esc(c.label)}</a><div>
    <p class="classic">${classic(c.text, res)}</p>${extra}
    ${c.mentions.length || n ? `<div class="row">${formulaLinks(c.mentions)}${n ? `<a class="badge" href="#${c.key}">心得 ${n}</a>` : ""}</div>` : ""}</div></div>`;
}
function herbsTable(v) {
  // 「各三兩」寫在最後一味，往前補給沒有寫劑量的藥
  const own = v.herbs.map(([, d]) => ({ each: /各/.test(d), n: liang(d), dose: /[一二三四五六七八九十半]+[^，]*/.exec(d)?.[0] }));
  return `<div class="scroll"><table><thead><tr><th>藥名</th><th>原文劑量與炮製</th><th class="n">約合克數</th></tr></thead><tbody>${v.herbs.map(([h, d], i) => {
    let n = own[i].n, shared = "";
    if (n === null && !/[一二三四五六七八九十半]+(枚|個|升|合|把|尺|莖|片)/.test(d)) {
      const j = own.findIndex((o, k) => k > i && o.dose);
      if (j > 0 && own[j].each) { n = own[j].n; shared = "，同「" + /各[^，]*/.exec(v.herbs[j][1])[0] + "」"; }
    }
    return `<tr><td class="herb">${esc(show(h))}</td><td>${esc(show(d))}${shared ? `<span class="muted">${esc(show(shared.slice(d ? 0 : 1)))}</span>` : ""}</td><td class="n">${n === null ? "—" : (n * gram).toFixed(1).replace(/\.0$/, "") + " g"}</td></tr>`;
  }).join("")}</tbody></table></div>`;
}
function noteCard(n) {
  return `<article class="note" data-note="${esc(n.id)}">${n.title ? `<h3>${esc(n.title)}</h3>` : ""}<p>${esc(n.body)}</p>
    <div class="row"><span class="muted">${esc(n.date)}</span>${n.links.map((k) => `<a class="badge" href="#${esc(k)}">${esc(linkLabel(k))}</a>`).join("")}${(n.tags || []).map((t) => `<span class="badge">#${esc(t)}</span>`).join("")}
    <button class="link" data-edit="${esc(n.id)}">修改</button><button class="link" data-del="${esc(n.id)}">刪除</button></div></article>`;
}
function noteForm(n = {}, link = "") {
  const key = "draft:" + (n.id || link || "free");
  const draft = JSON.parse(pref(key) || "null") || n;
  return `<form class="card noteform" data-id="${esc(n.id || "")}" data-link="${esc(link)}" data-draft="${esc(key)}">
    <h3>${n.id ? "修改心得" : "寫心得"}</h3>
    <label>標題（可不填）<input name="title" value="${esc(draft.title)}"></label>
    <label>內文<textarea name="body" required rows="6">${esc(draft.body)}</textarea></label>
    <label>標籤（用頓號分開，可不填）<input name="tags" value="${esc(Array.isArray(draft.tags) ? draft.tags.join("、") : draft.tags)}"></label>
    <p class="muted">內文寫到「第 12 條」或方名，會自動連結過去。</p>
    <div class="row"><button>儲存心得</button>${n.id ? '<button type="button" class="ghost" data-cancel>取消</button>' : ""}</div></form>`;
}
function bindNotes(root, redraw) {
  root.querySelectorAll(".noteform").forEach((f) => {
    const { id, link, draft } = f.dataset;
    f.onsubmit = async (e) => {
      e.preventDefault();
      const old = notes.find((n) => n.id === id);
      const body = f.elements.body.value.trim();
      if (!body) return;
      const title = f.elements.title.value.trim();
      const auto = findLinks(title + "\n" + body, books);
      const row = {
        id: id || newId("n"), title, body, date: old?.date || today(),
        tags: f.elements.tags.value.split(/[、,，\s]+/).filter(Boolean),
        pinned: old ? old.pinned || [] : link ? [link] : [],
      };
      row.links = [...new Set([...row.pinned, ...auto])];
      if (await attempt(() => store.put("notes", row), $("button", f))) {
        notes = [...notes.filter((n) => n.id !== row.id), row].sort(byDate);
        pref(draft, "");
        toast("心得已儲存");
        redraw();
      }
    };
    f.oninput = () => pref(draft, JSON.stringify({ title: f.elements.title.value, body: f.elements.body.value, tags: f.elements.tags.value }));
    const cancel = $("[data-cancel]", f);
    if (cancel) cancel.onclick = () => { pref(draft, ""); redraw(); };
  });
  root.querySelectorAll("[data-edit]").forEach((b) => { b.onclick = () => {
    const card = b.closest("[data-note]");
    card.outerHTML = noteForm(notes.find((n) => n.id === b.dataset.edit));
    bindNotes(root, redraw);
  }; });
  root.querySelectorAll("[data-del]").forEach((b) => { b.onclick = async () => {
    if (!await ask("確定刪除這則心得？刪除後無法復原。")) return;
    if (await attempt(() => store.remove("notes", b.dataset.del))) { notes = notes.filter((n) => n.id !== b.dataset.del); redraw(); }
  }; });
}

// ── 搜尋 ─────────────────────────────────────────────
function home() {
  main.innerHTML = `<section class="hero"><div class="find"><h1><span>搜尋條文、方劑</span><span>和自己的心得</span></h1>
    <input id="q" type="search" autocomplete="off" aria-label="搜尋" placeholder="輸入字詞或條號，例如：往來寒熱、桂枝湯、第 12 條" value="${esc(last.q)}">
    <div class="row"><span class="muted">試試</span>${["往來寒熱", "桂枝湯", "心下痞 嘔", "96"].map((w) => `<button class="chip" data-w="${w}">${w}</button>`).join("")}</div>
    ${scopePicker()}</div>${folio()}</section><div id="trial"></div><div id="results" class="card"></div>`;
  const q = $("#q");
  // 開始搜尋就收起書頁，讓結果靠近搜尋框
  const run = () => { last.q = q.value; $(".hero").classList.toggle("searching", !!q.value.trim()); results(q.value.trim()); };
  q.oninput = run;
  offerTrial();
  bindScope(run);
  main.querySelectorAll("[data-w]").forEach((b) => { b.onclick = () => { q.value = b.dataset.w; run(); q.focus(); }; });
  run();
}
// 首頁的宋版書頁：每天換一條宋本條文，直排，點了打開該條
const hanNumber = (n) => { const d = "〇一二三四五六七八九", h = Math.floor(n / 100), t = Math.floor(n / 10) % 10, u = n % 10; return (h ? d[h] + "百" : "") + (t ? (t === 1 && !h ? "" : d[t]) + "十" : h && u ? "〇" : "") + (u ? d[u] : ""); };
function folio() {
  const pool = clauses.filter((c) => c.book.id === "shl" && c.no && c.mentions.length && stripNotes(c.text).length > 32 && stripNotes(c.text).length < 63 && !c.text.includes("\n"));
  if (!pool.length) return "";
  const now = new Date();
  const c = pool[(Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 864e5) * 37) % pool.length];
  return `<a class="folio" href="#${c.key}" aria-label="今日一條：傷寒論${esc(c.label)}"><span class="leaf"><b>第${hanNumber(+c.no)}條</b>${esc(standard(stripNotes(c.text)))}</span><span class="spine"><i></i>傷寒論<em>${esc(shortTitle(c.chapter.title))}</em><i></i></span></a>`;
}
// 登入後，若這個瀏覽器還留著試用期間的資料，詢問要不要搬上雲端
function offerTrial() {
  if (store.mode !== "supabase") return;
  const old = trial.read();
  const total = Object.values(old).reduce((n, rows) => n + rows.length, 0);
  if (!total) return;
  $("#trial").innerHTML = `<div class="notice row"><span class="grow">這個瀏覽器裡有試用期間的資料：心得 ${old.notes.length} 則、症狀紀錄 ${old.symptom_records.length} 筆、匯入的書 ${old.books.length} 本。</span><button id="tmove">搬上雲端</button><button class="ghost" id="tdrop">不要了，刪除</button></div>`;
  $("#tmove").onclick = async (e) => {
    const moved = await attempt(async () => {
      const cloud = { books, notes, symptom_records: records, settings: Object.values(settings) };
      // 雲端已有同一筆就保留雲端的，不覆蓋
      for (const [t, rows] of Object.entries(old)) for (const row of rows) if (!cloud[t].some((x) => x.id === row.id)) await store.put(t, row);
    }, e.target);
    if (!moved) return;
    trial.clear();
    await load();
    home();
    toast("已搬上雲端");
  };
  $("#tdrop").onclick = async () => { if (await ask("確定刪除這個瀏覽器裡的試用資料？刪除後無法復原。")) { trial.clear(); home(); } };
}
function results(q, limit = 40) {
  const box = $("#results");
  if (!q) {
    box.innerHTML = `<h2>書架</h2>${books.map((b) => `<div class="row"><a href="#read-${b.id}-0"><strong>${esc(standard(b.title))}</strong></a><span class="muted">${esc([b.dynasty, b.author].filter(Boolean).join(" · "))}　${b.chapters.length} 篇 · ${b.chapters.reduce((n, c) => n + c.items.length, 0)} 段條文 · ${b.formulas.length} 方</span></div>`).join("")}
      ${notes.length ? `<h2>最近的心得</h2>${notes.slice(0, 3).map(noteCard).join("")}` : '<p class="muted">還沒有心得。打開任一條條文，就能在旁邊寫。</p>'}`;
    bindNotes(box, () => results(q));
    return;
  }
  const no = /^第?\s*([\d〇一二三四五六七八九十百]+)\s*[條条]?$/u.exec(q);
  const ref = /^第?\s*(\d+\.\d+)\s*[條条]?$/u.exec(q);
  const exact = clauses.filter((c) => inScope(c) && (ref ? c.ref === ref[1] : no && /\d|第|[條条]/.test(q) && c.no === chineseNumber(no[1])));
  const res = q.split(/\s+/).filter(Boolean).map((w) => matcher(w));
  const has = (t) => { const f = fold(stripNotes(t)); return res.every((r) => f.search(r) >= 0); };
  const fs = formulas.filter((f) => inScope(f) && has(f.name));
  const inHerbs = formulas.filter((f) => inScope(f) && !fs.includes(f) && has(formulaText(f)));
  const cs = clauses.filter((c) => inScope(c) && !exact.includes(c) && has(c.text));
  const ns = notes.filter((n) => has(`${n.title}\n${n.body}\n${(n.tags || []).join(" ")}`));
  const total = exact.length + fs.length + cs.length + ns.length;
  box.innerHTML = `<p role="status">條文 ${cs.length + exact.length}，方名 ${fs.length}，心得 ${ns.length}</p>
    ${fs.length ? `<div class="row">${formulaLinks(fs.map((f) => f.key), true)}</div>` : ""}
    ${inHerbs.length ? `<details><summary>組成或煎服法提到的方（${inHerbs.length}）</summary><div class="row">${formulaLinks(inHerbs.map((f) => f.key), true)}</div></details>` : ""}
    ${ns.map(noteCard).join("")}
    <div>${[...exact, ...cs].slice(0, limit).map((c) => clauseRow(c, exact.includes(c) ? [] : res)).join("")}</div>
    ${cs.length + exact.length > limit ? '<button class="ghost" id="more">顯示全部</button>' : ""}
    ${total + inHerbs.length ? "" : '<p class="muted">沒有找到。可以換短一點的字詞，或用空格分開多個字詞。</p>'}`;
  bindNotes(box, () => results(q, limit));
  if ($("#more")) $("#more").onclick = () => results(q, Infinity);
}
const formulaText = (f) => f.versions.map((v) => v.herbs.map(([h, d]) => h + d).join("　") + "\n" + v.text.join("\n")).join("\n");

// ── 閱讀 ─────────────────────────────────────────────
function read(bookId, ci) {
  const saved = (pref("read") || "").split("|");
  const book = books.find((b) => b.id === (bookId || saved[0])) || books[0];
  const chapterAt = book.chapters[ci ?? (bookId ? 0 : saved[1])] ? Number(ci ?? (bookId ? 0 : saved[1])) : Math.min(6, book.chapters.length - 1);
  const ch = book.chapters[chapterAt];
  pref("read", `${book.id}|${chapterAt}`);
  const list = clauses.filter((c) => c.book === book && c.ci === chapterAt);
  const step = (d, t) => (book.chapters[chapterAt + d] ? `<a class="btn ghost" href="#read-${book.id}-${chapterAt + d}">${t}</a>` : "");
  main.innerHTML = `<div class="row"><label class="grow">書<select id="book">${books.map((b) => `<option value="${b.id}"${b === book ? " selected" : ""}>${esc(standard(b.title))}</option>`).join("")}</select></label>
    <label class="grow">篇<select id="chapter">${book.chapters.map((c, i) => `<option value="${i}"${i === chapterAt ? " selected" : ""}>${esc([c.juan, standard(c.title)].filter(Boolean).join("　"))}</option>`).join("")}</select></label>
    <label class="check"><input type="checkbox" id="orig"${original ? " checked" : ""}>顯示底本原字</label></div>
    <section class="card sheet"><h1>${esc(show(ch.title))}</h1>${ch.note ? `<p class="muted">${esc(show(ch.note))}</p>` : ""}
    <div>${list.map((c) => clauseRow(c, [], (c.formulas || []).map((n) => {
      const f = formulas.find((x) => x.book === book && x.name === n);
      const v = f.versions.find((x) => x.clause === c.id);
      return `<details><summary>${esc(standard(n))}：組成與煎服法</summary>${herbsLine(v)}</details>`;
    }).join(""), false)).join("")}</div></section>
    <div class="row">${step(-1, "← 上一篇")}${step(1, "下一篇 →")}</div>
    ${book.source ? `<p class="muted">底本：${esc(book.edition)}。<a href="${esc(book.source)}">來源</a>。${esc(book.license)}。</p>` : ""}`;
  $("#book").onchange = (e) => { location.hash = `read-${e.target.value}-0`; };
  $("#chapter").onchange = (e) => { location.hash = `read-${book.id}-${e.target.value}`; };
  $("#orig").onchange = (e) => { original = e.target.checked; pref("original", original ? "1" : ""); read(book.id, chapterAt); };
}
const herbsLine = (v) => `${v.herbs.length ? `<div class="herbs">${v.herbs.map(([h, d]) => `<span class="herb">${esc(show(h))}<small>${esc(show(d))}</small></span>`).join("")}</div>` : ""}${v.text.map((t) => `<p class="classic">${classic(t)}</p>`).join("")}`;

function clausePage(c) {
  const all = clauses.filter((x) => x.book === c.book);
  const i = all.indexOf(c);
  const related = clauses.filter((x) => x !== c && x.mentions.some((m) => c.mentions.includes(m)));
  main.innerHTML = `<div class="row"><a href="#read-${c.book.id}-${c.ci}">← ${esc(standard(c.chapter.title))}</a></div>
    <div class="two"><section class="card"><h1>${esc(standard(c.book.title))} ${esc(c.label)}</h1><p class="classic big">${classic(c.text)}</p>
      ${c.mentions.length ? `<div class="row"><span class="muted">本條方劑</span>${formulaLinks(c.mentions)}</div>` : ""}
      ${(c.formulas || []).map((n) => `<h2>${esc(standard(n))}</h2>${herbsLine(formulas.find((x) => x.book === c.book && x.name === n).versions.find((v) => v.clause === c.id))}`).join("")}
      <div class="row">${all[i - 1] ? `<a class="btn ghost" href="#${all[i - 1].key}">← ${esc(all[i - 1].label)}</a>` : ""}${all[i + 1] ? `<a class="btn ghost" href="#${all[i + 1].key}">${esc(all[i + 1].label)} →</a>` : ""}</div>
    </section>
    <section class="card"><h2>我的心得（${notesFor(c.key).length}）</h2>${notesFor(c.key).map(noteCard).join("")}${noteForm({}, c.key)}</section></div>
    ${related.length ? `<section class="card"><h2>提到相同方劑的條文（${related.length}）</h2><div>${related.slice(0, 30).map((x) => clauseRow(x)).join("")}</div>${related.length > 30 ? `<p class="muted">只列出前 30 條，其餘可從方劑頁查看。</p>` : ""}</section>` : ""}`;
  bindNotes(main, () => clausePage(c));
}

// ── 方劑 ─────────────────────────────────────────────
function formulaList() {
  const row = (f) => `<a class="drawer" href="#${f.key}"><span><strong>${esc(f.label)}</strong>${books.length > 1 ? `<small>${esc(short(f.book))}</small>` : ""}<span class="muted">${esc(f.versions[0].herbs.map(([h]) => standard(h)).join("、") || "無組成")}</span></span></a>`;
  main.innerHTML = `<h1>方劑（${formulas.filter(inScope).length}）</h1>${scopePicker()}<input id="fq" type="search" aria-label="篩選方劑" placeholder="輸入方名或藥名，例如：柴胡；多味藥用空格分開"><div class="cabinet" id="flist"></div>`;
  const draw = () => {
    const res = $("#fq").value.split(/[\s、]+/).filter(Boolean).map((w) => matcher(w));
    const list = formulas.filter(inScope).filter((f) => { const t = fold(f.name + "　" + f.versions.map((v) => v.herbs.map(([h]) => h).join("　")).join("　")); return res.every((r) => t.search(r) >= 0); });
    $("#flist").innerHTML = list.map(row).join("") || '<p class="muted">沒有符合的方。</p>';
  };
  $("#fq").oninput = draw;
  bindScope(() => { const v = $("#fq").value; formulaList(); $("#fq").value = v; $("#fq").oninput(); });
  draw();
}
function formulaPage(f) {
  const cs = clauses.filter((c) => c.mentions.includes(f.key));
  const others = formulas.filter((o) => o !== f && o.folded === f.folded);
  main.innerHTML = `<div class="row"><a href="#formulas">← 方劑</a></div><div class="two"><section class="card"><h1>${esc(f.label)}</h1>
    ${books.length > 1 ? `<p class="muted">${esc(standard(f.book.title))}${others.length ? `　另見：${others.map((o) => `<a href="#${o.key}">${esc(standard(o.book.title))}</a>`).join("、")}` : ""}</p>` : ""}
    ${f.versions.map((v, i) => `${i === 1 ? `<details><summary>其他 ${f.versions.length - 1} 處的記載</summary>` : ""}<p class="muted">出處：<a href="#c-${f.book.id}-${v.clause}">${esc(linkLabel(`c-${f.book.id}-${v.clause}`))}</a></p>${v.herbs.length ? herbsTable(v) : ""}${v.text.map((t) => `<p class="classic">${classic(t)}</p>`).join("")}`).join("")}${f.versions.length > 1 ? "</details>" : ""}
    <div class="row"><span class="muted">折算</span>${[3, 13.8].map((g) => `<button class="chip" data-g="${g}" aria-pressed="${gram === g}">1 兩約 ${g} g</button>`).join("")}</div>
    <p class="muted">古今劑量折算各家不同，克數只供對照；以枚、升計的藥不折算。</p></section>
    <section class="card"><h2>相關心得（${notesFor(f.key).length}）</h2>${notesFor(f.key).map(noteCard).join("")}${noteForm({}, f.key)}</section></div>
    <section class="card"><h2>提到此方的條文（${cs.length}）</h2><div>${cs.map((c) => clauseRow(c, [matcher(f.name)])).join("")}</div></section>`;
  main.querySelectorAll("[data-g]").forEach((b) => { b.onclick = () => { gram = +b.dataset.g; pref("gram", gram); formulaPage(f); }; });
  bindNotes(main, () => formulaPage(f));
}

// ── 症狀查書 ─────────────────────────────────────────
const table = () => parseTable(settings.symptoms?.text || DEFAULT_TABLE);
function symptomPage() {
  const s = last.symptom;
  const opts = (list, v) => ["", ...list].map((x) => `<option${x === (v || "") ? " selected" : ""}>${x}</option>`).join("");
  main.innerHTML = `<h1>症狀查書</h1><p class="notice">列出書中寫到相同症狀的條文，僅供參考，不是診斷。請不要輸入姓名、電話、住址；要找回是哪位病人，請用自編病歷號。</p>${scopePicker()}
    <div class="two"><form class="card" id="sform">
      <label>症狀紀錄（白話即可）<textarea name="text" rows="5" placeholder="例如：發熱兩天，怕風，一直出汗，頭痛，脈浮緩">${esc(s.text)}</textarea></label>
      <div class="row"><label class="grow">舌象<input name="tongue" value="${esc(s.tongue)}"></label><label class="grow">脈象<input name="pulse" value="${esc(s.pulse)}" placeholder="例如：浮緩"></label></div>
      <div class="row"><label class="grow">自編病歷號<input name="code" value="${esc(s.code)}" placeholder="例如：P-0001"></label>
        <label class="grow">性別<select name="sex">${opts(["女", "男", "其他"], s.sex)}</select></label>
        <label class="grow">年齡段<select name="age">${opts(["0–6", "7–17", "18–39", "40–59", "60–79", "80 以上"], s.age)}</select></label></div>
      <label>備註與後續觀察<textarea name="remark" rows="2" style="min-height:64px">${esc(s.remark)}</textarea></label>
      <div class="row"><button>${s.id ? "更新這筆紀錄" : "儲存這次紀錄"}</button><button type="button" class="ghost" id="clear">${s.id ? "開新的一筆" : "清空"}</button></div>
      <p class="muted">${store.mode === "local" ? "試用模式：紀錄只存在這個瀏覽器，請先不要輸入真實病人的資料。" : "紀錄存進你的 Supabase，只有你登入後看得到。"}</p>
    </form>
    <section class="card" id="sres" aria-live="polite"></section></div>
    <section class="card"><h2>已存的紀錄（${records.length}）</h2><input id="rq" type="search" aria-label="篩選紀錄" placeholder="用病歷號或症狀篩選"><div id="rlist"></div></section>`;
  const f = $("#sform");
  const grab = () => Object.assign(s, Object.fromEntries(new FormData(f)));
  let shown = 15;
  const draw = () => {
    grab();
    const found = detect(`${s.text}`, table(), s.pulse);
    const ranked = rank(found, clauses.filter((c) => inScope(c) && !(isBuiltin(c.book.id) && c.ci < 2)));
    s.top = ranked.slice(0, 5).map((r) => r.clause.key);
    const res = found.map((x) => x.re).filter(Boolean);
    const relatedNotes = res.length ? notes.filter((n) => { const t = fold(n.body); return res.some((r) => t.search(r) >= 0); }) : [];
    $("#sres").innerHTML = !found.length ? `<h2>書中相關條文</h2><p class="muted">${s.text ? "還沒有辨識出症狀。可以換個說法，或到「資料」頁增修症狀對照表。" : "輸入症狀後，這裡會即時列出條文。"}</p>` : `
      <h2>辨識出的症狀，對照書中用語</h2><div class="row">${found.map((x) => `<span class="badge">${esc(x.said)} → ${esc(x.label)}</span>`).join("")}</div>
      <h2>書中相關條文（${ranked.length}）</h2><div>${ranked.slice(0, shown).map((r) => clauseRow(r.clause, res, `<p class="muted">相符 ${r.matched.length} 項：${esc(r.matched.map((m) => m.said).join("、"))}${r.conflicts.length ? `　<span class="red">相反：條文寫「${esc(r.conflicts.join("」「"))}」</span>` : ""}</p>`)).join("")}</div>
      ${ranked.length > shown ? '<button class="ghost" id="smore">再列出 15 條</button>' : ""}
      ${relatedNotes.length ? `<h2>我的相關心得（${relatedNotes.length}）</h2>${relatedNotes.map(noteCard).join("")}` : ""}`;
    if ($("#smore")) $("#smore").onclick = () => { shown += 15; draw(); };
    bindNotes($("#sres"), draw);
  };
  const list = () => {
    const w = fold($("#rq").value.trim());
    const rows = records.filter((r) => fold(`${r.code} ${r.text} ${r.remark}`).includes(w));
    $("#rlist").innerHTML = rows.slice(0, 50).map((r) => `<div class="note"><div class="row"><strong>${esc(r.code || "（無病歷號）")}</strong><span class="muted">${esc(r.date)}</span></div><p>${esc(r.text)}</p><p class="muted">當時列出：${esc((r.top || []).slice(0, 3).map(linkLabel).join("、") || "無")}</p><div class="row"><button class="link" data-open="${esc(r.id)}">打開重查</button><button class="link" data-rdel="${esc(r.id)}">刪除</button></div></div>`).join("") || '<p class="muted">沒有紀錄。</p>';
    $("#rlist").querySelectorAll("[data-open]").forEach((b) => { b.onclick = () => { last.symptom = { ...records.find((r) => r.id === b.dataset.open) }; symptomPage(); scrollTo(0, 0); }; });
    $("#rlist").querySelectorAll("[data-rdel]").forEach((b) => { b.onclick = async () => {
      if (!await ask("確定刪除這筆症狀紀錄？刪除後無法復原。")) return;
      if (await attempt(() => store.remove("symptom_records", b.dataset.rdel))) {
        records = records.filter((r) => r.id !== b.dataset.rdel);
        if (s.id === b.dataset.rdel) last.symptom = {};
        symptomPage();
      }
    }; });
  };
  f.oninput = () => { shown = 15; draw(); };
  bindScope(draw);
  $("#rq").oninput = list;
  $("#clear").onclick = () => { last.symptom = {}; symptomPage(); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    grab();
    if (!s.text.trim()) { toast("請先輸入症狀"); return; }
    let removed = 0;
    const row = { ...s, id: s.id || newId("r"), date: s.date || today() };
    for (const k of ["text", "tongue", "pulse", "code", "remark"]) { const m = mask(row[k] || ""); row[k] = m.text.trim(); removed += m.removed; }
    if (await attempt(() => store.put("symptom_records", row), $("button", f))) {
      records = [row, ...records.filter((r) => r.id !== row.id)].sort(byDate);
      last.symptom = {};
      symptomPage();
      toast(removed ? `已儲存，並移除 ${removed} 處稱呼、電話、證號或信箱` : "已儲存");
    }
  };
  draw(); list();
}

// ── 字詞統計 ─────────────────────────────────────────
function statsPage() {
  main.innerHTML = `<h1>字詞統計</h1><section class="card"><label>要統計的字詞（用頓號或空格分開）<input id="words" value="${esc(last.stats)}"></label>
    <div class="row"><label class="check"><input type="checkbox" id="merge" checked>異體字合併計算（欬＝咳、鞕＝硬、栝蔞＝瓜蔞）</label></div>
    <div class="row"><span class="muted">常用</span>${["惡寒、惡風、汗出、桂枝", "往來寒熱、胸脅苦滿、口苦", "不可發汗、不可下、不可吐", "脈浮、脈沈、脈微、脈緊"].map((w) => `<button class="chip" data-w="${w}">${w}</button>`).join("")}</div></section>
    <section class="card" id="sum"></section><section class="card" id="where"></section>`;
  let picked = 0, data = [];
  const calc = () => {
    last.stats = $("#words").value;
    const merge = $("#merge").checked;
    const words = [...new Set(last.stats.split(/[、,，\s]+/).filter(Boolean))].slice(0, 30);
    data = words.map((word) => {
      const re = matcher(word, merge);
      const hits = clauses.map((c) => ({ c, n: count(c.text, re, merge) })).filter((h) => h.n);
      const perBook = books.map((b) => hits.reduce((n, h) => n + (h.c.book === b ? h.n : 0), 0));
      const inFormulas = formulas.reduce((n, f) => n + count(f.name + "\n" + formulaText(f), re, merge), 0);
      const inNotes = notes.reduce((n, x) => n + count(x.title + "\n" + x.body, re, merge), 0);
      return { word, re, merge, hits, perBook, inFormulas, inNotes, clauses: perBook.reduce((a, b) => a + b, 0) };
    });
    picked = Math.min(picked, Math.max(0, data.length - 1));
    draw();
  };
  const head = () => ["字詞", ...books.map((b) => short(b) + "條文"), "出現在幾條", "方劑（組成、煎服法）", "我的心得"];
  const cells = (d) => [d.word, ...d.perBook, d.hits.length, d.inFormulas, d.inNotes];
  const draw = () => {
    $("#sum").innerHTML = data.length ? `<div class="scroll"><table><thead><tr>${head().map((h, i) => `<th${i ? ' class="n"' : ""}>${esc(h)}</th>`).join("")}</tr></thead><tbody>${data.map((d, i) => `<tr><td><button class="link" data-i="${i}" aria-pressed="${i === picked}">${esc(d.word)}</button></td>${cells(d).slice(1).map((n) => `<td class="n">${n}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
      <p class="muted">較短的字詞會包含較長的，例如「桂枝」的次數含「桂枝湯」。條文次數不含小字夾注。</p><div class="row"><button class="ghost" id="csv">匯出統計表（Excel 可開）</button></div>` : '<p class="muted">請輸入字詞。</p>';
    $("#sum").querySelectorAll("[data-i]").forEach((b) => { b.onclick = () => { picked = +b.dataset.i; draw(); $("#where").scrollIntoView({ block: "nearest" }); }; });
    if ($("#csv")) $("#csv").onclick = () => save(`字詞統計_${today()}.csv`, csv([head(), ...data.map(cells)]));
    const d = data[picked];
    if (!d) { $("#where").innerHTML = ""; return; }
    const groups = [];
    for (const h of d.hits) {
      const g = groups.find((x) => x.ch === h.c.chapter);
      if (g) g.n += h.n; else groups.push({ book: h.c.book, ch: h.c.chapter, n: h.n });
    }
    const max = Math.max(...groups.map((g) => g.n));
    $("#where").innerHTML = `<h2>「${esc(d.word)}」出現的位置</h2>${groups.map((g) => `<div class="bar"><span>${esc(inBook(g.book, [g.ch.juan.replace("第", ""), shortTitle(g.ch.title)].filter(Boolean).join(" ")))}</span><i style="width:${(g.n / max) * 100}%"></i><b>${g.n} 次</b></div>`).join("") || '<p class="muted">條文中沒有出現。</p>'}
      <div>${[...d.hits].sort((a, b) => b.n - a.n).slice(0, 60).map((h) => clauseRow(h.c, [d.re], `<p class="muted">${h.n} 次</p>`)).join("")}</div>${d.hits.length > 60 ? `<p class="muted">只列出次數最多的 60 條，共 ${d.hits.length} 條。</p>` : ""}`;
  };
  $("#words").oninput = calc;
  $("#merge").onchange = calc;
  main.querySelectorAll("[data-w]").forEach((b) => { b.onclick = () => { $("#words").value = b.dataset.w; picked = 0; calc(); }; });
  calc();
}

// ── 心得 ─────────────────────────────────────────────
function notesPage() {
  main.innerHTML = `<h1>我的讀書心得（${notes.length}）</h1><div class="two"><section class="card"><input id="nq" type="search" aria-label="篩選心得" placeholder="用內文、標籤或方名篩選"><div id="nlist"></div></section>${noteForm()}</div>`;
  const draw = () => {
    const re = $("#nq").value.trim() && matcher($("#nq").value.trim());
    const rows = notes.filter((n) => !re || fold(`${n.title} ${n.body} ${(n.tags || []).join(" ")} ${n.links.map(linkLabel).join(" ")}`).search(re) >= 0);
    $("#nlist").innerHTML = rows.map(noteCard).join("") || '<p class="muted">沒有心得。</p>';
    bindNotes(main, notesPage);
  };
  $("#nq").oninput = draw;
  draw();
}

// ── 匯入匯出 ─────────────────────────────────────────
const csv = (rows) => "\ufeff" + rows.map((r) => r.map((v) => `"${String(v ?? "").replaceAll('"', '""')}"`).join(",")).join("\r\n");
async function save(filename, text) {
  const data = new Blob([text], { type: "text/plain;charset=utf-8" });
  if (window.claude?.use) {
    const d = await window.claude.use("downloads");
    if (!d) { toast("這個預覽環境不能下載檔案"); return; }
    try { await d.save({ filename, data }); } catch { toast("沒有下載"); }
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
}
function dataPage() {
  main.innerHTML = `<h1>匯入、匯出與設定</h1><div class="two"><section class="card"><h2>匯入</h2>
      <div class="row"><label class="check"><input type="radio" name="kind" value="notes" checked>讀書心得</label><label class="check"><input type="radio" name="kind" value="book">書本</label></div>
      <label id="titlebox" hidden>書名<input id="btitle"></label>
      <label>選檔案（.txt、.md）<input type="file" id="file" accept=".txt,.md,text/plain"></label>
      <label>或直接貼上文字<textarea id="paste" rows="7"></textarea></label>
      <p class="muted" id="hint"></p><button id="preview">預覽拆分結果</button><div id="pv"></div></section>
    <section class="card"><h2>匯出</h2>
      <button class="ghost" data-x="all">完整備份（JSON，可還原）</button><button class="ghost" data-x="notes">心得（Markdown）</button><button class="ghost" data-x="records">症狀紀錄（Excel 可開的 CSV）</button>${books.map((b) => `<button class="ghost" data-book="${b.id}">《${esc(standard(b.title))}》全文（Markdown）</button>`).join("")}
      <h2>還原備份</h2><label>選擇完整備份檔<input type="file" id="restore" accept=".json"></label><p class="muted">同一筆資料會以備份檔為準，其他資料保留。</p>
      <h2>已匯入的書</h2>${books.map((b) => `<div class="row"><span class="grow">${esc(standard(b.title))}</span>${isBuiltin(b.id) ? '<span class="muted">內建</span>' : `<button class="link" data-bdel="${b.id}">刪除</button>`}</div>`).join("")}</section></div>
    <section class="card"><h2>症狀對照表</h2><p class="muted">每行一組：白話說法 = 書中用語 | 相反的書中用語。症狀查書就是照這張表比對。</p><textarea id="stable" rows="14">${esc(settings.symptoms?.text || DEFAULT_TABLE)}</textarea><div class="row"><button id="ssave">儲存對照表</button><button class="ghost" id="sreset">恢復預設</button></div></section>`;
  const kind = () => $("[name=kind]:checked").value;
  const hint = () => {
    $("#titlebox").hidden = kind() !== "book";
    $("#hint").textContent = kind() === "book" ? "一段一條。「…第一」這類短標題會開始新的一篇；「某某湯方」後面依序是組成和「右幾味」煎服法。" : "用空行分開每一則。寫到「第 12 條」或方名會自動連結。";
    $("#pv").innerHTML = "";
  };
  main.querySelectorAll("[name=kind]").forEach((r) => { r.onchange = hint; });
  hint();
  $("#file").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const buf = await file.arrayBuffer();
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); }
    catch { // 舊檔常見的編碼：Big5 與 GB18030，取無法辨識字元較少的一個
      const bad = (s) => (s.match(/\ufffd/g) || []).length;
      text = ["big5", "gb18030"].map((c) => new TextDecoder(c).decode(buf)).sort((a, b) => bad(a) - bad(b))[0];
    }
    $("#paste").value = text;
    if (!$("#btitle").value) $("#btitle").value = file.name.replace(/\.[^.]+$/, "");
  };
  $("#preview").onclick = () => {
    const text = $("#paste").value;
    if (!text.trim()) { toast("請先選檔案或貼上文字"); return; }
    if (kind() === "notes") {
      const rows = parseNotes(text, books);
      $("#pv").innerHTML = `<h3>共 ${rows.length} 則</h3>${rows.slice(0, 20).map((n) => `<div class="note">${n.title ? `<strong>${esc(n.title)}</strong>` : ""}<p>${esc(n.body.slice(0, 120))}</p><div class="row">${n.links.map((k) => `<span class="badge">${esc(linkLabel(k))}</span>`).join("") || '<span class="muted">沒有找到連結</span>'}</div></div>`).join("")}<button id="commit">匯入這 ${rows.length} 則</button>`;
      $("#commit").onclick = async (e) => {
        const made = rows.map((n) => ({ ...n, id: newId("n"), date: today(), tags: [], pinned: [] }));
        let done = 0;
        await attempt(async () => { for (const n of made) { await store.put("notes", n); notes.unshift(n); done++; } }, e.target);
        if (done === made.length) { toast(`已匯入 ${done} 則心得`); location.hash = "notes"; }
      };
    } else {
      const title = $("#btitle").value.trim();
      if (!title) { toast("請填書名"); return; }
      const book = parseBook(text, newId("b"), title);
      const n = book.chapters.reduce((a, c) => a + c.items.length, 0);
      $("#pv").innerHTML = `<h3>${book.chapters.length} 篇、${n} 條、${book.formulas.length} 方</h3>${book.chapters.slice(0, 30).map((c) => `<details><summary>${esc(c.title)}（${c.items.length} 條）</summary>${c.items.slice(0, 5).map((i) => `<p class="classic">${esc(i.text)}</p>`).join("")}</details>`).join("")}<button id="commit">匯入這本書</button>`;
      $("#commit").onclick = async (e) => {
        if (await attempt(() => store.put("books", book), e.target)) { books.push(book); index(); location.hash = `read-${book.id}-0`; toast("已匯入"); }
      };
    }
  };
  const outputs = {
    all: () => save(`知識庫備份_${today()}.json`, JSON.stringify({ app: "tcm-kb", version: 1, date: today(), books: books.filter((b) => !isBuiltin(b.id)), notes, symptom_records: records, settings: Object.values(settings) })),
    notes: () => save(`讀書心得_${today()}.md`, notes.map((n) => `## ${n.title || n.links.map(linkLabel).join("、") || n.date}\n\n${n.body}\n\n${n.date}　${n.links.map(linkLabel).join("、")}${(n.tags || []).map((t) => " #" + t).join("")}\n`).join("\n")),
    records: () => save(`症狀紀錄_${today()}.csv`, csv([["日期", "病歷號", "性別", "年齡段", "症狀", "舌象", "脈象", "當時列出的條文", "備註"], ...records.map((r) => [r.date, r.code, r.sex, r.age, r.text, r.tongue, r.pulse, (r.top || []).map(linkLabel).join("、"), r.remark])])),
    book: (id) => {
      const b = books.find((x) => x.id === id);
      save(`${standard(b.title)}.md`, `# ${standard(b.title)}\n\n` + b.chapters.map((ch) => `## ${standard(ch.title)}\n\n` + ch.items.map((i) => `${i.no || i.ref ? (i.no || i.ref) + ". " : ""}${standard(i.text).replace(NOTE, "（$1）")}\n` + (i.formulas || []).map((n) => {
        const v = b.formulas.find((f) => f.name === n).versions.find((x) => x.clause === i.id);
        return `\n**${standard(n).replace(/方$/, "")}方**\n\n${v.herbs.map(([h, d]) => standard(h + (d ? `（${d}）` : ""))).join("　")}\n\n${v.text.map((t) => standard(t).replace(NOTE, "（$1）")).join("\n\n")}\n`;
      }).join("")).join("\n")).join("\n"));
    },
  };
  main.querySelectorAll("[data-x]").forEach((b) => { b.onclick = () => outputs[b.dataset.x](); });
  main.querySelectorAll("[data-book]").forEach((b) => { b.onclick = () => outputs.book(b.dataset.book); });
  $("#restore").onchange = async (e) => {
    let d;
    try { d = JSON.parse(await e.target.files[0].text()); } catch { d = null; }
    const lists = d?.app === "tcm-kb" && ["books", "notes", "symptom_records", "settings"].map((t) => [t, d[t]]);
    const valid = lists && lists.every(([, rows]) => Array.isArray(rows) && rows.every((r) => /^[\w-]{1,100}$/.test(r?.id)));
    if (!valid) { toast("這不是本站的完整備份檔"); return; }
    if (!await ask(`要還原 ${d.date} 的備份嗎？含心得 ${d.notes.length} 則、症狀紀錄 ${d.symptom_records.length} 筆、書 ${d.books.length} 本。`)) return;
    if (await attempt(async () => { for (const [t, rows] of lists) for (const r of rows) await store.put(t, r); })) { await load(); dataPage(); toast("已還原"); }
  };
  main.querySelectorAll("[data-bdel]").forEach((b) => { b.onclick = async () => {
    if (!await ask("確定刪除這本書？相關心得會保留，但連結會失效。")) return;
    if (await attempt(() => store.remove("books", b.dataset.bdel))) { books = books.filter((x) => x.id !== b.dataset.bdel); index(); dataPage(); }
  }; });
  const keep = async (text, button) => {
    const row = { id: "symptoms", text };
    if (await attempt(() => store.put("settings", row), button)) { settings.symptoms = row; toast(`已儲存 ${parseTable(text).length} 組`); return true; }
    return false;
  };
  $("#ssave").onclick = (e) => keep($("#stable").value, e.target);
  $("#sreset").onclick = async (e) => { if (await ask("恢復成預設對照表？你的修改會被取代。") && await keep(DEFAULT_TABLE, e.target)) $("#stable").value = DEFAULT_TABLE; };
}

// ── 登入、載入、路由 ─────────────────────────────────
function loginPage() {
  $("#nav").innerHTML = "";
  document.body.dataset.page = "login";
  main.innerHTML = `<form class="card login"><h1>蕭蕭中醫</h1><p class="muted">個人專用，請登入</p>
    <label>電子郵件<input name="email" type="email" autocomplete="username" required></label><label>密碼<input name="password" type="password" autocomplete="current-password" required></label><button>登入</button><p class="red" role="alert"></p></form>`;
  const f = $("form", main);
  f.onsubmit = async (e) => {
    e.preventDefault();
    $("button", f).disabled = true;
    try { await store.signIn(f.elements.email.value, f.elements.password.value); await enter(); }
    catch (err) { const p = $("[role=alert]", f); if (p) p.textContent = "無法登入：" + err.message; }
    finally { $("button", f).disabled = false; }
  };
}
async function load() {
  const [b, n, r, s] = await Promise.all(["books", "notes", "symptom_records", "settings"].map((t) => store.list(t)));
  const builtin = await Promise.all(BUILTIN.map(async ({ id, rev, file }) => {
    const saved = b.find((x) => x.id === id);
    if (saved?.rev === rev) return saved;
    const reply = await fetch(`${file}?rev=${rev}`); // 第一次使用或內容有更新：從網站附的檔案放進書庫
    if (!reply.ok) throw new Error("讀不到書籍資料檔 " + file);
    const book = await reply.json();
    if (store.mode === "supabase") await store.put("books", book);
    return book;
  }));
  books = [...builtin, ...b.filter((x) => !isBuiltin(x.id))];
  notes = n.sort(byDate);
  records = r.sort(byDate);
  settings = Object.fromEntries(s.map((x) => [x.id, x]));
  index();
}
function route() {
  const h = decodeURIComponent(location.hash.slice(1)) || "home";
  const [page, a, b] = h.split("-");
  const item = byKey.get(h);
  document.body.dataset.page = item ? "item" : page;
  const tab = page === "c" ? "read" : page === "f" ? "formulas" : page;
  $("#nav").innerHTML = NAV.map(([k, t]) => `<a href="#${k}"${k === tab ? ' aria-current="page"' : ""}>${t}</a>`).join("");
  $("#nav [aria-current]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  if (item) (item.versions ? formulaPage : clausePage)(item);
  else ({ read: () => read(a, b), formulas: formulaList, symptoms: symptomPage, stats: statsPage, notes: notesPage, data: dataPage }[page] || home)();
  scrollTo(0, 0);
}
async function enter() {
  await load();
  $("#mode").innerHTML = store.mode === "local" ? "試用模式 · 資料只存在這個瀏覽器" : '<button class="ghost">登出</button>';
  if (store.mode !== "local") $("#mode button").onclick = async () => {
    await store.signOut();
    try { for (const k of Object.keys(localStorage)) if (k.startsWith("tcm-kb-ui:draft:")) localStorage.removeItem(k); } catch { /* 沒有草稿 */ }
    location.reload();
  };
  window.onhashchange = route;
  route();
}
async function start() {
  original = pref("original") === "1";
  gram = +(pref("gram") || 3);
  store = await openStore();
  if (await store.user()) await enter(); else loginPage();
}
start().catch((e) => { main.innerHTML = `<div class="card"><h1>無法開啟</h1><p>${esc(e.message)}</p><p class="muted">若使用 Supabase 免費版，專案閒置約一週會暫停，請到 Supabase 後台按「Resume project」。</p></div>`; });
