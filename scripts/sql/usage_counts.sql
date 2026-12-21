-- Usage counts (#51, decisions.md D34). Run once in the Supabase SQL editor.
-- One row per day and event: nothing here can be tied to a person.
create table if not exists public.usage_counts (
  day   date    not null default (now() at time zone 'utc')::date,
  event text    not null check (char_length(event) <= 40),
  n     bigint  not null default 0,
  primary key (day, event)
);
alter table public.usage_counts enable row level security;
revoke all on public.usage_counts from anon, authenticated;
grant select, insert, update on public.usage_counts to service_role;

create or replace function public.count_usage(p_event text) returns void
language sql security invoker set search_path = '' as $$
  insert into public.usage_counts as u (event, n) values (p_event, 1)
  on conflict (day, event) do update set n = u.n + 1;
$$;
revoke all on function public.count_usage(text) from public, anon, authenticated;
grant execute on function public.count_usage(text) to service_role;
