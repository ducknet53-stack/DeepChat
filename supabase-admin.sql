-- DeepChat — admin paneli RPC'leri (kullanıcı/sohbet logları)
-- Supabase panelinde SQL Editor'a yapıştırıp bir kez çalıştır.
-- Idempotenttir: tekrar çalıştırmak veri bozmaz.
--
-- Güvenlik modeli:
--   * Mevcut RLS politikalarına dokunulmaz; normal kullanıcı yalnızca
--     kendi sohbetlerini görmeye devam eder.
--   * Admin okuması yalnızca aşağıdaki security definer RPC'ler üzerinden
--     olur. Her RPC, çağıranın JWT e-postası admin değilse hata fırlatır.
--   * admin.html'deki e-posta kontrolü sadece arayüz içindir; asıl kilit
--     buradaki kontroldür. İstemci tarafı atlansa bile veri dönmez.
--   * execute yalnızca authenticated rolüne verilir (anon çağıramaz).

-- Kullanıcı listesi: mail, kayıt tarihi, son giriş, sohbet sayısı,
-- son sohbet aktivitesi ve bugünkü (Europe/Istanbul) kullanım hakkı.
create or replace function public.admin_users()
returns table (
  id uuid,
  email text,
  created_at timestamptz,
  last_sign_in_at timestamptz,
  chat_count bigint,
  last_activity timestamptz,
  today_usage int
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(lower(auth.jwt() ->> 'email'), '') <> 'yapayzekaatolyesi4@gmail.com' then
    raise exception 'Bu panel sadece yöneticiye açık' using errcode = '42501';
  end if;

  return query
  select
    u.id,
    u.email::text,
    u.created_at,
    u.last_sign_in_at,
    count(c.id) as chat_count,
    max(c.updated_at) as last_activity,
    coalesce(ud.count, 0) as today_usage
  from auth.users u
  left join public.chats c on c.user_id = u.id
  left join public.usage_daily ud
    on ud.user_id = u.id
   and ud.day = (now() at time zone 'Europe/Istanbul')::date
  group by u.id, u.email, u.created_at, u.last_sign_in_at, ud.count
  order by coalesce(max(c.updated_at), u.created_at) desc;
end;
$$;

revoke all on function public.admin_users() from public, anon;
grant execute on function public.admin_users() to authenticated;

-- Bir kullanıcının sohbetleri (mesajlarıyla birlikte), son güncellenen üstte.
create or replace function public.admin_chats(p_user_id uuid)
returns table (
  id uuid,
  title text,
  messages jsonb,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(lower(auth.jwt() ->> 'email'), '') <> 'yapayzekaatolyesi4@gmail.com' then
    raise exception 'Bu panel sadece yöneticiye açık' using errcode = '42501';
  end if;

  return query
  select c.id, c.title, c.messages, c.created_at, c.updated_at
  from public.chats c
  where c.user_id = p_user_id
  order by c.updated_at desc;
end;
$$;

revoke all on function public.admin_chats(uuid) from public, anon;
grant execute on function public.admin_chats(uuid) to authenticated;

-- Üst istatistik kartları: toplam kullanıcı, toplam sohbet,
-- bugün (Europe/Istanbul) kullanılan toplam mesaj hakkı.
create or replace function public.admin_stats()
returns table (
  total_users bigint,
  total_chats bigint,
  today_usage bigint
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(lower(auth.jwt() ->> 'email'), '') <> 'yapayzekaatolyesi4@gmail.com' then
    raise exception 'Bu panel sadece yöneticiye açık' using errcode = '42501';
  end if;

  return query
  select
    (select count(*) from auth.users),
    (select count(*) from public.chats),
    coalesce((
      select sum(ud.count)::bigint
      from public.usage_daily ud
      where ud.day = (now() at time zone 'Europe/Istanbul')::date
    ), 0);
end;
$$;

revoke all on function public.admin_stats() from public, anon;
grant execute on function public.admin_stats() to authenticated;
