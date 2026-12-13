-- RLS helpers live in the private schema: not callable over the REST API, but
-- still usable by the policies that anon and authenticated requests evaluate.
\set ON_ERROR_STOP on

do $$
declare
  fn text;
  policy_count integer;
begin
  foreach fn in array array['is_tenant_member', 'has_tenant_role', 'is_modifier_group_publicly_assigned'] loop
    if exists (
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = fn
    ) then
      raise exception 'public.% must not exist: functions in public are exposed as REST RPC endpoints', fn;
    end if;

    if not exists (
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'private' and p.proname = fn
        and p.prosecdef
        and array_to_string(p.proconfig, ',') ~ 'search_path=(""|)$'
    ) then
      raise exception 'private.% must exist as SECURITY DEFINER with an empty search_path', fn;
    end if;

    if exists (
      select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      cross join lateral aclexplode(p.proacl) a
      where n.nspname = 'private' and p.proname = fn
        and a.grantee = 0 and a.privilege_type = 'EXECUTE'
    ) then
      raise exception 'PUBLIC must not have EXECUTE on private.%', fn;
    end if;
  end loop;

  if not has_function_privilege('anon', 'private.is_tenant_member(uuid)', 'EXECUTE')
     or not has_function_privilege('anon', 'private.has_tenant_role(uuid, public.member_role[])', 'EXECUTE')
     or not has_function_privilege('anon', 'private.is_modifier_group_publicly_assigned(uuid, uuid)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'private.is_tenant_member(uuid)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'private.has_tenant_role(uuid, public.member_role[])', 'EXECUTE')
     or not has_function_privilege('authenticated', 'private.is_modifier_group_publicly_assigned(uuid, uuid)', 'EXECUTE') then
    raise exception 'anon and authenticated must keep EXECUTE so RLS policies can call the helpers';
  end if;

  if not has_schema_privilege('anon', 'private', 'USAGE')
     or not has_schema_privilege('authenticated', 'private', 'USAGE') then
    raise exception 'anon and authenticated need USAGE on schema private for policy evaluation';
  end if;
  if has_schema_privilege('anon', 'private', 'CREATE')
     or has_schema_privilege('authenticated', 'private', 'CREATE') then
    raise exception 'API roles must not create objects in schema private';
  end if;

  select count(*) into policy_count
  from pg_policies
  where schemaname = 'public'
    and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~ 'private\.(is_tenant_member|has_tenant_role|is_modifier_group_publicly_assigned)';
  if policy_count < 19 then
    raise exception 'expected at least 19 policies to call the private helpers, found %', policy_count;
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~ 'public\.(is_tenant_member|has_tenant_role|is_modifier_group_publicly_assigned)'
  ) then
    raise exception 'no policy may still reference the old public helpers';
  end if;
end $$;

-- Anonymous storefront reads still evaluate policies that call the helpers.
set role anon;
select set_config('request.jwt.claim.sub', '', false);
do $$
declare n integer;
begin
  select count(*) into n from public.tenants where is_active;
  if n < 1 then raise exception 'anon must still see active stores'; end if;
  select count(*) into n from public.products;
  if n < 1 then raise exception 'anon must still see the menu'; end if;
  perform count(*) from public.modifier_groups;
  perform count(*) from public.modifier_options;
end $$;
reset role;

-- A signed-in user with no membership sees the public menu but no orders.
set role authenticated;
select set_config('request.jwt.claim.sub', '20000000-0000-4000-8000-0000000000ff', false);
do $$
declare n integer;
begin
  select count(*) into n from public.products;
  if n < 1 then raise exception 'authenticated non-member must still see the public menu'; end if;
  select count(*) into n from public.orders;
  if n <> 0 then raise exception 'non-member must not see orders'; end if;
  select count(*) into n from public.memberships;
  if n <> 0 then raise exception 'non-member must not see memberships'; end if;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
