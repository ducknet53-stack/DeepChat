# DeepChat

DeepSeek arayüzünden ilham alan, kendi adı ve logosuyla Türkçe yapay zekâ sohbet sitesi.
Vanilla HTML/CSS/JS tek sayfa uygulaması + Vercel serverless fonksiyonu (`api/chat.js`).
Cevapları gerçek yapay zekâ (Groq) üretir; Derin Düşünme düğmesi reasoning modeline geçer,
Akıllı Arama düğmesi Groq'un yerleşik `browser_search` aracıyla gerçek web araması yapar
ve kaynakları cevabın sonunda bağlantı olarak listeler.

## Dosyalar

| Dosya | Görevi |
|---|---|
| `index.html` | Kayıt ol / Giriş yap / Sohbet / Ayarlar ekranları |
| `styles.css` | Açık + koyu tema, mobil düzen |
| `app.js` | Kimlik, sohbet senkronu (Supabase + localStorage önbellek), Markdown/kod bloğu, streaming |
| `supabase-chats.sql` | Sohbet senkronu tablosu + RLS politikaları (bir kez çalıştırılır) |
| `supabase-usage.sql` | Kişi başı günlük mesaj limiti tablosu + RPC (bir kez çalıştırılır) |
| `admin.html` | Yönetici paneli: kullanıcı listesi → sohbetler → mesajlar |
| `supabase-admin.sql` | Admin paneli RPC'leri (bir kez çalıştırılır) |
| `favicon.svg` / `og-image.png` | Logo (favicon) ve paylaşım önizleme görseli |
| `robots.txt` / `sitemap.xml` | Arama motoru dosyaları |
| `config.js` | Supabase URL + anon key (doldurulacak) |
| `api/chat.js` | Groq streaming proxy (anahtar sadece sunucuda) |

## Kurulum

### 1) Supabase (kayıt/giriş)
1. [supabase.com](https://supabase.com) üzerinden ücretsiz proje oluştur.
2. **Authentication > Providers > Email** açık olsun. E-posta doğrulama koduyla
   kayıt için **Authentication > Email Templates > Confirm signup** şablonunda
   `{{ .Token }}` kodunun bulunduğundan emin ol (kod alanı `verifyOtp` kullanır).
3. **Project Settings > API** bölümünden **Project URL** ve **anon public** key'i al.
4. `config.js` içindeki `SUPABASE_URL` ve `SUPABASE_ANON_KEY` alanlarını doldur.
   (anon key herkese açık anahtardır; frontend'de durması normaldir.)
5. **Sohbet senkronu:** `supabase-chats.sql` dosyasının içeriğini Supabase
   panelinde **SQL Editor**'a yapıştırıp bir kez çalıştır. `public.chats`
   tablosu ve "yalnızca kendi sohbetlerin" (RLS) politikaları oluşur; giriş
   yapmış kullanıcının sohbetleri bu tabloda saklanır, hangi cihazdan
   girilirse aynı sohbetler gelir. SQL çalıştırılmazsa site çalışmaya devam
   eder ama sohbetler yalnızca o cihazda (localStorage) kalır.
6. **Günlük limit (kota koruma):** `supabase-usage.sql` dosyasının içeriğini
   de **SQL Editor**'a yapıştırıp bir kez çalıştır. `public.usage_daily`
   tablosu ve `increment_usage` RPC'si oluşur. `/api/chat` yalnızca giriş
   yapmış kullanıcıya cevap verir (Supabase access token zorunlu, yoksa 401);
   kişi başı günlük limit **40** haktır, normal mesaj 1, Akıllı Arama açıkken
   mesaj 2 hak düşer. Limit dolarsa kullanıcı "Günlük mesaj hakkın doldu
   (40). Yarın tekrar gel!" mesajını görür. SQL çalıştırılmazsa site
   kilitlenmez (fail-open) ama limit uygulanmaz; tek Groq ücretsiz kotasını
   korumak için çalıştırılması önerilir.
7. **Yönetici paneli:** `supabase-admin.sql` dosyasının içeriğini de
   **SQL Editor**'a yapıştırıp bir kez çalıştır. Panel `/admin.html`
   adresindedir; yalnızca yönetici hesabı (`yapayzekaatolyesi4@gmail.com`)
   girebilir — kilit SQL tarafındaki RPC kontrollerindedir, başka hesapla
   giriş yapılırsa panel açılmaz ve veri dönmez. Panelde kullanıcı mailleri
   listelenir, maile tıklayınca o kullanıcının sohbetleri, sohbete
   tıklayınca mesajları görünür; üstte toplam kullanıcı/sohbet ve bugünkü
   mesaj hakkı istatistikleri vardır. SQL çalıştırılmazsa panel açılır ama
   veri yüklenemez (uyarı gösterir). Gizlilik Politikası, sohbetlerin
   güvenlik/destek amacıyla yönetici tarafından incelenebileceğini belirtir.

`config.js` boşken site **Önizleme modu** ile açılır: gerçek kayıt/giriş çalışmaz,
arayüz gezilebilir ve cevaplar açıkça "Önizleme cevabı" etiketiyle üretilir.

### 2) Groq (yapay zekâ cevabı)
1. [console.groq.com](https://console.groq.com) üzerinden ücretsiz API anahtarı oluştur.
2. Anahtarı **asla** koda/frontend'e yazma; Vercel ortam değişkeni olarak tanımla:
   - `GROQ_API_KEY` (zorunlu)
   - `DAILY_LIMIT` (isteğe bağlı, kişi başı günlük hak; varsayılan `40`)
   - `SUPABASE_URL` / `SUPABASE_ANON_KEY` (isteğe bağlı; boşsa `config.js`
     içindeki herkese açık değerler kullanılır)
   - `GROQ_MODEL` (isteğe bağlı, varsayılan `qwen/qwen3.8-27b`)
   - `GROQ_REASONING_MODEL` (isteğe bağlı; Derin Düşünme açıkken kullanılır,
     boşsa `GROQ_MODEL` + `reasoning_effort` parametresi kullanılır)
   - `GROQ_SEARCH_MODEL` (isteğe bağlı; Akıllı Arama açıkken kullanılır,
     varsayılan `openai/gpt-oss-120b`. Modelin yerleşik `browser_search`
     aracını desteklemesi gerekir; arama Groq sunucusunda çalışır, ek anahtar
     gerekmez. `tool_choice: "auto"` olduğu için model yalnızca güncel bilgi
     gerektiğinde arar. Arama istekleri de Groq ücretsiz kotasından düşer;
     kota dolarsa kullanıcıya Türkçe 429 mesajı gösterilir.)

### 3) Vercel deploy
1. Bu klasörü bir GitHub reposuna koy (veya Vercel CLI ile klasörden deploy et).
2. Vercel'de **New Project** ile repoyu içe aktar; Framework Preset: **Other**,
   Build Command boş, Output Directory kök (`.`) bırakılır.
3. **Settings > Environment Variables** bölümüne yukarıdaki Groq değişkenlerini ekle.
4. Deploy et. `api/chat.js` otomatik olarak `/api/chat` adresinde çalışır.

### Yerel önizleme
```bash
cd deepchat
python3 -m http.server 8000
# http://localhost:8000
```
Yerelde `/api/chat` olmadığı için cevaplar etiketli önizleme cevabı olur.
Ekran parametreleri: `?ekran=kayit|giris|sohbet|ayarlar`, `?tema=koyu|acik`,
`?ornek=1` (örnek sohbet), `?cekmece=1` (mobil yan liste açık).

## Hazır olanlar
- Kayıt ol (e-posta + şifre + kod alanı, `verifyOtp`) / Giriş yap / şifremi unuttum
- Oturum kalıcılığı, profil menüsünden çıkış
- Hesap senkronu: sohbetler Supabase'de, cihazlar arası aynı geçmiş
- Kişi başı günlük limit (40 hak, Akıllı Arama 2) + girişsiz API kapalı
- Yönetici paneli (`/admin.html`): kullanıcı → sohbet → mesaj logları,
  istatistik kartları, mail arama; kilit SQL RPC tarafında
- SEO/paylaşım: başlık, açıklama, Open Graph/Twitter kartı, og-image,
  favicon, robots.txt, sitemap.xml
- Sohbet ekranı: yan liste (Bugün/Önceki, arama, silme), değişken selamlama,
  Derin Düşünme + Akıllı Arama düğmeleri, ataç adı, streaming cevap
- Akıllı Arama: gerçek web araması (Groq `browser_search`), kaynak bağlantıları
  cevabın sonunda tıklanabilir listelenir; beklerken "Web'de aranıyor…" göstergesi
- Markdown + kod bloğu (dil başlığı, kopyala, sözdizimi rengi, DOMPurify ile XSS koruması)
- Cevap altı: kopyala, yeniden üret, beğen/beğenme, sesli oku (tr-TR), paylaş
- Ayarlar: Açık/Koyu/Sistem tema, dil tercihi, profil, şifre değiştirme,
  tüm sohbetleri silme, JSON dışa aktarma
- Mobil çekmece yan liste, 390px uyumu
- Türkçe hata mesajları (429 kota dahil)

## Kurulum bekleyenler / eksikler
- **Supabase**: `config.js` doldurulmadan gerçek kayıt/giriş yok (Önizleme modu).
- **Groq**: `GROQ_API_KEY` tanımlanmadan gerçek cevap yok (etiketli önizleme cevabı).
- **Ataç**: v1'de sadece dosya adı gösterilir, dosya içeriği modele gönderilmez.
- **Sohbet geçmişi**: giriş yapmış kullanıcıda Supabase'de senkronlanır
  (`supabase-chats.sql` bir kez çalıştırılmalı); localStorage kullanıcı bazlı
  önbellektir, çevrimdışı/hata durumunda yerel kopya kullanılır.
- **Yasal metinler**: Kullanım Koşulları / Gizlilik Politikası kısa taslak;
  yayın öncesi gözden geçirilmeli.
- Sesli giriş (mikrofon) yok; sesli okuma var.
