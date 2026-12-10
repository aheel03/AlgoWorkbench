-- Forum posts (AoPS-style queries + Codeforces-style blogs), upvotes, and comments.
-- Run once in the Supabase SQL Editor. Safe to run again.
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
create policy "Forum posts are viewable by everyone" on public.forum_posts
  for select to anon, authenticated using (true);
drop policy if exists "Users create their own forum posts" on public.forum_posts;
create policy "Users create their own forum posts" on public.forum_posts
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "Users edit their own forum posts" on public.forum_posts;
create policy "Users edit their own forum posts" on public.forum_posts
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "Users delete their own forum posts" on public.forum_posts;
create policy "Users delete their own forum posts" on public.forum_posts
  for delete to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "Forum upvotes are viewable by everyone" on public.forum_post_upvotes;
create policy "Forum upvotes are viewable by everyone" on public.forum_post_upvotes
  for select to anon, authenticated using (true);
drop policy if exists "Users manage their own upvotes" on public.forum_post_upvotes;
create policy "Users manage their own upvotes" on public.forum_post_upvotes
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "Users remove their own upvotes" on public.forum_post_upvotes;
create policy "Users remove their own upvotes" on public.forum_post_upvotes
  for delete to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "Forum comments are viewable by everyone" on public.forum_comments;
create policy "Forum comments are viewable by everyone" on public.forum_comments
  for select to anon, authenticated using (true);
drop policy if exists "Users create their own comments" on public.forum_comments;
create policy "Users create their own comments" on public.forum_comments
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "Users edit their own comments" on public.forum_comments;
create policy "Users edit their own comments" on public.forum_comments
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "Users delete their own comments" on public.forum_comments;
create policy "Users delete their own comments" on public.forum_comments
  for delete to authenticated using ((select auth.uid()) = user_id);

grant usage on schema public to anon, authenticated;
grant select on public.forum_posts, public.forum_post_upvotes, public.forum_comments to anon, authenticated;
grant insert, delete on public.forum_posts to authenticated;
grant update (post_type, topic, title, body, tags) on public.forum_posts to authenticated;
grant insert, delete on public.forum_post_upvotes to authenticated;
grant insert, delete on public.forum_comments to authenticated;
grant update (body) on public.forum_comments to authenticated;

commit;
