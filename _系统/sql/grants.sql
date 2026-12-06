-- 补齐表权限：RLS 决定「能看到哪些行」，GRANT 决定「能不能碰这张表」，两者缺一不可。
-- 在 SQL Editor 里整段粘贴执行一次即可（可重复跑）。
grant usage on schema public to anon, authenticated;

grant select, insert, update, delete on public.vocab_reviews to authenticated;
grant select, insert, update, delete on public.vocab_cards   to authenticated;
grant select, insert, update         on public.vocab_pending to authenticated;

grant select on public.vocab_today to authenticated;

grant usage, select on all sequences in schema public to authenticated;
