-- vocab_cards 缺 level 列（其余列都在），补上并让 PostgREST 重新加载 schema
alter table public.vocab_cards add column if not exists level int not null default 0;
alter table public.vocab_cards add column if not exists streak int not null default 0;
alter table public.vocab_cards add column if not exists due date;
notify pgrst, 'reload schema';

select column_name, data_type
from information_schema.columns
where table_schema = 'public' and table_name = 'vocab_cards'
order by ordinal_position;
