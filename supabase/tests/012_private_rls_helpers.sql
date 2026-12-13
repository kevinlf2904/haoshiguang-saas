-- RLS helpers live in the private schema: not callable over the REST API, but
-- still usable by the policies that anon and authenticated requests evaluate.
\set ON_ERROR_STOP on
-- pg_get_expr qualifies names relative to search_path; pin it so policy text
-- always shows the schema.
set search_path = public;

do $$
declare
  fn text;
  sig text;
  policy_count integer;
begin
  foreach fn in array array['is_tenant_member', 'has_tenant_role', 'is_modifier_group_publicly_assigned'] loop
    if exists (
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = fn
    ) then
      raise exception 'public.% must not exist: functions in public are exposed as REST RPC endpoints', fn;
    end if;

    select p.oid::regprocedure::text into sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname = fn
      and p.prosecdef
      and 'search_path=""' = any(p.proconfig);
    if sig is null then
      raise exception 'private.% must exist as SECURITY DEFINER with an empty search_path', fn;
    end if;

    if has_function_privilege('public', sig, 'EXECUTE') then
      raise exception 'PUBLIC must not have EXECUTE on %', sig;
    end if;
    if not has_function_privilege('anon', sig, 'EXECUTE')
       or not has_function_privilege('authenticated', sig, 'EXECUTE') then
      raise exception 'anon and authenticated must keep EXECUTE on % so RLS policies can call it', sig;
    end if;
  end loop;

  if has_schema_privilege('anon', 'private', 'USAGE')
     or has_schema_privilege('authenticated', 'private', 'USAGE')
     or has_schema_privilege('anon', 'private', 'CREATE')
     or has_schema_privilege('authenticated', 'private', 'CREATE') then
    raise exception 'API roles must not use or create objects in schema private';
  end if;

  -- Every function in private, including future ones, must deny PUBLIC and pin
  -- search_path when it is SECURITY DEFINER.
  for sig in
    select p.oid::regprocedure::text from pg_proc p
    where p.pronamespace = 'private'::regnamespace
  loop
    if has_function_privilege('public', sig, 'EXECUTE') then
      raise exception 'PUBLIC must not have EXECUTE on % (revoke it explicitly)', sig;
    end if;
  end loop;
  if exists (
    select 1 from pg_proc p
    where p.pronamespace = 'private'::regnamespace and p.prosecdef
      and not ('search_path=""' = any(coalesce(p.proconfig, '{}')))
  ) then
    raise exception 'SECURITY DEFINER functions in private must set search_path to empty';
  end if;

  select count(*) into policy_count
  from pg_policies
  where schemaname = 'public'
    and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~ 'private\.(is_tenant_member|has_tenant_role|is_modifier_group_publicly_assigned)\(';
  if policy_count < 19 then
    raise exception 'expected at least 19 policies to call the private helpers, found %', policy_count;
  end if;
end $$;

-- Anonymous storefront reads still evaluate policies that call the helpers,
-- including a publicly assigned modifier group and its option.
begin;
do $$
declare
  v_tenant uuid;
  v_product uuid;
  v_group uuid;
begin
  select t.id into v_tenant from public.tenants t where t.slug = 'laozhang';
  select p.id into v_product
  from public.products p join public.categories c on c.id = p.category_id
  where p.tenant_id = v_tenant and p.is_available and c.is_active
  order by p.sort_order limit 1;
  if v_tenant is null or v_product is null then
    raise exception 'seed store and an available product are required';
  end if;
  insert into public.modifier_groups (tenant_id, name) values (v_tenant, '測試加購')
  returning id into v_group;
  insert into public.modifier_options (tenant_id, group_id, name, price_delta)
  values (v_tenant, v_group, '加蛋', 10);
  insert into public.product_modifier_groups (tenant_id, product_id, group_id)
  values (v_tenant, v_product, v_group);
end $$;

set local role anon;
select set_config('request.jwt.claim.sub', '', true);
do $$
declare n integer;
begin
  select count(*) into n from public.tenants where is_active;
  if n < 1 then raise exception 'anon must still see active stores'; end if;
  select count(*) into n from public.products;
  if n < 1 then raise exception 'anon must still see the menu'; end if;
  select count(*) into n from public.modifier_groups where name = '測試加購';
  if n <> 1 then raise exception 'anon must see a publicly assigned modifier group'; end if;
  select count(*) into n from public.modifier_options where name = '加蛋';
  if n <> 1 then raise exception 'anon must see options of a publicly assigned group'; end if;
end $$;
rollback;

-- A signed-in user with no membership sees the public menu but no orders.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '20000000-0000-4000-8000-0000000000ff', true);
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
rollback;
