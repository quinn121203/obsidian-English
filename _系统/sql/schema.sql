-- ═══════════════════════════════════════════════════════════════
--  时清 · 英语词汇系统 · Supabase schema
--  在 Supabase 控制台 → SQL Editor 里整段粘贴执行一次即可。
--
--  设计铁律：md 文件是唯一真源，这里三张表全是「可重建」或「只追加」的。
--    1. vocab_reviews  只追加的复习日志（多设备同步的同步单位）
--    2. vocab_cards    词卡索引（从 2615 个 md 派生，删了能重建）
--    3. vocab_pending  手机在外网练完，先丢这儿，回家由执行器拉走合并
--  任何一张表被清空，都不会丢一条你手写的笔记。
-- ═══════════════════════════════════════════════════════════════

-- ── 1. 复习日志（append-only） ────────────────────────────────
create table if not exists public.vocab_reviews (
  id         bigint generated always as identity primary key,
  uid        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  ts         timestamptz not null,
  device     text not null default 'local',
  card_id    text,
  term       text,
  ability    text not null check (ability in ('reading','listening','writing','speaking','chat')),
  rating     text not null check (rating in ('again','hard','good','easy')),
  level      int  not null default 0,
  streak     int  not null default 0,
  due        date,
  src        text,                       -- note / drill / reuse / sense / word
  dedupe     text not null,              -- ts|cardId|ability，用来做幂等
  created_at timestamptz not null default now(),
  unique (uid, dedupe)
);

-- ── 2. 词卡索引（派生） ──────────────────────────────────────
create table if not exists public.vocab_cards (
  uid        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  term       text not null,
  zh         text,
  senses     jsonb not null default '[]'::jsonb,   -- ["承诺，答应","前途，潜力"]
  sample     text,
  links      jsonb not null default '[]'::jsonb,   -- [{w,why}]
  cluster    text,                                  -- 语义场
  level      int  not null default 0,
  streak     int  not null default 0,
  due        date,
  updated_at timestamptz not null default now(),
  primary key (uid, term)
);

-- ── 3. 手机待合并队列 ───────────────────────────────────────
create table if not exists public.vocab_pending (
  id         bigint generated always as identity primary key,
  uid        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  device     text not null default 'phone',
  payload    jsonb not null,             -- 整个 /api/review 的 body
  merged_at  timestamptz,
  created_at timestamptz not null default now()
);

-- ── 4. 今日队列快照（电脑生成，手机只读）────────────────────
-- 手机端不跑 buildQueue（义项 / 辨析 / 笔记挖空 / 轮转那套几百行算法），只读电脑推上来的这一份。
-- 电脑整天没开 ⇒ 没有当天的行 ⇒ 手机明确提示「电脑没开，暂无队列」，不瞎出题。
create table if not exists public.vocab_queue (
  uid        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day        date not null,
  payload    jsonb not null,             -- { reading:[…], listening:[…], writing:[…], speaking:[…], built_at, device }
  updated_at timestamptz not null default now(),
  primary key (uid, day)
);

-- ── 索引 ────────────────────────────────────────────────────
create index if not exists vocab_reviews_uid_ts  on public.vocab_reviews (uid, ts desc);
create index if not exists vocab_cards_uid_due   on public.vocab_cards   (uid, due);
create index if not exists vocab_pending_open    on public.vocab_pending (uid, created_at) where merged_at is null;

-- ── 行级权限：每个登录用户只能碰自己那几行 ─────────────────
alter table public.vocab_reviews enable row level security;
alter table public.vocab_cards   enable row level security;
alter table public.vocab_pending enable row level security;
alter table public.vocab_queue   enable row level security;

drop policy if exists own_reviews on public.vocab_reviews;
drop policy if exists own_cards   on public.vocab_cards;
drop policy if exists own_pending on public.vocab_pending;
drop policy if exists own_queue   on public.vocab_queue;

create policy own_reviews on public.vocab_reviews
  for all to authenticated using (auth.uid() = uid) with check (auth.uid() = uid);

create policy own_cards on public.vocab_cards
  for all to authenticated using (auth.uid() = uid) with check (auth.uid() = uid);

create policy own_pending on public.vocab_pending
  for all to authenticated using (auth.uid() = uid) with check (auth.uid() = uid);

create policy own_queue on public.vocab_queue
  for all to authenticated using (auth.uid() = uid) with check (auth.uid() = uid);


-- ── 5. 表权限（RLS 决定行，GRANT 决定表，两者缺一不可）────────
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.vocab_reviews to authenticated;
grant select, insert, update, delete on public.vocab_cards   to authenticated;
grant select, insert, update         on public.vocab_pending to authenticated;
grant select, insert, update         on public.vocab_queue   to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- ── 顺手给你一个视图：每个能力今天练了多少 ────────────────
grant select on public.vocab_today to authenticated;

create or replace view public.vocab_today with (security_invoker = true) as
  select uid, ability, count(*) as n, max(ts) as last_at
  from public.vocab_reviews
  where ts >= date_trunc('day', now())
  group by uid, ability;
