-- DeepChat — sohbet senkronu tablosu
-- Supabase panelinde SQL Editor'a yapıştırıp bir kez çalıştır.
-- Idempotenttir: tekrar çalıştırmak tabloyu/veriyi bozmaz.

create table if not exists public.chats (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text,
  messages jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists chats_user_updated_idx
  on public.chats (user_id, updated_at desc);

alter table public.chats enable row level security;

-- Herkes yalnızca kendi sohbetlerini görebilir/değiştirebilir.
drop policy if exists "chats_select_own" on public.chats;
create policy "chats_select_own" on public.chats
  for select using (auth.uid() = user_id);

drop policy if exists "chats_insert_own" on public.chats;
create policy "chats_insert_own" on public.chats
  for insert with check (auth.uid() = user_id);

drop policy if exists "chats_update_own" on public.chats;
create policy "chats_update_own" on public.chats
  for update using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "chats_delete_own" on public.chats;
create policy "chats_delete_own" on public.chats
  for delete using (auth.uid() = user_id);
