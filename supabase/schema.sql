-- Run once in your project's Supabase SQL Editor. Safe to run again.
begin;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null check (char_length(username) between 3 and 24 and username ~ '^[a-zA-Z0-9_]+$'),
  created_at timestamptz not null default now()
);
create unique index if not exists profiles_username_unique on public.profiles (lower(username));

create table if not exists public.solutions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 100),
  language text not null check (language in ('cpp','python','java','javascript','c')),
  code text not null check (octet_length(code) <= 360000),
  input text not null default '',
  is_public boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.solutions add column if not exists is_public boolean not null default true;
create index if not exists solutions_user_updated on public.solutions(user_id, updated_at desc);
create index if not exists solutions_public_user_updated on public.solutions(user_id, updated_at desc) where is_public = true;

create table if not exists public.stress_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  config jsonb not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists stress_runs_user_created on public.stress_runs(user_id, created_at desc);

alter table public.profiles enable row level security;
alter table public.solutions enable row level security;
alter table public.stress_runs enable row level security;

drop policy if exists "Users manage their profile" on public.profiles;
create policy "Users manage their profile" on public.profiles for all to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
drop policy if exists "Public profiles are viewable by everyone" on public.profiles;
create policy "Public profiles are viewable by everyone" on public.profiles for select to anon, authenticated
  using (true);

drop policy if exists "Users manage their solutions" on public.solutions;
create policy "Users manage their solutions" on public.solutions for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "Public solutions are viewable by everyone" on public.solutions;
create policy "Public solutions are viewable by everyone" on public.solutions for select to anon, authenticated
  using (is_public = true);

drop policy if exists "Users manage their stress runs" on public.stress_runs;
create policy "Users manage their stress runs" on public.stress_runs for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

grant usage on schema public to anon, authenticated;
grant select on public.profiles, public.solutions to anon, authenticated;
grant insert, update, delete on public.profiles, public.solutions to authenticated;
grant select, insert, update, delete on public.stress_runs to authenticated;
revoke all on public.stress_runs from anon;

create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end;
$$;
drop trigger if exists solutions_updated_at on public.solutions;
create trigger solutions_updated_at before update on public.solutions for each row execute function public.set_updated_at();

commit;

-- Whiteboard support (also available as a standalone migration).
begin;
create table if not exists public.whiteboards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 100),
  document jsonb not null check (jsonb_typeof(document) = 'object' and octet_length(document::text) <= 512000),
  is_public boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.whiteboards add column if not exists is_public boolean not null default true;
create index if not exists whiteboards_user_updated on public.whiteboards(user_id, updated_at desc);
create index if not exists whiteboards_public_user_updated on public.whiteboards(user_id, updated_at desc) where is_public = true;
alter table public.whiteboards enable row level security;
drop policy if exists "Users manage their whiteboards" on public.whiteboards;
create policy "Users manage their whiteboards" on public.whiteboards for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "Public whiteboards are viewable by everyone" on public.whiteboards;
create policy "Public whiteboards are viewable by everyone" on public.whiteboards for select to anon, authenticated
  using (is_public = true);
grant usage on schema public to anon, authenticated;
grant select on public.whiteboards to anon, authenticated;
grant insert, update, delete on public.whiteboards to authenticated;
create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end;
$$;
drop trigger if exists whiteboards_updated_at on public.whiteboards;
create trigger whiteboards_updated_at before update on public.whiteboards for each row execute function public.set_updated_at();
commit;

-- Template Vault support.
begin;
create table if not exists public.code_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 100),
  description text not null default '' check (char_length(description) <= 2000),
  language text not null check (language in ('cpp','python','java','javascript','c')),
  category text not null default 'General' check (char_length(category) between 1 and 40),
  tags text[] not null default '{}' check (cardinality(tags) <= 8 and array_position(tags, null) is null),
  code text not null check (char_length(code) between 1 and 90000),
  search_text text not null default '' check (char_length(search_text) <= 100000),
  is_public boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.code_templates add column if not exists is_public boolean not null default true;
create index if not exists code_templates_user_updated on public.code_templates(user_id, updated_at desc);
create index if not exists code_templates_public_user_updated on public.code_templates(user_id, updated_at desc) where is_public = true;
create index if not exists code_templates_user_language on public.code_templates(user_id, language);
create index if not exists code_templates_user_category on public.code_templates(user_id, category);
create index if not exists code_templates_tags on public.code_templates using gin(tags);

create or replace function public.update_template_search()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.search_text = lower(new.title || ' ' || new.description || ' ' || new.category || ' ' || array_to_string(new.tags, ' ') || ' ' || new.code);
  new.updated_at = now();
  return new;
end;
$$;
drop trigger if exists code_templates_search on public.code_templates;
create trigger code_templates_search before insert or update on public.code_templates for each row execute function public.update_template_search();

alter table public.code_templates enable row level security;
drop policy if exists "Users manage their code templates" on public.code_templates;
create policy "Users manage their code templates" on public.code_templates for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "Public templates are viewable by everyone" on public.code_templates;
create policy "Public templates are viewable by everyone" on public.code_templates for select to anon, authenticated
  using (is_public = true);
grant usage on schema public to anon, authenticated;
grant select on public.code_templates to anon, authenticated;
grant insert, update, delete on public.code_templates to authenticated;
commit;

-- Activity Heatmap and auto-provisioned public profiles.
begin;
create table if not exists public.activity_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (event_type in ('run', 'stress_save', 'solution_save', 'template_save', 'whiteboard_save')),
  source_key text,
  created_at timestamptz not null default now()
);
create index if not exists activity_events_user_created on public.activity_events(user_id, created_at desc);
create unique index if not exists activity_events_source_key_unique on public.activity_events(source_key) where source_key is not null;

alter table public.activity_events enable row level security;
drop policy if exists "Activity counts are viewable by everyone" on public.activity_events;
create policy "Activity counts are viewable by everyone" on public.activity_events for select to anon, authenticated using (true);
drop policy if exists "Users record their own activity" on public.activity_events;
create policy "Users record their own activity" on public.activity_events for insert to authenticated
  with check ((select auth.uid()) = user_id);
grant usage on schema public to anon, authenticated;
grant select on public.activity_events to anon, authenticated;
grant insert on public.activity_events to authenticated;
revoke update, delete on public.activity_events from anon, authenticated;

create or replace function public.log_solution_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.activity_events (user_id, event_type, created_at)
    values (new.user_id, 'solution_save', new.created_at);
  elsif tg_op = 'UPDATE' then
    if (new.title, new.language, new.code, new.input) is distinct from (old.title, old.language, old.code, old.input)
       or new.is_public is not distinct from old.is_public then
      insert into public.activity_events (user_id, event_type)
      values (new.user_id, 'solution_save');
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists solutions_activity_log on public.solutions;
create trigger solutions_activity_log after insert or update on public.solutions
  for each row execute function public.log_solution_activity();

create or replace function public.log_template_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.activity_events (user_id, event_type, created_at)
    values (new.user_id, 'template_save', new.created_at);
  elsif tg_op = 'UPDATE' then
    if (new.title, new.description, new.language, new.category, new.tags, new.code)
       is distinct from (old.title, old.description, old.language, old.category, old.tags, old.code)
       or new.is_public is not distinct from old.is_public then
      insert into public.activity_events (user_id, event_type)
      values (new.user_id, 'template_save');
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists code_templates_activity_log on public.code_templates;
create trigger code_templates_activity_log after insert or update on public.code_templates
  for each row execute function public.log_template_activity();

create or replace function public.log_whiteboard_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.activity_events (user_id, event_type, created_at)
    values (new.user_id, 'whiteboard_save', new.created_at);
  elsif tg_op = 'UPDATE' then
    if (new.title, new.document) is distinct from (old.title, old.document)
       or new.is_public is not distinct from old.is_public then
      insert into public.activity_events (user_id, event_type)
      values (new.user_id, 'whiteboard_save');
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists whiteboards_activity_log on public.whiteboards;
create trigger whiteboards_activity_log after insert or update on public.whiteboards
  for each row execute function public.log_whiteboard_activity();

create or replace function public.log_stress_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.activity_events (user_id, event_type, created_at)
  values (new.user_id, 'stress_save', new.created_at);
  return new;
end;
$$;
drop trigger if exists stress_runs_activity_log on public.stress_runs;
create trigger stress_runs_activity_log after insert on public.stress_runs
  for each row execute function public.log_stress_activity();

create or replace function public.sync_profile_from_auth()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  base text;
  candidate text;
  suffix int := 0;
begin
  if exists (select 1 from public.profiles where id = new.id) then
    return new;
  end if;
  base := regexp_replace(coalesce(new.raw_user_meta_data ->> 'username', split_part(coalesce(new.email, ''), '@', 1), ''), '[^a-zA-Z0-9_]', '', 'g');
  if char_length(base) < 3 then
    base := 'user_' || substr(replace(new.id::text, '-', ''), 1, 8);
  end if;
  base := left(base, 24);
  candidate := base;
  loop
    begin
      insert into public.profiles (id, username, created_at)
      values (new.id, candidate, coalesce(new.created_at, now()))
      on conflict (id) do nothing;
      exit;
    exception when unique_violation then
      suffix := suffix + 1;
      if suffix > 20 then
        candidate := 'user_' || substr(replace(new.id::text, '-', ''), 1, 12);
      else
        candidate := left(base, 24 - char_length('_' || suffix::text)) || '_' || suffix::text;
      end if;
    end;
  end loop;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.sync_profile_from_auth();

do $$
declare
  u record;
  base text;
  candidate text;
  suffix int;
begin
  for u in
    select id, email, raw_user_meta_data, created_at
    from auth.users
    where not exists (select 1 from public.profiles p where p.id = auth.users.id)
  loop
    base := regexp_replace(coalesce(u.raw_user_meta_data ->> 'username', split_part(coalesce(u.email, ''), '@', 1), ''), '[^a-zA-Z0-9_]', '', 'g');
    if char_length(base) < 3 then
      base := 'user_' || substr(replace(u.id::text, '-', ''), 1, 8);
    end if;
    base := left(base, 24);
    candidate := base;
    suffix := 0;
    loop
      begin
        insert into public.profiles (id, username, created_at)
        values (u.id, candidate, coalesce(u.created_at, now()))
        on conflict (id) do nothing;
        exit;
      exception when unique_violation then
        suffix := suffix + 1;
        if suffix > 20 then
          candidate := 'user_' || substr(replace(u.id::text, '-', ''), 1, 12);
        else
          candidate := left(base, 24 - char_length('_' || suffix::text)) || '_' || suffix::text;
        end if;
      end;
    end loop;
  end loop;
end $$;

insert into public.activity_events (user_id, event_type, source_key, created_at)
select user_id, 'solution_save', 'backfill:solution:' || id::text, created_at from public.solutions
on conflict (source_key) where source_key is not null do nothing;

insert into public.activity_events (user_id, event_type, source_key, created_at)
select user_id, 'template_save', 'backfill:template:' || id::text, created_at from public.code_templates
on conflict (source_key) where source_key is not null do nothing;

insert into public.activity_events (user_id, event_type, source_key, created_at)
select user_id, 'whiteboard_save', 'backfill:whiteboard:' || id::text, created_at from public.whiteboards
on conflict (source_key) where source_key is not null do nothing;

insert into public.activity_events (user_id, event_type, source_key, created_at)
select user_id, 'stress_save', 'backfill:stress:' || id::text, created_at from public.stress_runs
on conflict (source_key) where source_key is not null do nothing;
commit;

-- Forum posts (AoPS-style queries + Codeforces-style blogs), upvotes, and comments.
begin;
create table if not exists public.forum_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  post_type text not null check (post_type in ('query', 'blog')),
  topic text not null default 'General' check (char_length(topic) between 1 and 40),
  title text not null check (char_length(title) between 3 and 160),
  body text not null check (char_length(body) between 1 and 40000),
  tags text[] not null default '{}' check (cardinality(tags) <= 8 and array_position(tags, null) is null),
  upvote_count int not null default 0 check (upvote_count >= 0),
  comment_count int not null default 0 check (comment_count >= 0),
  search_text text not null default '' check (char_length(search_text) <= 45000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists forum_posts_created_idx on public.forum_posts(created_at desc, id desc);
create index if not exists forum_posts_type_created_idx on public.forum_posts(post_type, created_at desc, id desc);
create index if not exists forum_posts_user_created_idx on public.forum_posts(user_id, created_at desc, id desc);
create index if not exists forum_posts_tags_idx on public.forum_posts using gin(tags);

create or replace function public.update_forum_post_search()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.search_text = left(lower(new.title || ' ' || new.topic || ' ' || array_to_string(new.tags, ' ') || ' ' || new.body), 45000);
  if tg_op = 'UPDATE' then
    new.updated_at = now();
  end if;
  return new;
end;
$$;
drop trigger if exists forum_posts_search on public.forum_posts;
create trigger forum_posts_search before insert or update on public.forum_posts
  for each row execute function public.update_forum_post_search();

create table if not exists public.forum_post_upvotes (
  post_id uuid not null references public.forum_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index if not exists forum_post_upvotes_user_idx on public.forum_post_upvotes(user_id, post_id);

create or replace function public.sync_forum_upvote_count()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.forum_posts set upvote_count = upvote_count + 1 where id = new.post_id;
  elsif tg_op = 'DELETE' then
    update public.forum_posts set upvote_count = greatest(0, upvote_count - 1) where id = old.post_id;
  end if;
  return null;
end;
$$;
drop trigger if exists forum_post_upvotes_counter on public.forum_post_upvotes;
create trigger forum_post_upvotes_counter after insert or delete on public.forum_post_upvotes
  for each row execute function public.sync_forum_upvote_count();

create table if not exists public.forum_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.forum_posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  parent_id uuid references public.forum_comments(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 10000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists forum_comments_post_created_idx on public.forum_comments(post_id, created_at asc, id asc);
create index if not exists forum_comments_parent_idx on public.forum_comments(parent_id) where parent_id is not null;

drop trigger if exists forum_comments_updated_at on public.forum_comments;
create trigger forum_comments_updated_at before update on public.forum_comments
  for each row execute function public.set_updated_at();

create or replace function public.sync_forum_comment_count()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.forum_posts set comment_count = comment_count + 1 where id = new.post_id;
  elsif tg_op = 'DELETE' then
    update public.forum_posts set comment_count = greatest(0, comment_count - 1) where id = old.post_id;
  end if;
  return null;
end;
$$;
drop trigger if exists forum_comments_counter on public.forum_comments;
create trigger forum_comments_counter after insert or delete on public.forum_comments
  for each row execute function public.sync_forum_comment_count();

alter table public.forum_posts enable row level security;
alter table public.forum_post_upvotes enable row level security;
alter table public.forum_comments enable row level security;

drop policy if exists "Forum posts are viewable by everyone" on public.forum_posts;
create policy "Forum posts are viewable by everyone" on public.forum_posts for select to anon, authenticated using (true);
drop policy if exists "Users create their own forum posts" on public.forum_posts;
create policy "Users create their own forum posts" on public.forum_posts for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "Users edit their own forum posts" on public.forum_posts;
create policy "Users edit their own forum posts" on public.forum_posts for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "Users delete their own forum posts" on public.forum_posts;
create policy "Users delete their own forum posts" on public.forum_posts for delete to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "Forum upvotes are viewable by everyone" on public.forum_post_upvotes;
create policy "Forum upvotes are viewable by everyone" on public.forum_post_upvotes for select to anon, authenticated using (true);
drop policy if exists "Users manage their own upvotes" on public.forum_post_upvotes;
create policy "Users manage their own upvotes" on public.forum_post_upvotes for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "Users remove their own upvotes" on public.forum_post_upvotes;
create policy "Users remove their own upvotes" on public.forum_post_upvotes for delete to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "Forum comments are viewable by everyone" on public.forum_comments;
create policy "Forum comments are viewable by everyone" on public.forum_comments for select to anon, authenticated using (true);
drop policy if exists "Users create their own comments" on public.forum_comments;
create policy "Users create their own comments" on public.forum_comments for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "Users edit their own comments" on public.forum_comments;
create policy "Users edit their own comments" on public.forum_comments for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "Users delete their own comments" on public.forum_comments;
create policy "Users delete their own comments" on public.forum_comments for delete to authenticated using ((select auth.uid()) = user_id);

grant usage on schema public to anon, authenticated;
grant select on public.forum_posts, public.forum_post_upvotes, public.forum_comments to anon, authenticated;
grant insert, delete on public.forum_posts to authenticated;
grant update (post_type, topic, title, body, tags) on public.forum_posts to authenticated;
grant insert, delete on public.forum_post_upvotes to authenticated;
grant insert, delete on public.forum_comments to authenticated;
grant update (body) on public.forum_comments to authenticated;
commit;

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

create or replace function public.search_public_templates(term text)
returns table (id uuid, title text, language text, tags text[], description text,
               category text, code text, username text, updated_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select t.id, t.title, t.language, t.tags, t.description, t.category, t.code,
         p.username, t.updated_at
  from public.code_templates t
  join public.profiles p on p.id = t.user_id
  where t.is_public and length(trim(term)) between 1 and 200 and (
    strpos(lower(t.title), lower(trim(term))) > 0 or exists (
      select 1 from unnest(t.tags) as tag where strpos(lower(tag), lower(trim(term))) > 0
    )
  )
$$;
grant execute on function public.search_public_templates(text) to anon, authenticated;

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
