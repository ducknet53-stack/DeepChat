// DeepChat kurulum ayarları.
// Supabase projesi oluşturduktan sonra aşağıdaki iki alanı doldur:
//   Supabase Paneli > Project Settings > API > Project URL ve anon public key.
// anon key herkese açık bir anahtardır, frontend'de durması normaldir.
// Boş bırakılırsa site açıkça etiketli "Önizleme modu" ile açılır,
// gerçek kayıt/giriş çalışmaz ve sahte başarı gösterilmez.
window.DEEPCHAT_CONFIG = {
  APP_NAME: "DeepChat",
  SUPABASE_URL: "https://easswghjflodlxnsfikh.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_UIcb3lk8XYuCLtf2O9Mjhg_gQSu0aS3"
};
