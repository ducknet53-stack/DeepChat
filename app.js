"use strict";
/* DeepChat v1 — vanilla JS tek sayfa uygulaması */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const CFG = (typeof window !== "undefined" && window.DEEPCHAT_CONFIG) || {};
const SUPABASE_READY = Boolean(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && typeof window !== "undefined" && window.supabase);
const sb = SUPABASE_READY ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY) : null;

const state = {
  user: null,            // Supabase kullanıcısı
  preview: false,        // önizleme modu (kurulum yokken)
  guest: false,          // kayıtsız deneme (3 mesaj, sonra kayıt istenir)
  chats: [],             // {id,title,createdAt,messages:[{role,content,attach?,vote?,reasoning?,reasoningSeconds?,sources?}]}
  activeChatId: null,
  deepThink: false,
  smartSearch: true,
  attachName: null,
  streaming: false,
  waitingLabel: "",
  abort: null,
  searchQuery: ""
};

const GREETINGS = [
  "Merhaba, sohbetimize başlayalım",
  "Merhaba, size nasıl yardımcı olabilirim?",
  "Merhaba, bugün ne yapalım?"
];

/* ---------- yardımcılar ---------- */
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(t._h); t._h = setTimeout(() => { t.hidden = true; }, 2600);
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function uid() {
  // Sohbet kimlikleri Supabase'de uuid; yeni sohbetler uuid alır.
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === "x" ? r : (r & 0x3 | 0x8)).toString(16);
  });
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function maskEmail(email) {
  if (!email || !email.includes("@")) return email || "DeepChat";
  const [name, domain] = email.split("@");
  if (name.length <= 4) return email;
  return name.slice(0, 4) + "****" + name.slice(-3) + "@" + domain;
}
async function copyText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg || "Kopyalandı"); }
  catch (e) { toast("Kopyalanamadı"); }
}

/* ---------- tema ---------- */
const themeMedia = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : { matches: false, addEventListener() {} };
function themeChoice() { return localStorage.getItem("deepchat_theme") || "system"; }
function applyTheme() {
  const choice = themeChoice();
  const dark = choice === "dark" || (choice === "system" && themeMedia.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  const hl = $("#hljs-light"), hd = $("#hljs-dark");
  if (hl && hd) { hl.disabled = dark; hd.disabled = !dark; }
  $$(".theme-card").forEach(c => c.classList.toggle("is-selected", c.dataset.themeChoice === choice));
}
themeMedia.addEventListener("change", applyTheme);
if (typeof document !== "undefined") $$(".theme-card").forEach(card => card.addEventListener("click", () => {
  localStorage.setItem("deepchat_theme", card.dataset.themeChoice);
  applyTheme();
}));

/* ---------- görünüm geçişi ---------- */
function showAuth(which) {
  $("#chat-view").hidden = true;
  $("#auth-view").hidden = false;
  $("#signup-form").hidden = which !== "signup";
  $("#login-form").hidden = which !== "login";
  $("#setup-note").hidden = SUPABASE_READY;
}
/* ---------- kayıtsız deneme (misafir) ---------- */
const GUEST_LIMIT = 3;
const GUEST_KEY = "deepchat_guest_used_v1";
function guestUsed() {
  const n = parseInt(localStorage.getItem(GUEST_KEY), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
function guestRemaining() { return Math.max(0, GUEST_LIMIT - guestUsed()); }
function setGuestUsed(n) {
  try { localStorage.setItem(GUEST_KEY, String(Math.max(0, n))); } catch (e) { /* kota */ }
  updateGuestBadge();
}
function updateGuestBadge() {
  const badge = $("#preview-badge");
  if (!badge) return;
  if (state.guest) {
    badge.hidden = false;
    badge.textContent = guestRemaining() > 0
      ? "Misafir — " + guestRemaining() + " mesaj hakkın kaldı"
      : "Misafir hakkın doldu — kayıt ol";
  } else if (state.preview) {
    badge.hidden = false;
    badge.textContent = "Önizleme modu";
  } else {
    badge.hidden = true;
  }
}
function enterGuest() {
  state.guest = true;
  state.preview = false;
  state.user = null;
  state.activeChatId = null;
  loadChats();
  showChat();
  if (guestRemaining() > 0) {
    toast("Kayıtsız deniyorsun — " + guestRemaining() + " mesaj hakkın var, sonra kayıt olman gerekir");
  }
}
function askRegister() {
  toast("Misafir mesaj hakkın doldu. Devam etmek için ücretsiz kayıt ol — günde 40 mesaj senin olur");
  showAuth("signup");
}

function showChat() {
  $("#auth-view").hidden = true;
  $("#chat-view").hidden = false;
  updateGuestBadge();
  const email = state.user ? state.user.email : "onizleme@deepchat";
  $("#profile-mail").textContent = state.guest ? "Misafir kullanıcı"
    : state.preview ? "Önizleme kullanıcısı" : maskEmail(email);
  $("#profile-avatar").textContent = state.guest ? "M" : (email || "D").charAt(0).toUpperCase();
  const logoutBtn = document.querySelector('#profile-menu button[data-menu="logout"]');
  if (logoutBtn) logoutBtn.textContent = state.guest ? "Kayıt ol / Giriş yap" : "Oturumu kapat";
  renderChatList();
  renderMessages();
  $("#composer-input").focus();
}

// Giriş sonrası: bu kullanıcının yerel önbelleğini göster, sonra sunucuyla eşitle.
function enterChat(user) {
  state.user = user;
  state.preview = false;
  state.guest = false;
  state.activeChatId = null;
  loadChats();
  showChat();
  syncFromServer();
}

/* ---------- kimlik (Supabase Auth) ---------- */
function authMsg(el, text, kind) {
  el.textContent = text || "";
  el.className = "auth-msg" + (text ? " show " + (kind || "error") : "");
}
function trAuthError(err) {
  const m = (err && err.message) || "";
  if (/invalid login credentials/i.test(m)) return "E-posta veya şifre hatalı.";
  if (/already registered|already exists/i.test(m)) return "Bu e-posta ile zaten bir hesap var, giriş yapmayı dene.";
  if (/password should be/i.test(m)) return "Şifre en az 6 karakter olmalı.";
  if (/invalid.*email/i.test(m)) return "Geçerli bir e-posta adresi yaz.";
  if (/token.*expired|otp.*expired/i.test(m)) return "Kodun süresi dolmuş, yeni kod iste.";
  if (/invalid.*token|otp/i.test(m)) return "Kod hatalı, maildeki kodu kontrol et.";
  if (/rate limit|too many/i.test(m)) return "Çok deneme yapıldı, biraz bekleyip tekrar dene.";
  if (/network|fetch/i.test(m)) return "Bağlantı sorunu oldu, interneti kontrol et.";
  return "Bir şeyler ters gitti: " + m;
}
function validEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); }

let codeCountdown = null;
async function sendCode() {
  const email = $("#su-email").value.trim();
  const password = $("#su-password").value;
  const msg = $("#su-msg");
  if (!validEmail(email)) return authMsg(msg, "Önce geçerli bir e-posta adresi yaz.");
  if (!SUPABASE_READY) return authMsg(msg, "Kurulum bekleniyor: Supabase bağlı değil, kod gönderilemiyor. Önizleme modunda gezebilirsin.");
  const btn = $("#send-code-btn");
  btn.disabled = true;
  try {
    if (password) {
      // Şifre yazılmışsa kayıt başlatılır, doğrulama kodu maille gider.
      const { error } = await sb.auth.signUp({ email, password });
      if (error) throw error;
    } else {
      const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
      if (error) throw error;
    }
    authMsg(msg, "Kod " + email + " adresine gönderildi. Gelen kutusu ve spam klasörüne bak.", "ok");
    let left = 60;
    btn.textContent = left + "s sonra tekrar";
    clearInterval(codeCountdown);
    codeCountdown = setInterval(() => {
      left -= 1;
      if (left <= 0) { clearInterval(codeCountdown); btn.disabled = false; btn.textContent = "Kodu gönder"; }
      else btn.textContent = left + "s sonra tekrar";
    }, 1000);
    $("#su-code").focus();
  } catch (err) {
    btn.disabled = false;
    authMsg(msg, trAuthError(err));
  }
}

async function handleSignup(ev) {
  ev.preventDefault();
  const email = $("#su-email").value.trim();
  const password = $("#su-password").value;
  const password2 = $("#su-password2").value;
  const code = $("#su-code").value.trim();
  const msg = $("#su-msg");
  if (!validEmail(email)) return authMsg(msg, "Geçerli bir e-posta adresi yaz.");
  if (password.length < 6) return authMsg(msg, "Şifre en az 6 karakter olmalı.");
  if (password !== password2) return authMsg(msg, "Şifreler birbiriyle uyuşmuyor.");
  if (!SUPABASE_READY) return authMsg(msg, "Kurulum bekleniyor: Supabase bağlı değil, gerçek kayıt yapılamıyor. Önizleme modunda gezebilirsin.");
  const btn = $("#su-submit"); btn.disabled = true;
  try {
    if (code) {
      let res = await sb.auth.verifyOtp({ email, token: code, type: "signup" });
      if (res.error) res = await sb.auth.verifyOtp({ email, token: code, type: "email" });
      if (res.error) throw res.error;
      // Kodla girildiyse şifreyi hesaba işle.
      await sb.auth.updateUser({ password });
      toast("DeepChat hesabın oluşturuldu, hoş geldin!");
      enterChat(res.data.user);
    } else {
      const { data, error } = await sb.auth.signUp({ email, password });
      if (error) throw error;
      if (data.session) {
        toast("DeepChat hesabın oluşturuldu, hoş geldin!");
        enterChat(data.user);
      } else {
        authMsg(msg, "Kayıt başlatıldı. Mailine gelen kodu Kod alanına yazıp tekrar Kayıt Ol'a bas.", "ok");
        $("#su-code").focus();
      }
    }
  } catch (err) {
    authMsg(msg, trAuthError(err));
  } finally { btn.disabled = false; }
}

async function handleLogin(ev) {
  ev.preventDefault();
  const email = $("#li-email").value.trim();
  const password = $("#li-password").value;
  const msg = $("#li-msg");
  if (!validEmail(email)) return authMsg(msg, "Geçerli bir e-posta adresi yaz.");
  if (!password) return authMsg(msg, "Şifreni yaz.");
  if (!SUPABASE_READY) return authMsg(msg, "Kurulum bekleniyor: Supabase bağlı değil, gerçek giriş yapılamıyor. Önizleme modunda gezebilirsin.");
  const btn = $("#li-submit"); btn.disabled = true;
  try {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    enterChat(data.user);
  } catch (err) {
    authMsg(msg, trAuthError(err));
  } finally { btn.disabled = false; }
}

async function handleForgot(ev) {
  ev.preventDefault();
  const email = $("#li-email").value.trim();
  const msg = $("#li-msg");
  if (!validEmail(email)) return authMsg(msg, "Şifre sıfırlama için önce e-postanı yaz.");
  if (!SUPABASE_READY) return authMsg(msg, "Kurulum bekleniyor: Supabase bağlı değil.");
  try {
    const { error } = await sb.auth.resetPasswordForEmail(email);
    if (error) throw error;
    authMsg(msg, "Şifre sıfırlama bağlantısı " + email + " adresine gönderildi.", "ok");
  } catch (err) { authMsg(msg, trAuthError(err)); }
}

async function logout() {
  if (state.guest) {
    // Misafir sohbetleri yerel kalır; kayıt/giriş sonrası hesaba taşınır.
    state.guest = false;
    showAuth("signup");
    return;
  }
  // Bekleyen senkronu gönder; başarılıysa bu kullanıcının yerel önbelleğini
  // temizle ki aynı cihazda başka hesap önceki sohbetleri görmesin.
  const userId = state.user && state.user.id;
  const flushed = await flushSync();
  if (sb && state.user) { try { await sb.auth.signOut(); } catch (e) { /* yoksay */ } }
  if (flushed && userId) { try { localStorage.removeItem(chatsKey(userId)); } catch (e) { /* yoksay */ } }
  state.user = null; state.preview = false; state.activeChatId = null;
  state.chats = []; syncedIds = new Set();
  showAuth("login");
}

/* ---------- sohbetler (Supabase senkronu + localStorage önbellek) ---------- */
// Giriş yapmış kullanıcıda sohbetler Supabase public.chats tablosunda saklanır;
// localStorage kullanıcı bazlı önbellektir (çevrimdışı/hata durumunda yerel
// kopya kullanılır, kullanıcı kilitlenmez). Önizleme modunda eski davranış:
// yalnızca localStorage. Tablo kurulumu: supabase-chats.sql
const CHATS_KEY = "deepchat_chats_v1"; // önizleme + senkron öncesi eski kayıtlar
function chatsKey(userId) { return userId ? CHATS_KEY + "_" + userId : CHATS_KEY; }
let syncedIds = new Set();   // sunucuda var olduğunu bildiğimiz sohbet kimlikleri
let syncTimer = null;
let syncWarned = false;

function readLocalChats(key) {
  try {
    const list = JSON.parse(localStorage.getItem(key));
    return Array.isArray(list) ? list : [];
  } catch (e) { return []; }
}
function loadChats() {
  if (state.user && !state.preview) {
    state.chats = readLocalChats(chatsKey(state.user.id));
    if (!state.chats.length) {
      // Senkron öncesi (hesapsız) kayıtlar ilk girişte bu hesaba taşınır;
      // taşındıktan sonra eski anahtar silinir ki başka hesap görmesin.
      const legacy = readLocalChats(CHATS_KEY);
      if (legacy.length) {
        state.chats = legacy;
        try { localStorage.removeItem(CHATS_KEY); } catch (e) { /* yoksay */ }
      }
    }
  } else {
    state.chats = readLocalChats(CHATS_KEY);
  }
  normalizeChatIds();
}
// Eski (uuid olmayan) kimliklere uuid ver; aktif sohbet işaretini koru.
function normalizeChatIds() {
  for (const chat of state.chats) {
    if (!UUID_RE.test(chat.id || "")) {
      const oldId = chat.id;
      chat.id = uid();
      if (state.activeChatId === oldId) state.activeChatId = chat.id;
    }
    if (!chat.createdAt) chat.createdAt = Date.now();
    if (!chat.updatedAt) chat.updatedAt = chat.createdAt;
    if (!Array.isArray(chat.messages)) chat.messages = [];
  }
}
function saveChats() {
  const active = activeChat();
  if (active) active.updatedAt = Date.now();
  const key = state.user && !state.preview ? chatsKey(state.user.id) : CHATS_KEY;
  try { localStorage.setItem(key, JSON.stringify(state.chats)); } catch (e) { /* kota dolu */ }
  scheduleSync();
}

/* --- sunucu eşlemesi --- */
function chatToRow(chat, userId) {
  return {
    id: chat.id,
    user_id: userId,
    title: chat.title || "Yeni sohbet",
    // reasoning/sources jsonb içinde korunur; arayüz bayrakları (_...) gitmez.
    messages: (chat.messages || []).map(m => {
      const out = {};
      for (const k of Object.keys(m)) if (!k.startsWith("_")) out[k] = m[k];
      return out;
    }),
    created_at: new Date(chat.createdAt || Date.now()).toISOString(),
    updated_at: new Date(chat.updatedAt || chat.createdAt || Date.now()).toISOString()
  };
}
function rowToChat(row) {
  return {
    id: row.id,
    title: row.title || "Yeni sohbet",
    createdAt: Date.parse(row.created_at) || Date.now(),
    updatedAt: Date.parse(row.updated_at) || Date.parse(row.created_at) || Date.now(),
    messages: Array.isArray(row.messages) ? row.messages : []
  };
}
// Sunucu + yerel birleşimi: aynı kimlikte yeni olan kazanır, yalnızca yerelde
// olanlar (taşınacaklar) korunur. Sonuç güncelleme sırasına göre dizilir.
function mergeChats(local, remote) {
  const byId = new Map();
  for (const chat of remote) byId.set(chat.id, chat);
  for (const chat of local) {
    const existing = byId.get(chat.id);
    if (!existing || (chat.updatedAt || 0) > (existing.updatedAt || 0)) byId.set(chat.id, chat);
  }
  return Array.from(byId.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}
async function fetchRemoteChats(client, userId) {
  const { data, error } = await client.from("chats")
    .select("id,title,messages,created_at,updated_at")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return (data || []).map(rowToChat);
}
async function pushChats(client, userId, chats) {
  if (!chats.length) return;
  const { error } = await client.from("chats")
    .upsert(chats.map(c => chatToRow(c, userId)), { onConflict: "id" });
  if (error) throw error;
}
async function deleteRemoteChats(client, userId, ids) {
  if (!ids.length) return;
  const { error } = await client.from("chats").delete()
    .eq("user_id", userId).in("id", ids);
  if (error) throw error;
}
function syncUnavailable() {
  if (!syncWarned) {
    syncWarned = true;
    toast("Sohbetler senkronlanamadı, bu cihazda saklanıyor.");
  }
}
// Girişte: sunucudakileri al, yerelde olup sunucuda olmayanları taşı.
async function syncFromServer() {
  if (!sb || !state.user || state.preview) return;
  const userId = state.user.id;
  try {
    const remote = await fetchRemoteChats(sb, userId);
    if (!state.user || state.user.id !== userId) return; // bu arada çıkış/hesap değişti
    syncedIds = new Set(remote.map(c => c.id));
    state.chats = mergeChats(state.chats, remote);
    normalizeChatIds();
    saveChats(); // önbelleği tazele + taşınacakları debounce ile gönder
    renderChatList(); renderMessages();
  } catch (e) { syncUnavailable(); }
}
function scheduleSync() {
  if (!sb || !state.user || state.preview) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(flushSync, 800);
}
// Değişiklikleri gönder: mevcutları upsert et, silinenleri sunucudan da sil.
// Akış sürerken yazılmaz; bitişte saveChats yeniden zamanlar.
async function flushSync() {
  clearTimeout(syncTimer); syncTimer = null;
  if (!sb || !state.user || state.preview) return true;
  if (state.streaming) { scheduleSync(); return false; }
  const userId = state.user.id;
  const current = state.chats.slice();
  const currentIds = new Set(current.map(c => c.id));
  const removed = Array.from(syncedIds).filter(id => !currentIds.has(id));
  try {
    await pushChats(sb, userId, current);
    await deleteRemoteChats(sb, userId, removed);
    if (state.user && state.user.id === userId) syncedIds = currentIds;
    syncWarned = false;
    return true;
  } catch (e) { syncUnavailable(); return false; }
}
function activeChat() { return state.chats.find(c => c.id === state.activeChatId) || null; }
function newChat() {
  state.activeChatId = null;
  $("#greeting-text").textContent = GREETINGS[Math.floor(Math.random() * GREETINGS.length)];
  renderChatList(); renderMessages();
  closeDrawer();
  $("#composer-input").focus();
}
function ensureChat(firstText) {
  let chat = activeChat();
  if (!chat) {
    chat = {
      id: uid(),
      title: firstText.replace(/\s+/g, " ").slice(0, 42) || "Yeni sohbet",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: []
    };
    state.chats.unshift(chat);
    state.activeChatId = chat.id;
  }
  return chat;
}
function isToday(ts) {
  const d = new Date(ts), n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
}
function renderChatList() {
  const list = $("#chat-list");
  const q = state.searchQuery.trim().toLocaleLowerCase("tr");
  const visible = state.chats.filter(c => !q || c.title.toLocaleLowerCase("tr").includes(q));
  if (!visible.length) {
    list.innerHTML = '<div class="empty-history"><span class="ring"></span>' +
      (q ? "Sonuç bulunamadı" : "Sohbet geçmişi yok") + "</div>";
    return;
  }
  const groups = [["Bugün", visible.filter(c => isToday(c.createdAt))],
                  ["Önceki", visible.filter(c => !isToday(c.createdAt))]];
  list.innerHTML = groups.filter(g => g[1].length).map(([label, items]) =>
    '<div class="chat-group-label">' + label + "</div>" +
    items.map(c =>
      '<div class="chat-item' + (c.id === state.activeChatId ? " is-active" : "") + '" data-chat="' + c.id + '">' +
        '<span class="chat-item-title">' + esc(c.title) + "</span>" +
        '<button class="chat-item-menu" data-del="' + c.id + '" aria-label="Sohbeti sil" title="Sil">' +
          '<svg><use href="#i-trash"/></svg></button>' +
      "</div>"
    ).join("")
  ).join("");
  $$(".chat-item", list).forEach(el => el.addEventListener("click", ev => {
    const del = ev.target.closest("[data-del]");
    if (del) {
      ev.stopPropagation();
      state.chats = state.chats.filter(c => c.id !== del.dataset.del);
      if (state.activeChatId === del.dataset.del) state.activeChatId = null;
      saveChats(); renderChatList(); renderMessages();
      toast("Sohbet silindi");
      return;
    }
    state.activeChatId = el.dataset.chat;
    renderChatList(); renderMessages(); closeDrawer();
  }));
}

/* ---------- kaynaklar / atıflar ---------- */
// Modelin bıraktığı 【3†L7-L22】 benzeri atıf işaretlerini [3] biçimine çevir,
// numarasız köşeli işaretleri temizle.
function cleanCitations(text) {
  return String(text || "")
    .replace(/【\s*(\d+)\s*†[^】]*】/g, "[$1]")
    .replace(/【[^】]*】/g, "");
}
function validHttpUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u : null;
  } catch (e) { return null; }
}
function sourceSite(source) {
  if (source.site) return source.site;
  const u = validHttpUrl(source.url);
  return u ? u.hostname.replace(/^www\./, "") : "";
}
function faviconHtml(source, cls) {
  const u = validHttpUrl(source.url);
  if (!u) return "";
  const src = "https://www.google.com/s2/favicons?domain=" +
    encodeURIComponent(u.hostname) + "&sz=64";
  return '<img class="' + (cls || "favicon") + '" src="' + esc(src) +
    '" alt="" loading="lazy" data-favicon>';
}
function bindFavicons(root) {
  $$("[data-favicon]", root).forEach(img => {
    img.addEventListener("error", () => { img.style.display = "none"; });
  });
}
// [1] [2] atıflarını üst simge düğmeye çevir (kod bloğu ve bağlantı içindekiler hariç).
function linkifyCitations(html, sources) {
  if (!sources || !sources.length) return html;
  const known = new Set(sources.map(s => Number(s.index)));
  const holder = document.createElement("div");
  holder.innerHTML = html;
  const walker = document.createTreeWalker(holder, NodeFilter.SHOW_TEXT);
  const textNodes = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode);
  for (const node of textNodes) {
    if (!/\[\d+\]/.test(node.nodeValue)) continue;
    if (node.parentElement.closest("code, pre, a, sup")) continue;
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of node.nodeValue.matchAll(/\[(\d+)\]/g)) {
      let n = Number(m[1]);
      if (n === 0) n = 1; // model bazen 0'dan başlayan atıf bırakıyor
      if (!known.has(n)) continue;
      frag.appendChild(document.createTextNode(node.nodeValue.slice(last, m.index)));
      const sup = document.createElement("sup");
      sup.className = "cite";
      sup.dataset.cite = String(n);
      sup.title = "Kaynağı gör";
      sup.textContent = String(n);
      frag.appendChild(sup);
      last = m.index + m[0].length;
    }
    if (!last) continue;
    frag.appendChild(document.createTextNode(node.nodeValue.slice(last)));
    node.parentNode.replaceChild(frag, node);
  }
  return holder.innerHTML;
}

/* ---------- Markdown ---------- */
// LaTeX parçalarını Markdown'dan önce yer tutucuyla ayırır; böylece alt çizgi/yıldız
// gibi işaretler Markdown tarafından bozulmaz. Kod blokları ve satır içi koda dokunulmaz.
// Para birimi olarak geçen $ (örn. "$5 ile $10 arası") matematik sanılmaz: satır içi
// formül boşlukla başlayıp bitemez ve yalnızca sayı/para ifadesi olamaz.
function extractMath(text) {
  const items = [];
  const stash = (tex, display, raw) => {
    const token = "\uE000MATH" + items.length + "\uE001";
    items.push({ token, tex, display, raw });
    return token;
  };
  const scan = (segment) => {
    let out = "";
    let i = 0;
    while (i < segment.length) {
      const rest = segment.slice(i);
      let m;
      if ((m = rest.match(/^\$\$([\s\S]+?)\$\$/)) && m[1].trim()) {
        out += stash(m[1].trim(), true, m[0]);
        i += m[0].length;
      } else if ((m = rest.match(/^\\\[([\s\S]+?)\\\]/)) && m[1].trim()) {
        out += stash(m[1].trim(), true, m[0]);
        i += m[0].length;
      } else if ((m = rest.match(/^\\\((.+?)\\\)/)) && m[1].trim() && !/\n/.test(m[1])) {
        out += stash(m[1].trim(), false, m[0]);
        i += m[0].length;
      } else if (segment[i] === "$" && segment[i - 1] !== "\\" &&
                 !/[0-9A-Za-z]/.test(segment[i - 1] || "")) {
        const end = segment.indexOf("$", i + 1);
        const tex = end > i + 1 ? segment.slice(i + 1, end) : "";
        const valid = tex && tex.length <= 300 && !/\n/.test(tex) &&
          tex.trim() === tex &&
          !/^[\d.,:%+\-\s]+$/.test(tex) &&
          /[A-Za-z\\^_=<>+*\/(){}[\]|]/.test(tex) &&
          !/\d/.test(segment[end + 1] || "");
        if (valid) {
          out += stash(tex, false, segment.slice(i, end + 1));
          i = end + 1;
        } else {
          out += segment[i];
          i += 1;
        }
      } else {
        out += segment[i];
        i += 1;
      }
    }
    return out;
  };
  const parts = text.split(/(```[\s\S]*?(?:```|$)|``[^`]*?``|`[^`\n]*?`)/g);
  const processed = parts.map((part, idx) => (idx % 2 === 1 ? part : scan(part))).join("");
  return { text: processed, items };
}
function restoreMath(html, items) {
  for (const item of items) {
    let rendered = null;
    if (window.katex) {
      try {
        rendered = window.katex.renderToString(item.tex, {
          displayMode: item.display, throwOnError: false, strict: false
        });
      } catch (e) { rendered = null; }
    }
    if (!rendered) rendered = esc(item.raw); // CDN yoksa ham metin zararsız kalsın
    if (item.display) {
      html = html.split("<p>" + item.token + "</p>").join(rendered);
    }
    html = html.split(item.token).join(rendered);
  }
  return html;
}
function renderMarkdown(text, sources) {
  text = cleanCitations(text);
  const math = extractMath(text);
  text = math.text;
  let html;
  if (window.marked) {
    const renderer = new window.marked.Renderer();
    renderer.code = function (code, infostring) {
      const lang = (infostring || "").trim().split(/\s+/)[0] || "kod";
      let highlighted = esc(code);
      if (window.hljs) {
        try {
          highlighted = window.hljs.getLanguage(lang)
            ? window.hljs.highlight(code, { language: lang }).value
            : window.hljs.highlightAuto(code).value;
        } catch (e) { /* düz metin kalsın */ }
      }
      return '<div class="code-block"><div class="code-head"><span>' + esc(lang) + "</span>" +
        '<button class="code-copy" data-copy-code><svg><use href="#i-copy"/></svg>Kopyala</button></div>' +
        '<pre><code class="hljs language-' + esc(lang) + '">' + highlighted + "</code></pre></div>";
    };
    renderer.link = function (href, title, linkText) {
      const safe = /^(https?:|mailto:)/i.test(href || "") ? href : "#";
      return '<a href="' + esc(safe) + '" target="_blank" rel="noopener noreferrer">' +
        linkText + "</a>";
    };
    html = window.marked.parse(text, { renderer, breaks: true, gfm: true });
  } else {
    // CDN yüklenemezse basit yedek: kaçış + kod blokları + kalın + satır sonu
    html = esc(text)
      .replace(/```(\w*)\n([\s\S]*?)```/g, (m, lang, code) =>
        '<div class="code-block"><div class="code-head"><span>' + (lang || "kod") + "</span>" +
        '<button class="code-copy" data-copy-code><svg><use href="#i-copy"/></svg>Kopyala</button></div>' +
        "<pre><code>" + code + "</code></pre></div>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g,
        '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
      .replace(/\n/g, "<br>");
  }
  if (window.DOMPurify) {
    html = window.DOMPurify.sanitize(html, { ADD_TAGS: ["button", "svg", "use"], ADD_ATTR: ["data-copy-code", "href", "class", "target", "rel"] });
  }
  html = linkifyCitations(html, sources);
  html = restoreMath(html, math.items);
  // Geniş tablo sayfayı taşırmasın: yatay kaydırılabilen sarmalayıcıya al.
  html = html.replace(/<table>[\s\S]*?<\/table>/g,
    (table) => '<div class="table-wrap">' + table + "</div>");
  // Önizleme etiketi: Markdown ham HTML'i kaçışladığı için yer tutucudan üretilir.
  html = html.replace(/\[\[ONIZLEME_ETIKETI\]\]/g,
    '<span class="preview-tag">Önizleme cevabı — gerçek yapay zekâ bağlı değil</span>');
  return html;
}
function bindCodeCopy(root) {
  $$("[data-copy-code]", root).forEach(btn => btn.addEventListener("click", () => {
    const code = btn.closest(".code-block").querySelector("code").innerText;
    copyText(code, "Kod kopyalandı");
  }));
}

/* ---------- mesaj çizimi ---------- */
function actionBtn(action, icon, label, extra) {
  return '<button class="icon-btn' + (extra || "") + '" data-action="' + action +
    '" aria-label="' + label + '" title="' + label + '"><svg><use href="#' + icon + '"/></svg></button>';
}
function messageHtml(msg, idx, isLastAssistant) {
  if (msg.role === "user") {
    return '<div class="msg-user" data-idx="' + idx + '">' +
      '<div class="msg-user-bubble">' + esc(msg.content) +
        (msg.attach ? '<div class="msg-attach">Ek: ' + esc(msg.attach) + "</div>" : "") +
      "</div>" +
      '<div class="msg-actions">' +
        actionBtn("copy", "i-copy", "Kopyala") +
        actionBtn("edit", "i-edit", "Düzenle") +
      "</div></div>";
  }
  const sources = Array.isArray(msg.sources) ? msg.sources : [];
  const isStreamingMsg = Boolean(isLastAssistant && state.streaming);
  let reasoningHtml = "";
  if (msg.reasoning) {
    const thinkingNow = isStreamingMsg && !msg.content;
    const open = thinkingNow || msg._reasoningOpen;
    const label = thinkingNow
      ? "Düşünme"
      : (msg.reasoningSeconds ? msg.reasoningSeconds + " saniye düşünüldü" : "Düşünme");
    reasoningHtml =
      '<div class="reasoning-block">' +
        '<button type="button" class="reasoning-head" data-reasoning-toggle aria-expanded="' + Boolean(open) + '">' +
          esc(label) +
          '<svg class="chevron' + (open ? " is-open" : "") + '"><use href="#i-chevron"/></svg>' +
        "</button>" +
        '<div class="reasoning-body"' + (open ? "" : " hidden") + ">" + esc(msg.reasoning) + "</div>" +
      "</div>";
  }
  let sourcesLine = "", sourcesPill = "";
  if (sources.length) {
    sourcesLine =
      '<button type="button" class="sources-line" data-sources>' +
        sources.length + " web sayfası bulundu" +
        '<svg class="chevron"><use href="#i-chevron"/></svg>' +
      "</button>";
    sourcesPill =
      '<button type="button" class="sources-pill" data-sources>' +
        '<span class="sources-favicons">' +
          sources.slice(0, 3).map(s => faviconHtml(s)).join("") +
        "</span>" +
        sources.length + " web sayfası" +
      "</button>";
  }
  const body = msg.content
    ? renderMarkdown(msg.content, sources)
    : '<span class="typing-dots"><span></span><span></span><span></span></span>' +
      (state.waitingLabel && !msg.reasoning
        ? '<span class="waiting-label">' + esc(state.waitingLabel) + "</span>"
        : "");
  return '<div class="msg-assistant" data-idx="' + idx + '">' +
    reasoningHtml +
    sourcesLine +
    '<div class="msg-body">' + body + "</div>" +
    sourcesPill +
    (msg.content ? '<div class="msg-actions">' +
      actionBtn("copy", "i-copy", "Kopyala") +
      (isLastAssistant ? actionBtn("regen", "i-refresh", "Yeniden üret") : "") +
      actionBtn("like", "i-like", "Beğen", msg.vote === "like" ? " is-on" : "") +
      actionBtn("dislike", "i-dislike", "Beğenme", msg.vote === "dislike" ? " is-on" : "") +
      actionBtn("speak", "i-sound", "Sesli oku") +
      actionBtn("share", "i-share", "Paylaş") +
    "</div>" : "") +
  "</div>";
}
function renderMessages() {
  const chat = activeChat();
  const box = $("#messages");
  const has = Boolean(chat && chat.messages.length);
  $("#empty-state").hidden = has;
  $("#ai-note").hidden = !has;
  $("#share-top-btn").hidden = !has;
  $("#chat-view").classList.toggle("has-messages", has);
  $("#chat-title-top").textContent = has ? chat.title : "";
  if (!has) { box.innerHTML = ""; return; }
  const lastAssistant = chat.messages.map(m => m.role).lastIndexOf("assistant");
  box.innerHTML = chat.messages.map((m, i) => messageHtml(m, i, i === lastAssistant)).join("");
  bindCodeCopy(box);
  bindFavicons(box);
  bindMessageActions(box);
  scrollToBottom();
}
function scrollToBottom() {
  const area = $("#scroll-area");
  area.scrollTop = area.scrollHeight;
}
function streamingAssistantEl() {
  const chat = activeChat();
  if (!chat) return null;
  const idx = chat.messages.length - 1;
  return $('.msg-assistant[data-idx="' + idx + '"]');
}
function updateStreamingBubble(text, msg) {
  const root = streamingAssistantEl();
  if (!root) return;
  const el = $(".msg-body", root);
  if (el) {
    el.innerHTML = renderMarkdown(text, msg ? msg.sources : null);
    bindCodeCopy(el);
    bindMessageActions(el);
  }
  scrollToBottom();
}
function updateStreamingReasoning(msg) {
  let root = streamingAssistantEl();
  if (!root) return;
  if (!$(".reasoning-block", root)) { renderMessages(); root = streamingAssistantEl(); }
  const body = root && $(".reasoning-body", root);
  if (body) { body.hidden = false; body.textContent = msg.reasoning; }
  scrollToBottom();
}

/* ---------- arama sonuçları modalı ---------- */
function openSources(msg) {
  const sources = (msg && Array.isArray(msg.sources)) ? msg.sources : [];
  if (!sources.length) return;
  const list = $("#sources-list");
  list.innerHTML = sources.map(s => {
    const u = validHttpUrl(s.url);
    const site = sourceSite(s);
    const meta = [site, s.date].filter(Boolean).join(" · ");
    const inner =
      '<span class="source-main">' +
        '<span class="source-meta">' + faviconHtml(s) + esc(meta) + "</span>" +
        '<span class="source-title">' + esc(s.title || site) + "</span>" +
        (s.snippet ? '<span class="source-snippet">' + esc(s.snippet) + "</span>" : "") +
      "</span>" +
      '<span class="source-num">' + esc(String(s.index)) + "</span>";
    return u
      ? '<a class="source-item" href="' + esc(u.href) + '" target="_blank" rel="noopener noreferrer">' + inner + "</a>"
      : '<div class="source-item">' + inner + "</div>";
  }).join("");
  bindFavicons(list);
  $("#sources-overlay").hidden = false;
}
function closeSources() { $("#sources-overlay").hidden = true; }

function speak(text) {
  if (!("speechSynthesis" in window)) return toast("Bu cihazda sesli okuma yok");
  if (speechSynthesis.speaking) { speechSynthesis.cancel(); return; }
  const clean = text.replace(/```[\s\S]*?```/g, " kod bloğu. ")
    .replace(/[#>*_`\-]/g, " ").replace(/\s+/g, " ").trim();
  const u = new SpeechSynthesisUtterance(clean);
  u.lang = "tr-TR";
  const tr = speechSynthesis.getVoices().find(v => v.lang && v.lang.startsWith("tr"));
  if (tr) u.voice = tr;
  speechSynthesis.speak(u);
}

function bindMessageActions(box) {
  $$("[data-sources], .cite", box).forEach(el => el.addEventListener("click", () => {
    const chat = activeChat(); if (!chat) return;
    const holder = el.closest("[data-idx]");
    const msg = holder && chat.messages[Number(holder.dataset.idx)];
    if (msg) openSources(msg);
  }));
  $$("[data-reasoning-toggle]", box).forEach(btn => btn.addEventListener("click", () => {
    const block = btn.closest(".reasoning-block");
    const body = block && $(".reasoning-body", block);
    if (!body) return;
    body.hidden = !body.hidden;
    btn.setAttribute("aria-expanded", String(!body.hidden));
    const chev = $(".chevron", btn);
    if (chev) chev.classList.toggle("is-open", !body.hidden);
    const chat = activeChat();
    const holder = btn.closest("[data-idx]");
    const msg = chat && holder && chat.messages[Number(holder.dataset.idx)];
    if (msg) msg._reasoningOpen = !body.hidden;
  }));
  $$("[data-action]", box).forEach(btn => btn.addEventListener("click", async () => {
    const chat = activeChat(); if (!chat) return;
    const idx = Number(btn.closest("[data-idx]").dataset.idx);
    const msg = chat.messages[idx]; if (!msg) return;
    const action = btn.dataset.action;
    if (action === "copy") copyText(msg.content);
    else if (action === "edit") {
      chat.messages = chat.messages.slice(0, idx);
      saveChats(); renderMessages();
      const input = $("#composer-input");
      input.value = msg.content; autoGrow(); updateSendBtn(); input.focus();
    } else if (action === "regen") {
      if (state.streaming) return;
      chat.messages = chat.messages.slice(0, idx);
      saveChats(); renderMessages();
      runAssistant(chat);
    } else if (action === "like" || action === "dislike") {
      msg.vote = msg.vote === action ? null : action;
      saveChats(); renderMessages();
    } else if (action === "speak") speak(msg.content);
    else if (action === "share") {
      if (navigator.share) { try { await navigator.share({ title: "DeepChat", text: msg.content }); } catch (e) { /* vazgeçildi */ } }
      else copyText(msg.content, "Paylaşmak için kopyalandı");
    }
  }));
}

/* ---------- cevap üretimi ---------- */
function previewAnswer(userText) {
  const t = userText.toLocaleLowerCase("tr");
  let body;
  if (/kod|python|fonksiyon|program|javascript/.test(t)) {
    body = "İşte küçük bir örnek:\n\n```python\ndef faktoriyel(n):\n    sonuc = 1\n    for i in range(2, n + 1):\n        sonuc *= i\n    return sonuc\n\nprint(faktoriyel(5))  # 120\n```\n\nFonksiyon, 2'den `n`'ye kadar tüm sayıları çarparak faktöriyeli hesaplar.";
  } else if (/merhaba|selam|kimsin|tanıt/.test(t)) {
    body = "Merhaba! Ben DeepChat, size yardımcı olmak için buradayım; sorularınızı yanıtlayabilir, bilgi verebilir ve sohbet edebilirim.";
  } else {
    body = "Sorunu aldım: **" + userText.slice(0, 120) + "**\n\nGerçek yapay zekâ bağlandığında cevabım burada akış hâlinde belirecek. Şimdilik arayüzü gezebilir, Derin Düşünme ve Akıllı Arama düğmelerini, temayı ve ayarları deneyebilirsin.";
  }
  return "[[ONIZLEME_ETIKETI]]\n\n" + body;
}

async function streamPreview(chat, assistantMsg, userText) {
  // Önizlemede de Derin Düşünme / Akıllı Arama görünümü denenebilsin diye
  // açık düğmelere göre örnek düşünme metni ve örnek kaynaklar gösterilir.
  if (state.deepThink) {
    const started = Date.now();
    const thought = "Önce soruyu parçalara ayırıyorum: kullanıcı ne istiyor, " +
      "hangi bilgiler gerekli, cevap hangi sırayla verilmeli? Sonra en net " +
      "anlatımı seçip cevabı yazıyorum.";
    assistantMsg.reasoning = "";
    for (const w of thought.split(/(?<=\s)/)) {
      if (!state.streaming) break;
      assistantMsg.reasoning += w;
      updateStreamingReasoning(assistantMsg);
      await new Promise(r => setTimeout(r, 30));
    }
    assistantMsg.reasoningSeconds = Math.max(1, Math.round((Date.now() - started) / 1000));
  }
  if (state.smartSearch) {
    assistantMsg.sources = [
      { index: 1, title: "Örnek kaynak — DeepChat önizleme", url: "https://example.com/deepchat-onizleme", snippet: "Bu, önizleme modunda gösterilen örnek bir arama sonucudur; gerçek aramada bulunan sayfalar burada listelenir.", date: "", site: "example.com" },
      { index: 2, title: "İkinci örnek kaynak", url: "https://example.org/ikinci-kaynak", snippet: "Kaynak kartına tıklayınca ilgili sayfaya gidilir.", date: "", site: "example.org" }
    ];
    renderMessages();
  }
  let full = previewAnswer(userText);
  if (state.smartSearch) full += " [1]";
  const words = full.split(/(?<=\s)/);
  let shown = "";
  for (const w of words) {
    if (!state.streaming) break;
    shown += w;
    assistantMsg.content = shown;
    updateStreamingBubble(shown, assistantMsg);
    await new Promise(r => setTimeout(r, 24));
  }
  assistantMsg.content = full;
}

async function runAssistant(chat) {
  const lastUser = [...chat.messages].reverse().find(m => m.role === "user");
  const assistantMsg = { role: "assistant", content: "" };
  chat.messages.push(assistantMsg);
  state.waitingLabel = state.smartSearch && state.deepThink
    ? "Web'de aranıyor ve düşünülüyor…"
    : state.smartSearch
      ? "Web'de aranıyor…"
      : state.deepThink
        ? "Düşünüyor…"
        : "";
  saveChats(); renderMessages();
  state.streaming = true;
  updateSendBtn();
  const payload = {
    messages: chat.messages.slice(0, -1).map(m => ({ role: m.role, content: m.content })),
    deepThink: state.deepThink,
    smartSearch: state.smartSearch,
    guest: state.guest
  };
  let guestCounted = false;
  try {
    // Önizleme modunda gerçek API çağrılmaz (etiketli örnek cevap);
    // girişli kullanıcıda oturum tokenı gönderilir, API kimliği ve
    // günlük limiti bununla doğrular. Misafir token göndermez; hakkı
    // burada sayılır, sunucu da IP başına ayrıca sınırlar.
    if (state.guest) {
      if (guestRemaining() <= 0) {
        throw Object.assign(new Error("guest-limit"), { code: "guest-limit" });
      }
      setGuestUsed(guestUsed() + 1);
      guestCounted = true;
    }
    let accessToken = "";
    if (sb && state.user && !state.preview) {
      const { data } = await sb.auth.getSession();
      accessToken = (data && data.session && data.session.access_token) || "";
    }
    if (!accessToken && !state.guest) throw Object.assign(new Error("no-api"), { code: "no-api" });
    state.abort = new AbortController();
    const headers = { "Content-Type": "application/json" };
    if (accessToken) headers["Authorization"] = "Bearer " + accessToken;
    const res = await fetch("/api/chat", {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: state.abort.signal
    });
    if (res.status === 404 || res.status === 405 || res.status === 501) throw Object.assign(new Error("no-api"), { code: "no-api" });
    if (!res.ok) {
      let data = null;
      try { data = await res.json(); } catch (e) { /* json değil */ }
      throw Object.assign(new Error((data && data.error) || "Sunucu hatası"), { code: data && data.code });
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "", text = "";
    let reasoningStartedAt = null;
    const finishReasoning = () => {
      if (reasoningStartedAt && !assistantMsg.reasoningSeconds) {
        assistantMsg.reasoningSeconds =
          Math.max(1, Math.round((Date.now() - reasoningStartedAt) / 1000));
      }
    };
    assistantMsg._finishReasoning = finishReasoning;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const data = trimmed.slice(5).trim();
        if (data === "[DONE]") continue;
        try {
          const json = JSON.parse(data);
          if (json.deepchat && json.deepchat.type === "reasoning" && state.deepThink) {
            if (!reasoningStartedAt) reasoningStartedAt = Date.now();
            assistantMsg.reasoning = (assistantMsg.reasoning || "") + json.deepchat.text;
            updateStreamingReasoning(assistantMsg);
            continue;
          }
          if (json.deepchat && json.deepchat.type === "sources" && Array.isArray(json.deepchat.items)) {
            const existing = new Set((assistantMsg.sources || []).map(s => s.url));
            assistantMsg.sources = (assistantMsg.sources || []).concat(
              json.deepchat.items.filter(s => s && s.url && !existing.has(s.url))
            );
            renderMessages();
            continue;
          }
          const delta = json.choices && json.choices[0] && json.choices[0].delta;
          if (delta && delta.content) {
            finishReasoning();
            text += delta.content;
            assistantMsg.content = text;
            updateStreamingBubble(text, assistantMsg);
          }
        } catch (e) { /* yarım satır */ }
      }
    }
    finishReasoning();
    if (!text) throw Object.assign(new Error("Boş cevap geldi"), { code: "empty" });
    assistantMsg.content = cleanCitations(text);
  } catch (err) {
    // Cevap üretilemediyse misafir hakkı iade edilir (durdurma hariç).
    if (guestCounted && err.name !== "AbortError") setGuestUsed(guestUsed() - 1);
    if (err.name === "AbortError") {
      assistantMsg.content = assistantMsg.content || "Cevap durduruldu.";
    } else if (err.code === "guest-limit" || err.code === "guest_limit") {
      assistantMsg.content = "Misafir mesaj hakkın doldu. Devam etmek için ücretsiz kayıt ol — her gün 40 mesaj hakkın olur.";
      askRegister();
    } else if (state.preview && (err.code === "no-api" || err instanceof TypeError)) {
      // Yerel önizleme: /api/chat yok. Açıkça etiketli örnek cevap.
      await streamPreview(chat, assistantMsg, lastUser ? lastUser.content : "");
    } else if (err.code === "no-api") {
      assistantMsg.content = "Oturumun süresi dolmuş olabilir. Çıkış yapıp tekrar giriş yapar mısın?";
    } else if (err instanceof TypeError) {
      assistantMsg.content = "Bağlantı sorunu oldu, cevap alınamadı. İnternetini kontrol edip tekrar dener misin?";
    } else {
      assistantMsg.content = "Üzgünüm, cevap üretilemedi. " + err.message;
    }
  } finally {
    if (assistantMsg._finishReasoning) assistantMsg._finishReasoning();
    delete assistantMsg._finishReasoning;
    assistantMsg._reasoningOpen = false;
    if (assistantMsg.content) assistantMsg.content = cleanCitations(assistantMsg.content);
    state.streaming = false;
    state.waitingLabel = "";
    state.abort = null;
    updateGuestBadge();
    if (state.guest && guestCounted && guestRemaining() <= 0 && assistantMsg.content) {
      toast("Son misafir mesajını kullandın. Devam etmek için ücretsiz kayıt ol — günde 40 mesaj senin olur");
    }
    saveChats();
    renderMessages();
    updateSendBtn();
  }
}

function sendMessage() {
  const input = $("#composer-input");
  const text = input.value.trim();
  if (!text || state.streaming) return;
  if (state.guest && guestRemaining() <= 0) { askRegister(); return; }
  const chat = ensureChat(text);
  chat.messages.push({ role: "user", content: text, attach: state.attachName || undefined });
  input.value = "";
  state.attachName = null;
  $("#attach-chip").hidden = true;
  $("#attach-input").value = "";
  autoGrow(); updateSendBtn();
  saveChats(); renderChatList(); renderMessages();
  runAssistant(chat);
}

/* ---------- mesaj kutusu ---------- */
function autoGrow() {
  const input = $("#composer-input");
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 180) + "px";
}
function updateSendBtn() {
  const btn = $("#send-btn");
  if (state.streaming) {
    btn.disabled = false;
    btn.innerHTML = '<svg><use href="#i-stop"/></svg>';
    btn.setAttribute("aria-label", "Durdur");
  } else {
    btn.disabled = !$("#composer-input").value.trim();
    btn.innerHTML = '<svg><use href="#i-up"/></svg>';
    btn.setAttribute("aria-label", "Gönder");
  }
}

/* ---------- yan liste / çekmece ---------- */
function closeDrawer() {
  $("#chat-view").classList.remove("sidebar-open");
  $("#drawer-overlay").hidden = true;
}
function openDrawer() {
  $("#chat-view").classList.add("sidebar-open");
  $("#drawer-overlay").hidden = false;
}

/* ---------- ayarlar ---------- */
function openSettings() {
  const email = state.user ? state.user.email : null;
  const name = state.guest ? "Misafir kullanıcı"
    : state.preview ? "Önizleme kullanıcısı"
    : (state.user && state.user.user_metadata && state.user.user_metadata.name) || "DeepChat kullanıcısı";
  $("#settings-name").textContent = name;
  $("#settings-name-2").textContent = name;
  $("#settings-mail").textContent = email ? maskEmail(email)
    : state.guest ? "Misafir — kayıt olursan sohbetlerin hesabına taşınır"
    : "Önizleme modu — hesap bağlı değil";
  $("#settings-mail-2").textContent = email ? maskEmail(email) : "—";
  $("#settings-avatar").textContent = (email || "D").charAt(0).toUpperCase();
  $("#lang-select").value = localStorage.getItem("deepchat_lang") || "system";
  applyTheme();
  $("#settings-overlay").hidden = false;
}
function closeSettings() { $("#settings-overlay").hidden = true; }

/* ---------- yasal metinler ---------- */
const LEGAL = {
  terms: {
    title: "Kullanım Koşulları",
    body: "<p><strong>DeepChat</strong> bir yapay zekâ sohbet hizmetidir. Cevaplar yapay zekâ tarafından oluşturulur; hatalı veya eksik olabilir, sadece referans amaçlıdır. Önemli kararlarda cevabı bağımsız kaynaktan doğrulayın.</p>" +
      "<p>Hesabınızın ve şifrenizin güvenliğinden siz sorumlusunuz. Hizmeti yasa dışı, zararlı veya başkalarının haklarını ihlal eden amaçlarla kullanamazsınız.</p>" +
      "<p>18 yaşından küçükseniz hizmeti velinizin izniyle kullanmalısınız. Bu metin v1 için hazırlanmış kısa bir taslaktır; yayın öncesi gözden geçirilmelidir.</p>"
  },
  privacy: {
    title: "Gizlilik Politikası",
    body: "<p>DeepChat; hesabınız için e-posta adresinizi, sohbetleriniz için yazdığınız mesajları işler. Mesajlar cevabın üretilmesi için yapay zekâ sağlayıcısına gönderilir.</p>" +
      "<p>Sohbetleriniz hesabınızda saklanır, böylece her cihazdan aynı geçmişe ulaşırsınız. Güvenlik ve destek amacıyla sohbetler yönetici tarafından incelenebilir. Sohbetlerinizi Ayarlar &gt; Veri bölümünden silebilir veya dışa aktarabilirsiniz.</p>" +
      "<p>Bu metin v1 için hazırlanmış kısa bir taslaktır; yayın öncesi gözden geçirilmelidir.</p>"
  },
  help: {
    title: "Yardım ve geri bildirim",
    body: "<p>DeepChat v1: kayıt ol, sor sorunu yaz, cevabı akış hâlinde al. <strong>Derin Düşünme</strong> açıkken düşünme süreci cevabın üstünde canlı görünür, bitince katlanır. <strong>Akıllı Arama</strong> güncel bilgi gerektiğinde web'de arar; bulunan sayfalar cevabın üstünde ve altında gösterilir, tıklayınca kaynak listesi açılır.</p>" +
      "<p>Yardım veya bir sorun mu var? Maille iletişime geçin: <a href='mailto:muse-info-talko@muse.ai?subject=DeepChat%20yard%C4%B1m'>muse-info-talko@muse.ai</a></p>"
  }
};
function openLegal(key) {
  const item = LEGAL[key]; if (!item) return;
  $("#legal-title").textContent = item.title;
  $("#legal-body").innerHTML = item.body;
  $("#legal-overlay").hidden = false;
}

/* ---------- olay bağlama ---------- */
function bindEvents() {
  // auth geçişler
  $("#goto-login").addEventListener("click", () => showAuth("login"));
  $("#goto-signup").addEventListener("click", ev => { ev.preventDefault(); showAuth("signup"); });
  $("#signup-form").addEventListener("submit", handleSignup);
  $("#login-form").addEventListener("submit", handleLogin);
  $("#send-code-btn").addEventListener("click", sendCode);
  $("#forgot-link").addEventListener("click", handleForgot);
  const previewBtn = $("#preview-enter");
  previewBtn.textContent = "Kayıtsız dene — 3 mesaj ücretsiz";
  previewBtn.addEventListener("click", () => {
    if (guestRemaining() <= 0) { askRegister(); return; }
    enterGuest();
  });
  $$("[data-eye]").forEach(btn => btn.addEventListener("click", () => {
    const input = document.getElementById(btn.dataset.eye);
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    btn.innerHTML = '<svg><use href="#' + (show ? "i-eye-off" : "i-eye") + '"/></svg>';
  }));
  $$("[data-legal]").forEach(el => el.addEventListener("click", ev => {
    ev.preventDefault(); openLegal(el.dataset.legal);
  }));
  $("#contact-link").addEventListener("click", ev => { ev.preventDefault(); openLegal("help"); });
  $("#legal-close").addEventListener("click", () => { $("#legal-overlay").hidden = true; });
  $("#legal-overlay").addEventListener("click", ev => {
    if (ev.target === ev.currentTarget) ev.currentTarget.hidden = true;
  });
  $("#contact-close").addEventListener("click", () => { $("#contact-overlay").hidden = true; });
  // Eski vercel adresinden girenlere yeni adres ekranı (oturumda bir kez)
  if (location.hostname.endsWith(".vercel.app") && !sessionStorage.getItem("deepchat_moved_seen")) {
    $("#moved-overlay").hidden = false;
    const dismissMoved = () => { $("#moved-overlay").hidden = true; sessionStorage.setItem("deepchat_moved_seen", "1"); };
    $("#moved-close").addEventListener("click", dismissMoved);
    $("#moved-stay").addEventListener("click", dismissMoved);
    $("#moved-overlay").addEventListener("click", ev => { if (ev.target.id === "moved-overlay") dismissMoved(); });
  }
  $("#contact-overlay").addEventListener("click", ev => {
    if (ev.target === ev.currentTarget) ev.currentTarget.hidden = true;
  });
  $("#sources-close").addEventListener("click", closeSources);
  $("#sources-overlay").addEventListener("click", ev => {
    if (ev.target === ev.currentTarget) closeSources();
  });

  // sohbet
  $("#new-chat-btn").addEventListener("click", newChat);
  $("#new-chat-btn-2").addEventListener("click", newChat);
  $("#collapse-btn").addEventListener("click", () => {
    if (window.innerWidth <= 760) closeDrawer();
    else {
      $("#chat-view").classList.add("sidebar-collapsed");
      $("#collapsed-tools").hidden = false;
    }
  });
  $("#expand-btn").addEventListener("click", () => {
    $("#chat-view").classList.remove("sidebar-collapsed");
    $("#collapsed-tools").hidden = true;
  });
  $("#hamburger-btn").addEventListener("click", openDrawer);
  $("#drawer-overlay").addEventListener("click", closeDrawer);
  $("#search-btn").addEventListener("click", () => {
    const row = $("#search-row");
    row.hidden = !row.hidden;
    if (!row.hidden) $("#search-input").focus();
    else { state.searchQuery = ""; $("#search-input").value = ""; renderChatList(); }
  });
  $("#search-input").addEventListener("input", ev => {
    state.searchQuery = ev.target.value;
    renderChatList();
  });
  $("#share-top-btn").addEventListener("click", async () => {
    const chat = activeChat(); if (!chat) return;
    const text = chat.messages.map(m => (m.role === "user" ? "Ben: " : "DeepChat: ") + m.content).join("\n\n");
    if (navigator.share) { try { await navigator.share({ title: chat.title, text }); } catch (e) { /* vazgeçildi */ } }
    else copyText(text, "Sohbet paylaşmak için kopyalandı");
  });

  // profil menüsü
  $("#profile-btn").addEventListener("click", ev => {
    ev.stopPropagation();
    $("#profile-menu").hidden = !$("#profile-menu").hidden;
  });
  document.addEventListener("click", ev => {
    if (!ev.target.closest(".profile-row")) $("#profile-menu").hidden = true;
  });
  $$("#profile-menu button").forEach(btn => btn.addEventListener("click", () => {
    $("#profile-menu").hidden = true;
    const action = btn.dataset.menu;
    if (action === "settings") openSettings();
    else if (action === "help") openLegal("help");
    else if (action === "contact") $("#contact-overlay").hidden = false;
    else if (action === "logout") logout();
  }));

  // mesaj kutusu
  const input = $("#composer-input");
  input.addEventListener("input", () => { autoGrow(); updateSendBtn(); });
  input.addEventListener("keydown", ev => {
    if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); sendMessage(); }
  });
  $("#send-btn").addEventListener("click", () => {
    if (state.streaming) {
      if (state.abort) state.abort.abort();
      state.streaming = false;
    } else sendMessage();
  });
  const deepBtn = $("#deepthink-toggle"), searchBtn = $("#search-toggle");
  deepBtn.addEventListener("click", () => {
    state.deepThink = !state.deepThink;
    deepBtn.classList.toggle("is-on", state.deepThink);
    deepBtn.setAttribute("aria-pressed", String(state.deepThink));
  });
  searchBtn.addEventListener("click", () => {
    state.smartSearch = !state.smartSearch;
    searchBtn.classList.toggle("is-on", state.smartSearch);
    searchBtn.setAttribute("aria-pressed", String(state.smartSearch));
  });
  $("#attach-btn").addEventListener("click", () => $("#attach-input").click());
  $("#attach-input").addEventListener("change", ev => {
    const file = ev.target.files[0];
    if (!file) return;
    state.attachName = file.name;
    $("#attach-name").textContent = file.name;
    $("#attach-chip").hidden = false;
    toast("Dosya eklendi: " + file.name + " (v1'de sadece adı gösterilir)");
  });
  $("#attach-remove").addEventListener("click", () => {
    state.attachName = null;
    $("#attach-chip").hidden = true;
    $("#attach-input").value = "";
  });

  // ayarlar
  $("#settings-close").addEventListener("click", closeSettings);
  $("#settings-overlay").addEventListener("click", ev => {
    if (ev.target === ev.currentTarget) closeSettings();
  });
  $$(".settings-tab").forEach(tab => tab.addEventListener("click", () => {
    $$(".settings-tab").forEach(t => t.classList.toggle("is-active", t === tab));
    $$(".settings-pane").forEach(p => { p.hidden = p.dataset.pane !== tab.dataset.tab; });
  }));
  $("#lang-select").addEventListener("change", ev => {
    localStorage.setItem("deepchat_lang", ev.target.value);
    toast("Dil tercihi kaydedildi (arayüz Türkçe)");
  });
  $("#change-password-btn").addEventListener("click", async () => {
    const msg = $("#profile-msg");
    if (!sb || !state.user) { msg.textContent = "Önizleme modunda şifre değiştirilemez; Supabase bağlanınca aktifleşir."; return; }
    const password = prompt("Yeni şifreni yaz (en az 6 karakter):");
    if (!password) return;
    if (password.length < 6) { msg.textContent = "Şifre en az 6 karakter olmalı."; return; }
    const { error } = await sb.auth.updateUser({ password });
    msg.textContent = error ? trAuthError(error) : "Şifren değiştirildi.";
  });
  $("#delete-all-btn").addEventListener("click", () => {
    if (!state.chats.length) { $("#data-msg").textContent = "Silinecek sohbet yok."; return; }
    if (!confirm("Tüm sohbetler silinsin mi? Bu işlem geri alınamaz.")) return;
    state.chats = []; state.activeChatId = null;
    saveChats(); renderChatList(); renderMessages();
    $("#data-msg").textContent = "Tüm sohbetler silindi.";
  });
  $("#export-btn").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(state.chats, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "deepchat-sohbetler.json";
    a.click();
    URL.revokeObjectURL(a.href);
    $("#data-msg").textContent = "Sohbet geçmişi JSON olarak indirildi.";
  });
  document.addEventListener("keydown", ev => {
    if (ev.key === "Escape") {
      closeSettings(); closeDrawer(); closeSources();
      $("#legal-overlay").hidden = true;
      $("#profile-menu").hidden = true;
    }
  });
}

/* ---------- örnek veri (ekran görüntüsü / tanıtım) ---------- */
function seedDemoChat() {
  const chat = {
    id: uid(), title: "Bugün İstanbul'da hava nasıl?", createdAt: Date.now(),
    messages: [
      { role: "user", content: "Bugün İstanbul'da hava nasıl? Kaynaklarıyla söyle." },
      {
        role: "assistant",
        reasoning: "Kullanıcı güncel hava durumu istiyor; bu bilgi değişken olduğu için web'de arama yapmalıyım. Bulduğum sonuçları karşılaştırıp sıcaklık ve yağış durumunu özetleyeceğim, kaynakları da numarayla belirteceğim.",
        reasoningSeconds: 6,
        sources: [
          { index: 1, title: "İstanbul Hava Durumu — 15 Günlük Tahmin", url: "https://www.mynet.com/hava-durumu/istanbul-hava-durumu-haftalik.html", snippet: "İstanbul'da bugün parçalı bulutlu, sıcaklık 8°C civarında. En yüksek 9°C, en düşük 5°C bekleniyor.", date: "26 Aralık 2026", site: "mynet.com" },
          { index: 2, title: "İstanbul için saatlik hava tahmini", url: "https://www.mgm.gov.tr/tahmin/il-ve-ilceler.aspx?il=Istanbul", snippet: "Rüzgâr kuzeyden hafif esecek, yağış olasılığı düşük.", date: "26 Aralık 2026", site: "mgm.gov.tr" },
          { index: 3, title: "Hafta sonu hava durumu", url: "https://example.com/hafta-sonu-hava", snippet: "Hafta sonu sıcaklıkların birkaç derece artması bekleniyor.", date: "", site: "example.com" }
        ],
        content: "İstanbul'da bugün parçalı bulutlu, sıcaklık **8°C** civarında; en yüksek 9°C, en düşük 5°C bekleniyor [1]. Rüzgâr kuzeyden hafif esiyor, yağış olasılığı düşük [2]. Dışarı çıkarken kalın bir mont yeterli olur."
      }
    ]
  };
  state.chats = [chat];
  state.activeChatId = chat.id;
}

/* ---------- yılbaşı karşılaması: logonun arkasında havai fişek ---------- */
// 30 Aralık – 3 Ocak arasında, oturumda bir kez gösterilir (?yilbasi=1 ile her zaman).
function isNewYearPeriod(d) {
  const m = d.getMonth(), day = d.getDate();
  return (m === 11 && day >= 30) || (m === 0 && day <= 3);
}
function initNewYear() {
  const overlay = $("#newyear-overlay");
  if (!overlay) return;
  const forced = new URLSearchParams(location.search).get("yilbasi") === "1";
  if (!forced && !isNewYearPeriod(new Date())) return;
  try {
    if (!forced && sessionStorage.getItem("deepchat_newyear_seen")) return;
    sessionStorage.setItem("deepchat_newyear_seen", "1");
  } catch (e) { /* depolama kapalıysa yine göster */ }

  overlay.hidden = false;
  const canvas = $("#newyear-canvas");
  const ctx = canvas.getContext("2d");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const COLORS = ["#FFD166", "#FF6B9D", "#6E9BFF", "#9D7BFF", "#2EE6A8", "#FF8A5B", "#FFF3D6"];
  let W = 0, H = 0, raf = 0, last = 0, nextLaunch = 0, closed = false;
  const rockets = [], sparks = [];
  // Mobilde kasmaması için: DPR ve parçacık sayısı sınırlı.
  const maxSparks = () => Math.min(320, Math.max(120, Math.floor(W * H / 2600)));

  function resize() {
    W = window.innerWidth; H = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, W < 760 ? 1.25 : 1.5);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function launch(now) {
    if (sparks.length > maxSparks()) return;
    rockets.push({
      x: W * (0.14 + Math.random() * 0.72), y: H + 6,
      vx: (Math.random() - 0.5) * 1.1,
      vy: -(H * 0.011 + Math.random() * H * 0.004),
      targetY: H * (0.14 + Math.random() * 0.34),
      color: COLORS[Math.floor(Math.random() * COLORS.length)]
    });
    nextLaunch = now + 420 + Math.random() * 420;
  }
  function explode(r) {
    const n = 42 + Math.floor(Math.random() * 26);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.14;
      const sp = 1.4 + Math.random() * 3.4;
      sparks.push({
        x: r.x, y: r.y, px: r.x, py: r.y,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: 1, decay: 0.008 + Math.random() * 0.009,
        size: 1.5 + Math.random() * 1.3,
        color: Math.random() < 0.16 ? "#FFFFFF" : r.color
      });
    }
  }
  function frame(now) {
    if (closed) return;
    const step = Math.min(32, now - last || 16.7) / 16.7;
    last = now;
    if (now >= nextLaunch) launch(now);
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    for (let i = rockets.length - 1; i >= 0; i--) {
      const r = rockets[i];
      r.x += r.vx * step; r.y += r.vy * step; r.vy += 0.045 * step;
      ctx.strokeStyle = r.color; ctx.globalAlpha = 0.9; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(r.x, r.y + 13); ctx.lineTo(r.x, r.y); ctx.stroke();
      if (r.y <= r.targetY || r.vy > -1.2) { explode(r); rockets.splice(i, 1); }
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const p = sparks[i];
      p.px = p.x; p.py = p.y;
      p.vx *= Math.pow(0.985, step); p.vy = p.vy * Math.pow(0.985, step) + 0.038 * step;
      p.x += p.vx * step; p.y += p.vy * step;
      p.life -= p.decay * step;
      if (p.life <= 0) { sparks.splice(i, 1); continue; }
      ctx.strokeStyle = p.color;
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life)) * (0.72 + Math.random() * 0.28);
      ctx.lineWidth = p.size;
      ctx.beginPath(); ctx.moveTo(p.px, p.py); ctx.lineTo(p.x, p.y); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    raf = requestAnimationFrame(frame);
  }
  function onVisibility() {
    if (closed) return;
    if (document.hidden) { cancelAnimationFrame(raf); raf = 0; }
    else if (!reduced && !raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
  }
  const autoClose = setTimeout(close, 5200);
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(autoClose);
    cancelAnimationFrame(raf);
    window.removeEventListener("resize", resize);
    document.removeEventListener("visibilitychange", onVisibility);
    document.removeEventListener("keydown", onKey, true);
    overlay.classList.add("is-leaving");
    setTimeout(() => { overlay.hidden = true; overlay.classList.remove("is-leaving"); }, 580);
  }
  function onKey(ev) { if (ev.key === "Escape") { ev.stopPropagation(); close(); } }
  overlay.addEventListener("click", close);
  document.addEventListener("keydown", onKey, true);

  if (!reduced) {
    resize();
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", onVisibility);
    // Açılışta logonun çevresinde üç patlama birden.
    const t0 = performance.now();
    launch(t0); nextLaunch = t0 + 260;
    setTimeout(() => { if (!closed) launch(performance.now()); }, 520);
    last = t0;
    raf = requestAnimationFrame(frame);
  }
}

/* ---------- başlangıç ---------- */
async function init() {
  initNewYear();
  applyTheme();
  bindEvents();
  $("#greeting-text").textContent = GREETINGS[Math.floor(Math.random() * GREETINGS.length)];

  const params = new URLSearchParams(location.search);
  if (params.get("tema") === "koyu") {
    localStorage.setItem("deepchat_theme", "dark"); applyTheme();
  } else if (params.get("tema") === "acik") {
    localStorage.setItem("deepchat_theme", "light"); applyTheme();
  }
  const screen = params.get("ekran");
  if (screen === "kayit" || screen === "giris") { showAuth(screen === "kayit" ? "signup" : "login"); return; }
  if (screen === "sohbet" || screen === "ayarlar" || params.get("onizleme") === "1") {
    state.preview = true;
    loadChats();
    if (params.get("ornek") === "1") seedDemoChat();
    showChat();
    if (screen === "ayarlar") openSettings();
    if (params.get("cekmece") === "1") openDrawer();
    // Ekran görüntüsü / tanıtım: ?dusunme=acik düşünmeyi açar, ?kaynak=1 modalı açar
    const demoMsg = activeChat() && [...activeChat().messages].reverse().find(m => m.role === "assistant");
    if (demoMsg && params.get("dusunme") === "acik") { demoMsg._reasoningOpen = true; renderMessages(); }
    if (demoMsg && params.get("kaynak") === "1") openSources(demoMsg);
    return;
  }

  if (sb) {
    const { data } = await sb.auth.getSession();
    if (data.session) { enterChat(data.session.user); return; }
    sb.auth.onAuthStateChange((event, session) => {
      if (session && !state.user) enterChat(session.user);
      if (!session && event === "SIGNED_OUT") {
        state.user = null; state.chats = []; state.activeChatId = null; syncedIds = new Set();
      }
    });
  }
  // Kayıtsız gelen önce denesin: 3 mesaj misafir hakkı, sonra kayıt istenir.
  // Hakkı bitmiş misafir doğrudan kayıt ekranını görür.
  if (guestRemaining() > 0) enterGuest();
  else showAuth("signup");
}
if (typeof document !== "undefined") document.addEventListener("DOMContentLoaded", init);
if (typeof module !== "undefined" && module.exports) {
  module.exports = { chatToRow, rowToChat, mergeChats, fetchRemoteChats, pushChats, deleteRemoteChats, normalizeChatIds, loadChats, saveChats, state, chatsKey, CHATS_KEY, guestUsed, guestRemaining, GUEST_LIMIT, isNewYearPeriod, initNewYear };
}
