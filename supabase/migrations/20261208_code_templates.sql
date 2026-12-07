-- Run once in the Supabase SQL Editor for existing installations. Safe to rerun.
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
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists code_templates_user_updated on public.code_templates(user_id, updated_at desc);
create index if not exists code_templates_user_language on public.code_templates(user_id, language);
create index if not exists code_templates_user_category on public.code_templates(user_id, category);
create index if not exists code_templates_tags on public.code_templates using gin(tags);

-- Keep search in sync even if a user accesses the table directly through Supabase.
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
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.code_templates to authenticated;
revoke all on public.code_templates from anon;
commit;
