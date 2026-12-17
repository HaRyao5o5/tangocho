-- 2026-12-18 学習のラウンド化・覚え度の追加
-- すでに schema.sql を実行済みのプロジェクトは、これだけを SQL Editor で実行してください。

-- 古いバージョンで作ったテーブルにも、あとから足した列を追加する
alter table public.words add column if not exists level integer not null default 0 check (level between 0 and 5);
alter table public.words add column if not exists last_review timestamptz;

create or replace function public.bump_lookup(word_id uuid, delta integer default 1)
returns integer
language sql
security invoker
set search_path = ''
as $$
  -- 外で調べた（delta > 0）＝忘れていた合図なので、覚え度を0に戻し「覚えた」も外す
  update public.words
     set lookups     = greatest(0, lookups + delta),
         last_lookup = case when delta > 0 then now() else last_lookup end,
         level       = case when delta > 0 then 0 else level end,
         mastered    = case when delta > 0 then false else mastered end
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
  -- わかった → 覚え度+1（最大5）、まだ → 0 に戻す
  update public.words
     set ok          = ok + case when correct then 1 else 0 end,
         ng          = ng + case when correct then 0 else 1 end,
         level       = case when correct then least(level + 1, 5) else 0 end,
         last_review = now()
   where id = word_id
     and user_id = (select auth.uid());
$$;

