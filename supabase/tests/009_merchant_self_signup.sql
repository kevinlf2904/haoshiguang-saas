-- Merchant self-signup and platform review.
-- Run only against the disposable local PostgreSQL service from test-merchant-db.sh.
\set ON_ERROR_STOP on

insert into auth.users(id, email, email_confirmed_at) values
 ('30000000-0000-4000-8000-000000000001', 'owner-one@example.test', now()),
 ('30000000-0000-4000-8000-000000000002', 'unverified@example.test', null),
 ('30000000-0000-4000-8000-000000000003', 'platform-admin@example.test', now()),
 ('30000000-0000-4000-8000-000000000004', 'owner-two@example.test', now())
on conflict (id) do nothing;

-- Privilege shape.
do $$
begin
  if has_function_privilege('anon', 'public.create_tenant_application(text,text,text,text)', 'EXECUTE') then
    raise exception 'anon must not create store applications';
  end if;
  if has_function_privilege('anon', 'public.review_tenant_application(uuid,text,text)', 'EXECUTE') then
    raise exception 'anon must not review store applications';
  end if;
  if has_function_privilege('anon', 'public.is_platform_admin()', 'EXECUTE') then
    raise exception 'anon must not call is_platform_admin';
  end if;
  if has_table_privilege('authenticated', 'public.platform_admins', 'SELECT')
     or has_table_privilege('authenticated', 'public.platform_admins', 'INSERT') then
    raise exception 'authenticated must not read or write platform_admins directly';
  end if;
  if has_column_privilege('authenticated', 'public.tenants', 'status', 'UPDATE') then
    raise exception 'authenticated must not update tenant status';
  end if;
  if has_table_privilege('authenticated', 'public.store_settings', 'DELETE') then
    raise exception 'authenticated must not delete store settings';
  end if;
  if has_table_privilege('authenticated', 'public.tenant_invite_email_sends', 'SELECT')
     or has_table_privilege('authenticated', 'public.tenant_invite_email_sends', 'INSERT') then
    raise exception 'authenticated must not read or write invite email reservations';
  end if;
  if has_function_privilege('authenticated', 'public.reserve_tenant_invite_email(uuid,text,uuid)', 'EXECUTE') then
    raise exception 'authenticated must not reserve invite emails directly';
  end if;
  if has_column_privilege('anon', 'public.tenants', 'created_by', 'SELECT')
     or has_column_privilege('anon', 'public.tenants', 'review_note', 'SELECT')
     or has_column_privilege('anon', 'public.tenants', 'status', 'SELECT') then
    raise exception 'anon must not read review columns';
  end if;
  if has_column_privilege('authenticated', 'public.tenants', 'created_by', 'SELECT')
     or has_column_privilege('authenticated', 'public.tenants', 'reviewed_by', 'SELECT')
     or has_column_privilege('authenticated', 'public.tenants', 'review_note', 'SELECT') then
    raise exception 'authenticated must not read review bookkeeping columns directly';
  end if;
  if not has_column_privilege('anon', 'public.tenants', 'slug', 'SELECT')
     or not has_column_privilege('authenticated', 'public.tenants', 'status', 'SELECT') then
    raise exception 'storefront and status columns must stay readable';
  end if;
end $$;

-- Existing tenants stay active and public.
do $$
begin
  if exists (select 1 from public.tenants where status <> 'active') then
    raise exception 'existing tenants must remain active after migration';
  end if;
end $$;

-- Unverified email cannot apply.
set role authenticated;
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000002', false);
do $$
begin
  perform public.create_tenant_application('未驗證小館', 'unverified-shop', '0223456789', '台北市測試路 9 號');
  raise exception 'unverified user must not create a store';
exception when others then
  if sqlerrm <> 'email_not_confirmed' then raise; end if;
end $$;

-- Verified owner: slug checks and validation.
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000001', false);
do $$
begin
  if public.check_tenant_slug('admin') <> 'reserved' then raise exception 'admin slug must be reserved'; end if;
  if public.check_tenant_slug('test-store-a') <> 'taken' then raise exception 'existing slug must be taken'; end if;
  if public.check_tenant_slug('A') <> 'invalid' then raise exception 'one-character slug must be invalid'; end if;
  if public.check_tenant_slug('bad--slug') <> 'invalid' then raise exception 'double hyphen slug must be invalid'; end if;
  if public.check_tenant_slug(' New-Shop ') <> 'available' then raise exception 'normalized new slug must be available'; end if;

  begin
    perform public.create_tenant_application('新店', 'admin', '0223456789', '台北市測試路 1 號');
    raise exception 'reserved slug must be rejected';
  exception when others then
    if sqlerrm <> 'store_slug_unavailable' then raise; end if;
  end;

  begin
    perform public.create_tenant_application('新店', 'new-shop', 'call me', '台北市測試路 1 號');
    raise exception 'invalid phone must be rejected';
  exception when others then
    if sqlerrm <> 'invalid_store_phone' then raise; end if;
  end;

  begin
    perform public.create_tenant_application('新店', 'new-shop', '------', '台北市測試路 1 號');
    raise exception 'phone without digits must be rejected';
  exception when others then
    if sqlerrm <> 'invalid_store_phone' then raise; end if;
  end;

  begin
    perform public.create_tenant_application('   ', 'new-shop', '0223456789', '台北市測試路 1 號');
    raise exception 'blank store name must be rejected';
  exception when others then
    if sqlerrm <> 'invalid_store_name' then raise; end if;
  end;
end $$;

do $$
declare
  v_tenant uuid;
begin
  v_tenant := public.create_tenant_application(' 新開小吃 ', 'New-Shop', '02-2345-6789', '台北市測試路 1 號');
  if v_tenant is null then raise exception 'application must return the tenant id'; end if;

  begin
    perform public.create_tenant_application('第二家店', 'second-shop', '0223456789', '台北市測試路 2 號');
    raise exception 'one account must not open a second store';
  exception when others then
    if sqlerrm <> 'tenant_limit_reached' then raise; end if;
  end;

  -- Owner can read the pending store and build the menu.
  if not exists (
    select 1 from public.tenants
    where id = v_tenant and slug = 'new-shop' and name = '新開小吃'
      and status = 'pending_review' and is_active = false
  ) then
    raise exception 'owner must see the pending, inactive store';
  end if;
  insert into public.categories(tenant_id, name) values (v_tenant, '麵類');
  insert into public.products(tenant_id, category_id, name, price)
  select v_tenant, c.id, '陽春麵', 50 from public.categories c where c.tenant_id = v_tenant;

  begin
    perform public.review_tenant_application(v_tenant, 'approve', null);
    raise exception 'owner must not approve their own store';
  exception when others then
    if sqlerrm <> 'platform_admin_required' then raise; end if;
  end;

  begin
    perform * from public.list_tenant_applications();
    raise exception 'owner must not list applications';
  exception when others then
    if sqlerrm <> 'platform_admin_required' then raise; end if;
  end;
end $$;

-- Owner cannot publish their own store.
do $$
begin
  update public.tenants set is_active = true where slug = 'new-shop';
  raise exception 'owner must not change is_active';
exception when insufficient_privilege then
  null;
end $$;
reset role;

do $$
begin
  if not exists (
    select 1 from public.memberships m join public.tenants t on t.id = m.tenant_id
    where t.slug = 'new-shop' and m.user_id = '30000000-0000-4000-8000-000000000001' and m.role = 'owner'
  ) then
    raise exception 'applicant must become the store owner';
  end if;
  if not exists (
    select 1 from public.store_settings s join public.tenants t on t.id = s.tenant_id
    where t.slug = 'new-shop' and s.is_accepting_orders = false
  ) then
    raise exception 'pending store must not accept orders';
  end if;
  if (select count(*) from public.products p join public.tenants t on t.id = p.tenant_id where t.slug = 'new-shop') <> 1 then
    raise exception 'owner menu edits must be stored';
  end if;
end $$;

-- Constraint: a pending store cannot be made active, even by a superuser.
do $$
begin
  update public.tenants set is_active = true where slug = 'new-shop';
  raise exception 'pending store must not become active without approval';
exception when check_violation then
  null;
end $$;

-- Owner cannot open ordering before approval.
set role authenticated;
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000001', false);
do $$
begin
  update public.store_settings set is_accepting_orders = true
  where tenant_id = (select id from public.tenants where slug = 'new-shop');
  raise exception 'pending store must not open ordering';
exception when others then
  if sqlerrm <> 'tenant_not_active' then raise; end if;
end $$;
reset role;

-- Supabase grants DELETE on public tables by default. Even if a settings row
-- is deleted, re-inserting it (or upserting, as the settings API does)
-- cannot open ordering before approval, and the owner gets a clear error.
set role authenticated;
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000001', false);
do $$
begin
  insert into public.store_settings(tenant_id, is_accepting_orders)
  values ((select id from public.tenants where slug = 'new-shop'), true)
  on conflict (tenant_id) do update set is_accepting_orders = excluded.is_accepting_orders;
  raise exception 'pending store must not open ordering through upsert';
exception when others then
  if sqlerrm <> 'tenant_not_active' then raise; end if;
end $$;
reset role;
delete from public.store_settings
where tenant_id = (select id from public.tenants where slug = 'new-shop');
set role authenticated;
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000001', false);
do $$
begin
  insert into public.store_settings(tenant_id, is_accepting_orders)
  values ((select id from public.tenants where slug = 'new-shop'), true);
  raise exception 'pending store must not open ordering by re-inserting settings';
exception when others then
  if sqlerrm <> 'tenant_not_active' then raise; end if;
end $$;
insert into public.store_settings(tenant_id, is_accepting_orders)
values ((select id from public.tenants where slug = 'new-shop'), false);
reset role;

-- Only the service role may reserve invitation emails.
do $$
begin
  perform public.reserve_tenant_invite_email(
    (select id from public.tenants where slug = 'new-shop'), 'someone@example.test', null);
  raise exception 'reservations must require the service role';
exception when others then
  if sqlerrm <> 'service_role_required' then raise; end if;
end $$;

-- A pending store cannot reserve invitation emails.
select set_config('request.jwt.claim.role', 'service_role', false);
do $$
begin
  perform public.reserve_tenant_invite_email(
    (select id from public.tenants where slug = 'new-shop'), 'someone@example.test',
    '30000000-0000-4000-8000-000000000001');
  raise exception 'pending store must not reserve invitation emails';
exception when others then
  if sqlerrm <> 'tenant_not_active' then raise; end if;
end $$;

-- A pending store cannot send staff invitations.
do $$
begin
  insert into public.tenant_membership_invites(tenant_id, normalized_email, user_id, role, invited_by)
  select t.id, 'owner-two@example.test', '30000000-0000-4000-8000-000000000004', 'staff', '30000000-0000-4000-8000-000000000001'
  from public.tenants t where t.slug = 'new-shop';
  raise exception 'pending store must not invite members';
exception when others then
  if sqlerrm <> 'tenant_not_active' then raise; end if;
end $$;

-- Public cannot see the pending store or its menu.
set role anon;
select set_config('request.jwt.claim.sub', '', false);
do $$
begin
  if exists (select 1 from public.tenants where slug = 'new-shop') then
    raise exception 'anon must not see a pending store';
  end if;
  if exists (select 1 from public.products where name = '陽春麵') then
    raise exception 'anon must not see a pending store menu';
  end if;
end $$;
reset role;

select set_config('test.pending_tenant', id::text, false) from public.tenants where slug = 'new-shop';
set role anon;
do $$
begin
  if exists (select 1 from public.categories where tenant_id = current_setting('test.pending_tenant')::uuid)
     or exists (select 1 from public.store_settings where tenant_id = current_setting('test.pending_tenant')::uuid) then
    raise exception 'anon must not see pending store categories or settings';
  end if;
end $$;
reset role;

-- Another merchant cannot see the pending store.
set role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', false);
do $$
begin
  if exists (select 1 from public.tenants where slug = 'new-shop')
     or exists (select 1 from public.products where name = '陽春麵') then
    raise exception 'other merchants must not see a pending store';
  end if;
end $$;
reset role;

do $$
begin
  perform public.create_public_order('new-shop','測試顧客','0912345678','takeaway',null,'',
    '[{"product_name":"陽春麵","category_name":"麵類","quantity":1}]'::jsonb,
    '55555555-5555-4555-8555-000000000001'::uuid, repeat('a',64), repeat('b',64), repeat('c',64));
  raise exception 'TEST_EXPECTED_PENDING_REJECTION_NOT_RAISED';
exception when others then
  if sqlerrm = 'TEST_EXPECTED_PENDING_REJECTION_NOT_RAISED' then raise; end if;
  if position('store_unavailable' in sqlerrm) = 0 then raise; end if;
end $$;

-- Platform admin reviews.
insert into public.platform_admins(user_id) values ('30000000-0000-4000-8000-000000000003');

set role authenticated;
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000003', false);
do $$
declare
  v_tenant uuid;
  v_email text;
  v_products bigint;
begin
  select a.tenant_id, a.owner_email, a.product_count into v_tenant, v_email, v_products
  from public.list_tenant_applications() a where a.slug = 'new-shop';
  if v_tenant is null or v_email <> 'owner-one@example.test' or v_products <> 1 then
    raise exception 'admin must list the pending application with owner email and menu size';
  end if;

  begin
    perform public.review_tenant_application(v_tenant, 'reject', '  ');
    raise exception 'reject without a note must fail';
  exception when others then
    if sqlerrm <> 'review_note_required' then raise; end if;
  end;

  if public.review_tenant_application(v_tenant, 'approve', null) <> 'active' then
    raise exception 'approval must return active';
  end if;

  begin
    perform public.review_tenant_application(v_tenant, 'approve', null);
    raise exception 'second review must fail';
  exception when others then
    if sqlerrm <> 'tenant_not_pending_review' then raise; end if;
  end;
end $$;
reset role;

set role anon;
do $$
begin
  if not exists (select 1 from public.tenants where slug = 'new-shop' and is_active) then
    raise exception 'approved store must be public';
  end if;
  if not exists (select 1 from public.products where name = '陽春麵') then
    raise exception 'approved store menu must be public';
  end if;
end $$;
reset role;

-- Rejected applicants may apply again with another slug.
set role authenticated;
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000004', false);
select public.create_tenant_application('第二間測試店', 'another-shop', '0911222333', '新北市測試路 3 號');
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000003', false);
do $$
declare v_tenant uuid;
begin
  select a.tenant_id into v_tenant from public.list_tenant_applications() a where a.slug = 'another-shop';
  if public.review_tenant_application(v_tenant, 'reject', '資料無法核對') <> 'rejected' then
    raise exception 'reject must return rejected';
  end if;
end $$;
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000004', false);
do $$
begin
  if public.check_tenant_slug('another-shop') <> 'taken' then
    raise exception 'rejected store slug stays taken';
  end if;
  if not exists (
    select 1 from public.list_my_tenant_applications() a
    where a.slug = 'another-shop' and a.status = 'rejected' and a.review_note = '資料無法核對' and a.role = 'owner'
  ) then
    raise exception 'applicant must see their own rejection note';
  end if;
  begin
    insert into public.categories(tenant_id, name)
    select a.tenant_id, '退回後新增' from public.list_my_tenant_applications() a where a.slug = 'another-shop';
    raise exception 'rejected store must not accept menu changes';
  exception when insufficient_privilege then
    null;
  end;
  perform public.create_tenant_application('第二間測試店', 'another-shop-2', '0911222333', '新北市測試路 3 號');
  if (select count(*) from public.list_my_tenant_applications()) <> 2 then
    raise exception 'applicant must see only their own two applications';
  end if;
end $$;
reset role;

do $$
begin
  if not exists (
    select 1 from public.tenants
    where slug = 'another-shop' and status = 'rejected' and is_active = false and review_note = '資料無法核對'
  ) then
    raise exception 'rejected store must stay hidden with its note';
  end if;
  if not exists (select 1 from public.tenants where slug = 'another-shop-2' and status = 'pending_review') then
    raise exception 'rejected applicant must be able to apply again';
  end if;
end $$;

-- Approved stores may record invites. The daily cap applies to emails
-- (reserve_tenant_invite_email), so recording an invite whose email was
-- already sent is never blocked by a count.
insert into auth.users(id, email, email_confirmed_at)
select ('40000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'invitee' || n || '@example.test', now()
from generate_series(1, 11) n;

insert into public.tenant_membership_invites(tenant_id, normalized_email, user_id, role, invited_by)
select (select id from public.tenants where slug = 'new-shop'), 'invitee' || n || '@example.test',
       ('40000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
       'staff', '30000000-0000-4000-8000-000000000001'
from generate_series(1, 11) n;

-- Approved stores may send at most 10 invitation emails per 24 hours,
-- reserved before Auth sends each email.
select set_config('request.jwt.claim.role', 'service_role', false);
do $$
declare v_tenant uuid;
begin
  select id into v_tenant from public.tenants where slug = 'new-shop';
  for n in 1..10 loop
    perform public.reserve_tenant_invite_email(v_tenant, 'mail' || n || '@example.test',
      '30000000-0000-4000-8000-000000000001');
  end loop;
  begin
    perform public.reserve_tenant_invite_email(v_tenant, 'mail11@example.test',
      '30000000-0000-4000-8000-000000000001');
    raise exception 'eleventh invitation email in 24 hours must be rejected';
  exception when others then
    if sqlerrm <> 'tenant_invite_rate_limited' then raise; end if;
  end;
end $$;

select set_config('request.jwt.claim.role', '', false);

select 'PASS: merchant self-signup tests completed.' as result;
