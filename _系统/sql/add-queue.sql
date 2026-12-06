-- 增量脚本：给已经建好的库补一张 vocab_queue（手机读今日队列快照）
-- 新库直接跑 schema.sql 就行，不用单独跑这个。
-- 在 Supabase 控制台 → SQL Editor 整段执行一次。

create table if not exists public.vocab_queue (
  uid        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day        date not null,
  payload    jsonb not null,             -- { reading:[…], listening:[…], writing:[…], speaking:[…], built_at, device }
  updated_at timestamptz not null default now(),
  primary key (uid, day)
);

alter table public.vocab_queue enable row level security;

drop policy if exists own_queue on public.vocab_queue;
create policy own_queue on public.vocab_queue
  for all to authenticated using (auth.uid() = uid) with check (auth.uid() = uid);

grant select, insert, update on public.vocab_queue to authenticated;

-- 让 PostgREST 立刻认识新表，否则 REST 会报 404 / 42703
notify pgrst, 'reload schema';
