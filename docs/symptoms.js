// 症狀對照表：白話 = 書中用語 | 相反的書中用語。可在「資料」頁自行增修。
import { fold, matcher, pattern, stripNotes } from "./text.js";

export const DEFAULT_TABLE = `
發燒、發熱、身體熱、體溫高 = 發熱、身熱、翕翕發熱 | 無熱、無大熱、不發熱
忽冷忽熱、寒熱往來、往來寒熱 = 往來寒熱、寒熱往來 |
怕冷、畏寒、發冷、惡寒 = 惡寒、嗇嗇惡寒 | 不惡寒、反惡熱
怕風、惡風 = 惡風、淅淅惡風 | 不惡風
怕熱、惡熱 = 惡熱 | 惡寒
出汗、流汗、有汗、自汗、汗出 = 汗出、自汗、汗自出、大汗 | 無汗、汗不出、不汗出、不得汗
沒有汗、沒汗、無汗、不出汗、不流汗 = 無汗、汗不出、不汗出、不得汗 | 汗出、自汗、汗自出
盜汗、睡覺出汗 = 盜汗 |
頭痛、頭疼 = 頭痛、頭項強痛 |
脖子僵硬、脖子緊、項強、後頸緊 = 項強、項背強、頸項強 |
頭暈、頭昏、眩暈 = 頭眩、目眩、眩 |
身體痛、全身痠痛、全身酸痛、身痛、肌肉痛 = 身疼痛、身體疼痛、身體疼、身疼、體痛 |
關節痛、骨頭痛 = 骨節疼痛、骨節煩疼、骨節痛、肢節煩疼 |
腰痛 = 腰痛 |
鼻塞、流鼻水 = 鼻鳴 |
咳嗽、咳 = 欬 |
喘、氣喘、呼吸急促 = 喘、短氣 |
喉嚨痛、咽喉痛、咽痛 = 咽痛、咽中痛、喉痹、咽中傷 |
口渴、想喝水、渴 = 渴、欲飲水、消渴 | 不渴、口中和
口苦 = 口苦 |
口乾、嘴巴乾、喉嚨乾 = 口乾、口燥、咽乾、咽燥、舌上燥 |
想吐、噁心、反胃 = 欲嘔、欲吐、喜嘔、乾嘔 | 不嘔
嘔吐、吐 = 嘔、吐逆 | 不嘔
打嗝、噯氣 = 噫氣、噦 |
沒胃口、不想吃、吃不下、食慾差、食慾不振 = 不欲食、不能食、不欲飲食、食不下、不下食 | 能食
胸悶、胸口悶 = 胸滿、胸中滿、胸中窒、氣上衝胸 |
胸脅脹、脅肋脹、兩脅脹、胸脅苦滿 = 胸脅苦滿、胸脅滿、脅下滿、脅下硬滿、脅下痞硬 |
胃脹、心下痞、胃悶 = 心下痞、心下痞硬、心下滿、心中痞硬 |
肚子痛、腹痛 = 腹痛、腹中痛、腹滿痛、少腹 |
肚子脹、腹脹 = 腹滿、腹脹滿、腹脹、少腹滿 |
拉肚子、腹瀉、下利 = 下利、自利、利不止 | 不大便、大便硬
便秘、便祕、大便不通、沒有大便 = 不大便、大便硬、大便難、燥屎、不更衣 | 下利、自利
小便少、尿少、小便不利、小便不順 = 小便不利、小便難、小便少 | 小便自利、小便利
頻尿、小便多、小便頻 = 小便數 |
心悸、心慌 = 心下悸、心中悸、心動悸、悸 |
心煩、煩躁 = 心煩、煩躁、心中煩、虛煩、躁煩 |
失眠、睡不著、睡不好 = 不得眠、不得臥、臥起不安 | 但欲寐、嗜臥
嗜睡、很累、疲倦、想睡 = 但欲寐、嗜臥、多眠睡 | 不得眠
胡言亂語、說胡話 = 譫語、鄭聲、狂言 |
手腳冰冷、手腳冷、四肢冰冷、四肢冷 = 四逆、厥逆、手足寒、手足逆冷、手足厥寒、手足厥冷、四肢厥 | 手足溫
手腳抽筋、腳抽筋 = 腳攣急、四肢微急、拘急 |
水腫、浮腫 = 腫、水氣 |
發黃、黃疸、皮膚黃 = 發黃、身黃、身目為黃 |
流鼻血 = 衄 |
便血、大便有血 = 便膿血、便血、清血、圊血 |
`.trim();

const PULSES = "浮沉遲數緊緩弦滑細微弱洪大虛實促結代濇長短伏芤";

export function parseTable(src) {
  return src.split("\n").map((line) => line.trim()).filter((l) => l && !l.startsWith("#")).flatMap((line) => {
    const [said, rest] = line.split(/[=＝]/);
    if (!rest) return [];
    const [book, opposite = ""] = rest.split(/[|｜]/);
    const list = (s) => s.split(/[、,，]/).map((x) => x.trim()).filter(Boolean);
    return list(said).length && list(book).length ? [{ said: list(said), book: list(book), opposite: list(opposite) }] : [];
  });
}

// 書中用語前面若有否定字就不算，例如查「惡寒」時略過「不惡寒」
function termRegex(terms) {
  if (!terms.length) return null;
  const parts = [...terms].sort((a, b) => b.length - a.length).map((t) => {
    const negative = /^[不無汗]?不|^無/.test(t);
    return (negative ? "" : "(?<![不無未非])") + pattern(t);
  });
  return new RegExp(`(?:${parts.join("|")})(?![湯散])`, "gu"); // 「四逆湯」是方名，不算「四逆」
}

const pulseRegex = (c) => new RegExp(`脈[^，。；：、？不]{0,4}${pattern(c)}`, "gu");

// 從病人的描述找出症狀。回傳 [{ said, label, re, against }]
export function detect(text, table, pulse = "") {
  const folded = fold(text);
  const taken = new Array(folded.length).fill(false);
  const found = new Map();
  const words = table.flatMap((row, i) => row.said.map((w) => ({ w, i }))).sort((a, b) => b.w.length - a.w.length);
  for (const { w, i } of words) {
    for (const m of folded.matchAll(matcher(w))) {
      const end = m.index + m[0].length;
      if (taken.slice(m.index, end).some(Boolean)) continue;
      taken.fill(true, m.index, end);
      const before = folded.slice(Math.max(0, m.index - 3), m.index);
      const no = /(沒有|沒|没有|没|不會|不会|不|無|无|未)[太再]?$/.exec(before);
      const row = table[i];
      // 「沒有便秘」不等於「下利」：否定的說法只對到「不…」「無…」的用語，其餘只用來排除
      const absent = row.opposite.filter((t) => /^[不無]/.test(t));
      const key = i + (no ? "-" : "+");
      if (found.has(key)) continue;
      found.set(key, {
        at: m.index,
        said: (no ? no[0] : "") + m[0],
        label: no ? absent.join("、") || "排除「" + row.book[0] + "」等" : row.book.join("、"),
        re: termRegex(no ? absent : row.book),
        against: termRegex(no ? row.book : row.opposite),
      });
    }
  }
  const inText = [...folded.matchAll(/脈[象是為]?[：:，]?([^，。；、\s]{1,4})/gu)].map((m) => m[1]).join("");
  for (const c of new Set(fold(pulse + inText))) {
    const std = [...PULSES].find((p) => fold(p) === c);
    if (std) found.set("脈" + std, { at: 1e6 + found.size, said: "脈" + std, label: "脈" + std, re: pulseRegex(std), against: null });
  }
  return [...found.values()].sort((a, b) => a.at - b.at);
}

// 依相符項數排序；書中較少見的症狀分數較高，出現相反症狀則扣分並列出
export function rank(symptoms, clauses) {
  const texts = clauses.map((c) => fold(stripNotes(c.text)));
  const hits = symptoms.map((s) => texts.map((t) => s.re !== null && t.search(s.re) >= 0));
  const weight = hits.map((row) => Math.log(1 + clauses.length / (1 + row.filter(Boolean).length)));
  return clauses.map((clause, i) => {
    const matched = symptoms.filter((_, k) => hits[k][i]);
    const conflicts = symptoms.flatMap((s) => (s.against ? texts[i].match(s.against) || [] : []));
    const score = symptoms.reduce((n, _, k) => n + (hits[k][i] ? weight[k] : 0), 0) - 2 * new Set(conflicts).size;
    return { clause, matched, conflicts: [...new Set(conflicts)], score };
  }).filter((r) => r.matched.length && r.score > 0)
    .sort((a, b) => b.score - a.score || a.clause.text.length - b.clause.text.length);
}

// 存檔前遮蔽看得出來的身分資料。姓名無法可靠判斷，由介面提醒使用者。
export function mask(text) {
  let n = 0;
  const hide = (s, re, label) => s.replace(re, () => { n++; return label; });
  let out = hide(text, /(?<!\d)\d{17}[\dXx](?!\d)|(?<![A-Za-z])[A-Za-z][1289]\d{8}(?!\d)/g, "〔證號已移除〕");
  out = hide(out, /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d[- ]?\d{4}[- ]?\d{4}(?!\d)|(?<!\d)09\d{2}[- ]?\d{3}[- ]?\d{3}(?!\d)/g, "〔電話已移除〕");
  out = hide(out, /[\w.+-]+@[\w-]+\.[\w.]+/g, "〔信箱已移除〕");
  out = hide(out, /[\u4e00-\u9fff](?=先生|女士|小姐|太太)/g, "〔姓已移除〕");
  return { text: out, removed: n };
}
