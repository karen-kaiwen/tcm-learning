// 資料存取。兩種後端用同一組方法：試用模式存在瀏覽器，正式模式存在 Supabase。
import config from "./config.js";

export const TABLES = ["books", "notes", "symptom_records", "settings"];
const LOCAL = "tcm-kb:";

function localStore() {
  const read = (t) => JSON.parse(localStorage.getItem(LOCAL + t) || "[]");
  return {
    mode: "local",
    async user() { return { email: "" }; },
    async list(t) { return read(t); },
    async put(t, row) {
      const rows = read(t).filter((r) => r.id !== row.id);
      localStorage.setItem(LOCAL + t, JSON.stringify([...rows, row]));
    },
    async remove(t, id) {
      localStorage.setItem(LOCAL + t, JSON.stringify(read(t).filter((r) => r.id !== id)));
    },
  };
}

// 把常見的 Supabase 錯誤換成看得懂、知道下一步的說明
function explain(error) {
  const text = `${error.code || ""} ${error.message}`;
  if (/invalid_credentials|Invalid login/i.test(text)) return "電子郵件或密碼不正確";
  if (/email_not_confirmed|not confirmed/i.test(text)) return "這個帳號還沒確認，請到 Supabase 後台的 Users 確認帳號";
  if (/PGRST205|42P01|Could not find the table/i.test(text)) return "資料表還沒建立，請先在 Supabase 的 SQL Editor 執行 schema.sql";
  if (/42501|permission denied|row-level security/i.test(text)) return "沒有資料表權限，請在 Supabase 的 SQL Editor 重新執行 schema.sql";
  if (/PGRST30[0-3]|JWT/i.test(text)) return "登入已過期，請重新整理後再登入";
  if (/Failed to fetch|NetworkError|Load failed/i.test(text)) return "連不到 Supabase，請檢查網路，或到後台看專案是否已暫停";
  return error.message;
}

// 試用期間留在這個瀏覽器的資料，登入後可以搬上雲端
export const trial = {
  read() {
    try { return Object.fromEntries(TABLES.map((t) => [t, JSON.parse(localStorage.getItem(LOCAL + t) || "[]")])); }
    catch { return Object.fromEntries(TABLES.map((t) => [t, []])); }
  },
  clear() { for (const t of TABLES) localStorage.removeItem(LOCAL + t); },
};

async function supabaseStore() {
  await new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = "vendor/supabase-2.121.0.js";
    s.onload = ok;
    s.onerror = () => fail(new Error("無法載入 Supabase 程式"));
    document.head.append(s);
  });
  const sb = window.supabase.createClient(config.supabaseUrl, config.supabaseKey);
  const check = ({ data, error }) => { if (error) throw new Error(explain(error)); return data; };
  return {
    mode: "supabase",
    async user() { return (await sb.auth.getSession()).data.session?.user || null; },
    async signIn(email, password) { check(await sb.auth.signInWithPassword({ email, password })); },
    async signOut() { await sb.auth.signOut(); },
    async list(t) {
      const rows = [];
      for (let from = 0; ; from += 1000) { // Data API 每次最多回傳 1000 筆
        const page = check(await sb.from(t).select("id,data").order("id").range(from, from + 999));
        rows.push(...page.map((r) => ({ ...r.data, id: r.id })));
        if (page.length < 1000) return rows;
      }
    },
    async put(t, row) {
      const { id, ...data } = row;
      check(await sb.from(t).upsert({ id, data }, { onConflict: "user_id,id" }));
    },
    async remove(t, id) { check(await sb.from(t).delete().eq("id", id)); },
  };
}

export const openStore = () => (config.supabaseUrl && config.supabaseKey ? supabaseStore() : localStore());
