-- DeepChat — kişi başı günlük mesaj limiti (kota koruma)
-- Supabase panelinde SQL Editor'a yapıştırıp bir kez çalıştır.
-- Idempotenttir: tekrar çalıştırmak tabloyu/veriyi bozmaz.
--
-- api/chat.js her mesajda increment_usage RPC'sini çağırır:
--   normal mesaj cost=1, Akıllı Arama açıkken cost=2, günlük limit 40
--   (Vercel'de DAILY_LIMIT ortam değişkeniyle değişebilir).
-- Limit dolarsa sayaç artmaz, allowed=false döner ve API 429 verir.
-- Bu SQL çalıştırılmamışsa API hatayı loglayıp devam eder (fail-open),
-- yani site kilitlenmez ama limit de uygulanmaz.

create table if not exists public.usage_daily (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null default current_date,
  count int not null default 0 check (count >= 0),
  primary key (user_id, day)
);

alter table public.usage_daily enable row level security;

-- Kullanıcı yalnızca kendi kullanım satırını okuyabilir.
-- Yazma yalnızca aşağıdaki security definer fonksiyon üzerinden olur;
-- insert/update/delete politikası bilerek yok.
drop policy if exists "usage_select_own" on public.usage_daily;
create policy "usage_select_own" on public.usage_daily
  for select using (auth.uid() = user_id);

revoke all on table public.usage_daily from anon, authenticated;
grant select on table public.usage_daily to authenticated;

-- Atomik artırma: satır kilidi (for update) sayesinde eşzamanlı istekler
-- birbirinin üstüne yazamaz. Gün Europe/Istanbul saatine göre hesaplanır.
create or replace function public.increment_usage(p_cost int, p_limit int)
returns table (allowed boolean, used int)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_day date := (now() at time zone 'Europe/Istanbul')::date;
  v_cost int := greatest(coalesce(p_cost, 1), 1);
  v_limit int := greatest(coalesce(p_limit, 40), 1);
  v_count int;
begin
  if v_user is null then
    return query select false, 0;
    return;
  end if;

  insert into public.usage_daily (user_id, day, count)
  values (v_user, v_day, 0)
  on conflict (user_id, day) do nothing;

  select u.count into v_count
  from public.usage_daily u
  where u.user_id = v_user and u.day = v_day
  for update;

  if v_count + v_cost > v_limit then
    return query select false, v_count;
    return;
  end if;

  update public.usage_daily
  set count = v_count + v_cost
  where user_id = v_user and day = v_day;

  return query select true, v_count + v_cost;
end;
$$;

revoke all on function public.increment_usage(int, int) from public, anon;
grant execute on function public.increment_usage(int, int) to authenticated;
