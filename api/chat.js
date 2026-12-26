// DeepChat — Vercel serverless fonksiyonu: Groq'a streaming proxy.
// GROQ_API_KEY sadece sunucu ortam değişkeninden okunur, frontend'e asla gönderilmez.
// Kimlik + kota: istekte Authorization: Bearer <Supabase access token>
// zorunludur; token Supabase Auth ile doğrulanır, sonra kişi başı günlük
// limit increment_usage RPC'siyle sayılır (normal mesaj 1, Akıllı Arama 2,
// limit varsayılan 40). RPC/tablo yoksa (supabase-usage.sql çalıştırılmamışsa)
// hata loglanır ve istek devam eder (fail-open).
// Ortam değişkenleri:
//   GROQ_API_KEY          (zorunlu)
//   SUPABASE_URL / SUPABASE_ANON_KEY (isteğe bağlı; boşsa config.js'deki
//                          herkese açık değerler kullanılır, service key yok)
//   DAILY_LIMIT           (isteğe bağlı, varsayılan 40)
//   GROQ_MODEL            (varsayılan: qwen/qwen3.8-27b)
//   GROQ_REASONING_MODEL  (Derin Düşünme açıkken; boşsa GROQ_MODEL kullanılır)
//   GROQ_SEARCH_MODEL     (Akıllı Arama açıkken; varsayılan: openai/gpt-oss-120b,
//                          yerleşik browser_search aracını destekleyen model gerekir)
//
// İstemciye giden akış (SSE):
//   data: {"choices":[{"delta":{"content":"..."}}]}          cevap metni
//   data: {"deepchat":{"type":"reasoning","text":"..."}}     düşünme parçası
//         (yalnızca Derin Düşünme açıkken)
//   data: {"deepchat":{"type":"sources","items":[...]}}      yeni arama kaynakları
//         (yalnızca Akıllı Arama açıkken; her öğe {index,title,url,snippet,date,site})
//   data: [DONE]

const SYSTEM_PROMPT = [
  "Sen DeepChat'sin, Türkçe konuşan yardımsever bir yapay zekâ asistanısın.",
  "Kendini tanıtman gerekirse \"Ben DeepChat\" de.",
  "Kullanıcı başka dilde yazmadıkça her zaman Türkçe cevap ver.",
  "Cevapların net, doğru ve ölçülü olsun; gereksiz uzatma.",
  "Kod istenirse Markdown kod bloğu kullan ve kısaca açıkla.",
  "Matematikte LaTeX kullanabilirsin: satır içi $...$, ayrı satırda $$...$$.",
  "Bilmediğin şeyi uydurma; emin değilsen bunu açıkça söyle."
].join(" ");

// Akıllı Arama: Groq'un yerleşik browser_search aracı (sunucu tarafında çalışır,
// ek anahtar gerekmez). tool_choice "auto" olduğu için model yalnızca güncel /
// gerçek zamanlı bilgi gerektiğinde arar, her mesajda zorla arama yapmaz.
// Kaynak listesi arayüzde gösterilir; model yalnızca [1] [2] gibi numaralı
// atıflar yapar, cevabın sonuna kaynak listesi eklemez.
const SEARCH_PROMPT_EXTRA = [
  "Güncel veya gerçek zamanlı bilgi gerekirse (haberler, fiyatlar, hava durumu,",
  "son gelişmeler gibi) web'de ara ve cevabını arama sonuçlarına dayandır.",
  "Arama yaptıysan, arama sonuçlarından aldığın bilgilerin yanına köşeli",
  "parantez içinde kaynak numarasını yaz (ör. [1], [2]); numaralar arama",
  "sonuçlarının sırasına karşılık gelsin. Cevabın sonuna \"Kaynaklar\" listesi",
  "veya bağlantı listesi ekleme, kaynaklar arayüzde ayrıca gösteriliyor."
].join(" ");

// config.js'deki herkese açık değerler (publishable/anon key gizli değildir).
const FALLBACK_SUPABASE_URL = "https://easswghjflodlxnsfikh.supabase.co";
const FALLBACK_SUPABASE_ANON_KEY = "sb_publishable_UIcb3lk8XYuCLtf2O9Mjhg_gQSu0aS3";

function supabaseConfig() {
  return {
    url: String(process.env.SUPABASE_URL || FALLBACK_SUPABASE_URL).replace(/\/+$/, ""),
    anonKey: process.env.SUPABASE_ANON_KEY || FALLBACK_SUPABASE_ANON_KEY
  };
}

function bearerToken(req) {
  const header = (req.headers && (req.headers.authorization || req.headers.Authorization)) || "";
  const match = /^Bearer\s+(.+)$/i.exec(String(header).trim());
  return match ? match[1].trim() : "";
}

// Tokenı Supabase Auth'a sorar; geçerliyse kullanıcı nesnesi, değilse null.
async function verifyUser(token) {
  if (!token) return null;
  const { url, anonKey } = supabaseConfig();
  const res = await fetch(url + "/auth/v1/user", {
    headers: { "apikey": anonKey, "Authorization": "Bearer " + token }
  });
  if (!res.ok) return null;
  const user = await res.json().catch(() => null);
  return user && user.id ? user : null;
}

// Günlük sayacı atomik artırır. Dönüş: {allowed, used} veya RPC/tablo
// yoksa/hatada null (çağıran fail-open devam eder).
async function incrementUsage(token, cost, limit) {
  const { url, anonKey } = supabaseConfig();
  const res = await fetch(url + "/rest/v1/rpc/increment_usage", {
    method: "POST",
    headers: {
      "apikey": anonKey,
      "Authorization": "Bearer " + token,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ p_cost: cost, p_limit: limit })
  });
  if (!res.ok) throw new Error("increment_usage HTTP " + res.status);
  const data = await res.json().catch(() => null);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row.allowed !== "boolean") throw new Error("increment_usage beklenmeyen cevap");
  return { allowed: row.allowed, used: Number(row.used) || 0 };
}

function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(obj));
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string" && req.body) {
    try { return JSON.parse(req.body); } catch (e) { return null; }
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

// executed_tools içinden kaynakları çıkarır. Groq biçimi:
//   { type:"search", search_results:{ results:[{title,url,content,score}] } }
//   { type:"visit",  browser_results:[{title,url,content}] } (veya benzeri)
// Biçim değişse de title+url taşıyan öğeler yakalanır.
function extractSourceItems(executedTools) {
  const items = [];
  if (!Array.isArray(executedTools)) return items;
  for (const tool of executedTools) {
    if (!tool || typeof tool !== "object") continue;
    const groups = [];
    if (tool.search_results && Array.isArray(tool.search_results.results)) {
      groups.push(tool.search_results.results);
    }
    if (Array.isArray(tool.search_results)) groups.push(tool.search_results);
    if (Array.isArray(tool.browser_results)) groups.push(tool.browser_results);
    if (tool.browser_results && Array.isArray(tool.browser_results.results)) {
      groups.push(tool.browser_results.results);
    }
    if (Array.isArray(tool.results)) groups.push(tool.results);
    for (const group of groups) {
      for (const r of group) {
        if (!r || typeof r !== "object") continue;
        const url = typeof r.url === "string" ? r.url.trim() : "";
        if (!/^https?:\/\//i.test(url)) continue;
        let site = "";
        try { site = new URL(url).hostname.replace(/^www\./, ""); } catch (e) { continue; }
        items.push({
          title: String(r.title || site).slice(0, 300),
          url,
          snippet: String(r.content || r.snippet || r.summary || "").replace(/\s+/g, " ").trim().slice(0, 400),
          date: String(r.date || r.published_date || r.publishedDate || "").slice(0, 40),
          site
        });
      }
    }
  }
  return items;
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return sendJson(res, 405, { error: "Bu adres sadece POST kabul eder." });
  }
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    return sendJson(res, 500, {
      code: "missing_key",
      error: "Yapay zekâ henüz bağlanmadı (GROQ_API_KEY tanımlı değil). Site sahibi kurulumu tamamlayınca cevaplar aktifleşecek."
    });
  }

  const body = await readBody(req);
  const incoming = body && Array.isArray(body.messages) ? body.messages : null;
  if (!incoming || !incoming.length) {
    return sendJson(res, 400, { error: "Mesaj bulunamadı, bir şeyler yazıp tekrar dene." });
  }
  const deepThink = Boolean(body.deepThink);
  const smartSearch = Boolean(body.smartSearch);

  const systemPrompt = smartSearch
    ? SYSTEM_PROMPT + " " + SEARCH_PROMPT_EXTRA
    : SYSTEM_PROMPT;
  const messages = [{ role: "system", content: systemPrompt }];
  for (const m of incoming.slice(-40)) {
    if (!m || (m.role !== "user" && m.role !== "assistant")) continue;
    const content = String(m.content || "").slice(0, 12000);
    if (content) messages.push({ role: m.role, content });
  }
  if (messages.length === 1) {
    return sendJson(res, 400, { error: "Mesaj bulunamadı, bir şeyler yazıp tekrar dene." });
  }

  // Kimlik doğrulama: giriş yapmamış istek yapay zekâyı kullanamaz.
  const token = bearerToken(req);
  let user = null;
  try {
    user = await verifyUser(token);
  } catch (err) {
    user = null;
  }
  if (!user) {
    return sendJson(res, 401, {
      code: "unauthorized",
      error: "Devam etmek için giriş yapmalısın. Oturumun dolmuş olabilir, tekrar giriş yapıp dene."
    });
  }

  // Kişi başı günlük limit (kota koruma). Akıllı Arama daha pahalı: 2 hak.
  const dailyLimit = Math.max(1, parseInt(process.env.DAILY_LIMIT, 10) || 40);
  try {
    const usage = await incrementUsage(token, smartSearch ? 2 : 1, dailyLimit);
    if (usage && !usage.allowed) {
      return sendJson(res, 429, {
        code: "daily_limit",
        error: "Günlük mesaj hakkın doldu (" + dailyLimit + "). Yarın tekrar gel!"
      });
    }
  } catch (err) {
    // supabase-usage.sql henüz çalıştırılmamış olabilir; site kilitlenmesin.
    console.error("DeepChat kullanım limiti uygulanamadı (fail-open):", err && err.message);
  }

  const baseModel = process.env.GROQ_MODEL || "qwen/qwen3.8-27b";
  const model = smartSearch
    ? (process.env.GROQ_SEARCH_MODEL || "openai/gpt-oss-120b")
    : deepThink
      ? (process.env.GROQ_REASONING_MODEL || baseModel)
      : baseModel;
  // Arama modelinde düşük reasoning önerilir; Derin Düşünme de açıksa orta seviye.
  const reasoningEffort = smartSearch
    ? (deepThink ? "medium" : "low")
    : deepThink ? "medium" : null;
  // Derin Düşünme açıkken düşünme metni ayrı alanda gelsin (parsed);
  // kapalıyken hiç gösterilmesin (hidden).
  const reasoningFormat = deepThink ? "parsed" : "hidden";

  async function callGroq(effort, format) {
    const payload = { model, messages, stream: true, temperature: 0.7 };
    if (effort) payload.reasoning_effort = effort;
    if (format) payload.reasoning_format = format;
    if (smartSearch) {
      payload.tools = [{ type: "browser_search" }];
      payload.tool_choice = "auto";
    }
    return fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + apiKey
      },
      body: JSON.stringify(payload)
    });
  }

  let upstream;
  try {
    upstream = await callGroq(reasoningEffort, reasoningFormat);
    if (!upstream.ok && upstream.status === 400) {
      // Model reasoning_format'ı desteklemiyor olabilir: önce formatsız
      // (effort kalarak), yine 400 ise reasoning parametrelerisiz tekrar dene.
      // Arama aracı her denemede payload'da kalır.
      upstream = await callGroq(reasoningEffort, null);
      if (!upstream.ok && upstream.status === 400 && reasoningEffort) {
        upstream = await callGroq(null, null);
      }
    }
  } catch (err) {
    return sendJson(res, 502, { error: "Yapay zekâ servisine ulaşılamadı, birazdan tekrar dene." });
  }

  if (!upstream.ok || !upstream.body) {
    if (upstream.status === 429) {
      return sendJson(res, 429, {
        code: "rate_limit",
        error: "Şu an çok yoğunluk var (ücretsiz kota doldu). Bir dakika bekleyip tekrar dene."
      });
    }
    if (upstream.status === 401 || upstream.status === 403) {
      return sendJson(res, 500, {
        code: "bad_key",
        error: "Yapay zekâ bağlantısında yetki sorunu var; site sahibinin anahtarı kontrol etmesi gerekiyor."
      });
    }
    return sendJson(res, 502, { error: "Yapay zekâ servisi hata verdi (" + upstream.status + "), birazdan tekrar dene." });
  }

  res.statusCode = 200;
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");

  // Akışı yapılandırılmış olaylara çevirerek ilet: cevap içeriği, (Derin
  // Düşünme açıkken) düşünme parçaları ve (Akıllı Arama açıkken) yeni
  // bulunan kaynaklar. Kaynaklar URL'e göre tekilleştirilir, numara sırası
  // ilk görülme sırasıdır.
  const seenSourceUrls = new Set();
  let sourceCount = 0;
  function writeEvent(obj) {
    res.write("data: " + JSON.stringify(obj) + "\n\n");
  }
  function forwardSources(executedTools) {
    if (!smartSearch) return;
    const fresh = [];
    for (const item of extractSourceItems(executedTools)) {
      if (seenSourceUrls.has(item.url)) continue;
      seenSourceUrls.add(item.url);
      sourceCount += 1;
      fresh.push(Object.assign({ index: sourceCount }, item));
    }
    if (fresh.length) writeEvent({ deepchat: { type: "sources", items: fresh } });
  }
  function forwardLine(line) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const data = trimmed.slice(5).trim();
    if (data === "[DONE]") {
      res.write("data: [DONE]\n\n");
      return;
    }
    let json;
    try { json = JSON.parse(data); } catch (e) { return; }
    const choice = json.choices && json.choices[0];
    const delta = (choice && choice.delta) || {};
    // Kaynaklar delta'da, choice'da veya üst düzeyde gelebilir.
    forwardSources(delta.executed_tools || (choice && choice.executed_tools) || json.executed_tools);
    if (deepThink) {
      const reasoning = typeof delta.reasoning === "string" ? delta.reasoning
        : typeof delta.reasoning_content === "string" ? delta.reasoning_content
        : "";
      if (reasoning) writeEvent({ deepchat: { type: "reasoning", text: reasoning } });
    }
    if (typeof delta.content === "string" && delta.content) {
      writeEvent({ choices: [{ delta: { content: delta.content } }] });
    }
  }

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) forwardLine(line);
    }
    buffer += decoder.decode();
    if (buffer.trim()) forwardLine(buffer);
  } catch (err) {
    // Akış yarıda koptu; eldeki kısmi cevap kullanıcıda kalır.
  } finally {
    res.end();
  }
};

// Birim testi için
module.exports._test = { extractSourceItems, bearerToken, verifyUser, incrementUsage };
