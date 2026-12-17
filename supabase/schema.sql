-- 単語帳（tangocho）のテーブルと権限
-- Supabase の SQL Editor に全部貼り付けて「Run」を1回押せば準備完了です。
-- 何度実行しても壊れないように書いてあります。

-- 1. 単語のテーブル -------------------------------------------------------
create table if not exists public.words (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  word        text not null check (char_length(word) between 1 and 200),
  lang        text not null default 'ko' check (lang in ('ko', 'zh')),
  reading     text not null default '',
  meaning     text not null default '',
  note        text not null default '',
  lookups     integer not null default 1 check (lookups >= 0),  -- 調べた回数
  ok          integer not null default 0,                       -- 学習で「わかった」
  ng          integer not null default 0,                       -- 学習で「まだ」
  mastered    boolean not null default false,                   -- 覚えた
  created_at  timestamptz not null default now(),
  last_lookup timestamptz not null default now()
);

-- 同じ人が同じ単語を2回登録できないように（大文字小文字は区別しない）
create unique index if not exists words_user_word_key on public.words (user_id, lower(word));
create index if not exists words_user_id_idx on public.words (user_id);

-- 1.5 アプリ（Data API）からこのテーブルを使えるようにする ----------------
-- 2026年5月30日以降に作られた Supabase プロジェクトでは、新しいテーブルが
-- 自動ではアプリから見えなくなったため、明示的に許可が必要です。
-- ログインしていない人（anon）には何も許可しません。
grant select, insert, update, delete on table public.words to authenticated;
grant select, insert, update, delete on table public.words to service_role;

-- 2. 行レベルセキュリティ：自分の単語だけ読み書きできる -------------------
alter table public.words enable row level security;

drop policy if exists "words_select_own" on public.words;
drop policy if exists "words_insert_own" on public.words;
drop policy if exists "words_update_own" on public.words;
drop policy if exists "words_delete_own" on public.words;

create policy "words_select_own" on public.words
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "words_insert_own" on public.words
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "words_update_own" on public.words
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "words_delete_own" on public.words
  for delete to authenticated using ((select auth.uid()) = user_id);

-- 3. 回数をデータベース側で数える関数 ------------------------------------
-- PCとiPhoneでほぼ同時に押しても、1回分が消えないようにするため
create or replace function public.bump_lookup(word_id uuid, delta integer default 1)
returns integer
language sql
security invoker
set search_path = ''
as $$
  update public.words
     set lookups     = greatest(0, lookups + delta),
         last_lookup = case when delta > 0 then now() else last_lookup end
   where id = word_id
     and user_id = (select auth.uid())
  returning lookups;
$$;

create or replace function public.grade_word(word_id uuid, correct boolean)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.words
     set ok = ok + case when correct then 1 else 0 end,
         ng = ng + case when correct then 0 else 1 end
   where id = word_id
     and user_id = (select auth.uid());
$$;

revoke execute on function public.bump_lookup(uuid, integer) from public, anon;
revoke execute on function public.grade_word(uuid, boolean) from public, anon;
grant execute on function public.bump_lookup(uuid, integer) to authenticated;
grant execute on function public.grade_word(uuid, boolean) to authenticated;

-- 4. リアルタイム同期（PCで登録した単語がiPhoneにすぐ出る） --------------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'words'
  ) then
    alter publication supabase_realtime add table public.words;
  end if;
end $$;
