-- M16: addresses for "call arranged" and "your words are ready". The API still cannot read auth.users itself,
-- and nobody can call this from a browser.
create function public.member_emails(p_project uuid)
returns table (user_id uuid, email text) language sql stable security definer set search_path = '' as $$
  select m.user_id, u.email::text
    from public.project_members m join auth.users u on u.id = m.user_id
   where m.project_id = p_project and m.revoked_at is null and u.email is not null;
$$;
revoke execute on function public.member_emails(uuid) from public, anon, authenticated;
grant execute on function public.member_emails(uuid) to katha_api;
