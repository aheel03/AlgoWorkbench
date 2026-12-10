create table if not exists public.session_logs (
  user_id uuid not null references public.profiles(id) on delete cascade,
  id uuid not null,
  started_at timestamptz not null,
  ended_at timestamptz not null check (ended_at >= started_at),
  events jsonb not null check (
    jsonb_typeof(events) = 'array' and jsonb_array_length(events) <= 5000
    and octet_length(events::text) <= 500000
  ),
  event_count integer generated always as (jsonb_array_length(events)) stored,
  primary key (user_id, id)
);
create index if not exists session_logs_profile_date on public.session_logs (user_id, started_at desc, id desc);
alter table public.session_logs enable row level security;
drop policy if exists "Anyone can read published session logs" on public.session_logs;
create policy "Anyone can read published session logs" on public.session_logs
  for select to anon, authenticated using (true);
drop policy if exists "Owners can publish session logs" on public.session_logs;
create policy "Owners can publish session logs" on public.session_logs
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "Owners can delete session logs" on public.session_logs;
create policy "Owners can delete session logs" on public.session_logs
  for delete to authenticated using (user_id = auth.uid());
revoke all on public.session_logs from anon, authenticated;
grant select on public.session_logs to anon, authenticated;
grant insert, delete on public.session_logs to authenticated;
