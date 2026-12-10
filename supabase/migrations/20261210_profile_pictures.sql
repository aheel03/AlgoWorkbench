-- One bounded, public JPEG thumbnail per account.
create table if not exists public.profile_pictures (
  user_id uuid primary key references auth.users(id) on delete cascade,
  jpeg text not null check (
    length(jpeg) between 8 and 65536 and
    jpeg ~ '^/9j/[A-Za-z0-9+/]*={0,2}$'
  )
);
alter table public.profile_pictures enable row level security;
drop policy if exists "Public picture reads" on public.profile_pictures;
create policy "Public picture reads" on public.profile_pictures for select using (true);
drop policy if exists "Owners manage pictures" on public.profile_pictures;
create policy "Owners manage pictures" on public.profile_pictures for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select on public.profile_pictures to anon, authenticated;
grant insert, update on public.profile_pictures to authenticated;
