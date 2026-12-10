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
