-- Store intro copy (area_label, tagline): public read, owner/manager-only update, length limits.
\set ON_ERROR_STOP on

do $$
begin
  if has_column_privilege('anon','public.tenants','area_label','SELECT') is not true
     or has_column_privilege('anon','public.tenants','tagline','SELECT') is not true then
    raise exception 'anon must be able to read storefront intro columns';
  end if;
  if has_column_privilege('authenticated','public.tenants','area_label','UPDATE') is not true
     or has_column_privilege('authenticated','public.tenants','tagline','UPDATE') is not true then
    raise exception 'authenticated role must have column-scoped intro update grants';
  end if;
  if has_column_privilege('anon','public.tenants','tagline','UPDATE') then
    raise exception 'anon must not update store intro copy';
  end if;
end $$;

set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
do $$
declare affected integer;
begin
  update public.tenants set area_label='文山區', tagline='一碗熱湯麵，暖暖你的胃。'
  where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'owner must update own store intro'; end if;

  update public.tenants set tagline='跨店非法修改'
  where id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'owner must not update another tenant intro'; end if;

  begin
    update public.tenants set tagline=repeat('長', 121) where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    raise exception 'tagline over 120 characters must be rejected';
  exception when check_violation then null;
  end;
  begin
    update public.tenants set area_label='' where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    raise exception 'empty area label must be stored as null, not empty text';
  exception when check_violation then null;
  end;
end $$;

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',false);
do $$
declare affected integer;
begin
  update public.tenants set tagline='員工非法修改' where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'staff must not update store intro'; end if;
end $$;
reset role;

set role anon;
do $$
declare intro record;
begin
  select area_label, tagline into intro from public.tenants
  where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and is_active;
  if intro.area_label is distinct from '文山區' or intro.tagline is distinct from '一碗熱湯麵，暖暖你的胃。' then
    raise exception 'anon must read the saved storefront intro of an active store';
  end if;
end $$;
reset role;

do $$ begin raise notice 'PASS: store intro fields'; end $$;
