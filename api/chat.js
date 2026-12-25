// DeepChat — Vercel serverless fonksiyonu: Groq'a streaming proxy.
// GROQ_API_KEY sadece sunucu ortam değişkeninden okunur, frontend'e asla gönderilmez.
// Ortam değişkenleri:
//   GROQ_API_KEY          (zorunlu)
//   GROQ_MODEL            (varsayılan: qwen/qwen3.8-27b)
//   GROQ_REASONING_MODEL  (Derin Düşünme açıkken; boşsa GROQ_MODEL kullanılır)
//   GROQ_SEARCH_MODEL     (Akıllı Arama açıkken; varsayılan: openai/gpt-oss-120b,
//                          yerleşik browser_search aracını destekleyen model gerekir)

const SYSTEM_PROMPT = [
  "Sen DeepChat'sin, Türkçe konuşan yardımsever bir yapay zekâ asistanısın.",
  "Kendini tanıtman gerekirse \"Ben DeepChat\" de.",
  "Kullanıcı başka dilde yazmadıkça her zaman Türkçe cevap ver.",
  "Cevapların net, doğru ve ölçülü olsun; gereksiz uzatma.",
  "Kod istenirse Markdown kod bloğu kullan ve kısaca açıkla.",
  "Bilmediğin şeyi uydurma; emin değilsen bunu açıkça söyle."
].join(" ");

// Akıllı Arama: Groq'un yerleşik browser_search aracı (sunucu tarafında çalışır,
// ek anahtar gerekmez). tool_choice "auto" olduğu için model yalnızca güncel /
// gerçek zamanlı bilgi gerektiğinde arar, her mesajda zorla arama yapmaz.
const SEARCH_PROMPT_EXTRA = [
  "Güncel veya gerçek zamanlı bilgi gerekirse (haberler, fiyatlar, hava durumu,",
  "son gelişmeler gibi) web'de ara ve cevabını arama sonuçlarına dayandır.",
  "Arama yaptıysan kullandığın kaynakları cevabın sonunda \"Kaynaklar\" başlığı",
  "altında Markdown bağlantısı olarak listele."
].join(" ");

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

  async function callGroq(effort) {
    const payload = { model, messages, stream: true, temperature: 0.7 };
    if (effort) payload.reasoning_effort = effort;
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
    upstream = await callGroq(reasoningEffort);
    if (!upstream.ok && reasoningEffort && upstream.status === 400) {
      // Model reasoning parametresini desteklemiyorsa parametresiz tekrar dene
      // (arama aracı payload'da kalır).
      upstream = await callGroq(null);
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

  // Akışı süzerek ilet: yalnızca cevap içeriği (delta.content) kullanıcıya gider.
  // Arama modundaki executed_tools / tool delta'ları ve reasoning parçaları
  // ham hâliyle gösterilmez.
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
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
    const content = choice && choice.delta && choice.delta.content;
    if (typeof content === "string" && content) {
      res.write("data: " + JSON.stringify({
        choices: [{ delta: { content } }]
      }) + "\n\n");
    }
  }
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
