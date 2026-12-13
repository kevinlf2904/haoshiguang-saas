-- Merchant self-signup with platform review.
-- A verified Auth user may submit one store application. The store stays hidden
-- (is_active = false) and does not accept orders until a platform admin approves it.
-- Owners can already build the menu while pending because catalog policies only
-- check tenant membership roles.

create type public.tenant_status as enum ('pending_review', 'active', 'rejected', 'suspended');

alter table public.tenants
  add column status public.tenant_status not null default 'active',
  add column created_by uuid references auth.users(id) on delete set null,
  add column submitted_at timestamptz,
  add column reviewed_at timestamptz,
  add column reviewed_by uuid references auth.users(id) on delete set null,
  add column review_note text check (review_note is null or length(review_note) <= 500);

-- Existing tenants keep status 'active'. A store can only be public once approved.
alter table public.tenants
  add constraint tenants_active_requires_approval check (not is_active or status = 'active');

create index tenants_created_by_idx on public.tenants(created_by);

-- Slugs that must never become a store address.
create table public.reserved_tenant_slugs (
  slug text primary key check (slug = lower(btrim(slug)))
);

insert into public.reserved_tenant_slugs(slug) values
  ('admin'), ('administrator'), ('api'), ('app'), ('auth'), ('blog'), ('dashboard'),
  ('docs'), ('help'), ('login'), ('logout'), ('mail'), ('merchant'), ('merchants'),
  ('order'), ('orders'), ('owner'), ('platform'), ('root'), ('signup'), ('staff'),
  ('static'), ('status'), ('store'), ('stores'), ('support'), ('system'), ('test'),
  ('www'), ('haoshiguang'), ('haoshiguang-admin'), ('official'), ('security')
on conflict (slug) do nothing;

alter table public.reserved_tenant_slugs enable row level security;
revoke all on public.reserved_tenant_slugs from public, anon, authenticated;

-- Platform administrators review store applications. Rows are managed only by
-- database operators (SQL), never through the application.
create table public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.platform_admins enable row level security;
revoke all on public.platform_admins from public, anon, authenticated;

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.platform_admins a where a.user_id = (select auth.uid())
  )
$$;

revoke all on function public.is_platform_admin() from public, anon;
grant execute on function public.is_platform_admin() to authenticated;

create or replace function public.normalize_tenant_slug(p_slug text)
returns text
language sql
immutable
set search_path = ''
as $$ select lower(btrim(coalesce(p_slug, ''))) $$;

revoke all on function public.normalize_tenant_slug(text) from public, anon;
grant execute on function public.normalize_tenant_slug(text) to authenticated;

-- Returns 'available', 'invalid', 'reserved' or 'taken'.
create or replace function public.check_tenant_slug(p_slug text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_slug text := public.normalize_tenant_slug(p_slug);
begin
  if (select auth.uid()) is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  if v_slug !~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$' or v_slug like '%--%' then
    return 'invalid';
  end if;
  if exists (select 1 from public.reserved_tenant_slugs r where r.slug = v_slug) then
    return 'reserved';
  end if;
  if exists (select 1 from public.tenants t where t.slug = v_slug) then
    return 'taken';
  end if;
  return 'available';
end;
$$;

revoke all on function public.check_tenant_slug(text) from public, anon;
grant execute on function public.check_tenant_slug(text) to authenticated;

-- A verified user submits one store application. Creates the tenant (hidden),
-- the owner membership and store settings with order acceptance switched off.
create or replace function public.create_tenant_application(
  p_name text,
  p_slug text,
  p_phone text,
  p_address text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_confirmed_at timestamptz;
  v_name text := btrim(coalesce(p_name, ''));
  v_slug text := public.normalize_tenant_slug(p_slug);
  v_phone text := btrim(coalesce(p_phone, ''));
  v_address text := btrim(coalesce(p_address, ''));
  v_slug_state text;
  v_tenant_id uuid;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;

  select u.email_confirmed_at into v_confirmed_at
  from auth.users u where u.id = v_uid;
  if v_confirmed_at is null then
    raise exception 'email_not_confirmed' using errcode = '42501';
  end if;

  if length(v_name) not between 1 and 60 then
    raise exception 'invalid_store_name' using errcode = '22023';
  end if;
  if v_phone !~ '^[0-9+()# -]{6,20}$' or length(regexp_replace(v_phone, '[^0-9]', '', 'g')) < 6 then
    raise exception 'invalid_store_phone' using errcode = '22023';
  end if;
  if length(v_address) not between 4 and 200 then
    raise exception 'invalid_store_address' using errcode = '22023';
  end if;

  -- Serialize applications per user so double submits cannot create two stores.
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text || ':tenant-application', 0));

  if exists (
    select 1
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
    where m.user_id = v_uid and m.role = 'owner' and t.status <> 'rejected'
  ) then
    raise exception 'tenant_limit_reached' using errcode = '55000';
  end if;

  if (
    select count(*) from public.tenants t
    where t.created_by = v_uid and t.submitted_at > now() - interval '24 hours'
  ) >= 3 then
    raise exception 'tenant_application_rate_limited' using errcode = 'P0001';
  end if;

  v_slug_state := public.check_tenant_slug(v_slug);
  if v_slug_state = 'invalid' then
    raise exception 'invalid_store_slug' using errcode = '22023';
  elsif v_slug_state in ('reserved', 'taken') then
    raise exception 'store_slug_unavailable' using errcode = '23505';
  end if;

  begin
    insert into public.tenants(name, slug, phone, address, is_active, status, created_by, submitted_at)
    values (v_name, v_slug, v_phone, v_address, false, 'pending_review', v_uid, now())
    returning id into v_tenant_id;
  exception when unique_violation then
    raise exception 'store_slug_unavailable' using errcode = '23505';
  end;

  insert into public.memberships(tenant_id, user_id, role)
  values (v_tenant_id, v_uid, 'owner');

  -- tenants_create_store_settings has already inserted the default row.
  insert into public.store_settings(tenant_id, is_accepting_orders)
  values (v_tenant_id, false)
  on conflict (tenant_id) do update set is_accepting_orders = false, updated_at = now();

  return v_tenant_id;
end;
$$;

revoke all on function public.create_tenant_application(text, text, text, text) from public, anon;
grant execute on function public.create_tenant_application(text, text, text, text) to authenticated;

-- Platform admins list store applications with the owner's sign-in email.
create or replace function public.list_tenant_applications(p_status public.tenant_status default 'pending_review')
returns table (
  tenant_id uuid,
  name text,
  slug text,
  phone text,
  address text,
  status public.tenant_status,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  review_note text,
  owner_email text,
  product_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'platform_admin_required' using errcode = '42501';
  end if;

  return query
  select t.id, t.name, t.slug, t.phone, t.address, t.status, t.submitted_at,
         t.reviewed_at, t.review_note, u.email::text,
         (select count(*) from public.products p where p.tenant_id = t.id)
  from public.tenants t
  left join auth.users u on u.id = t.created_by
  where t.status = p_status
  order by t.submitted_at nulls last, t.created_at;
end;
$$;

revoke all on function public.list_tenant_applications(public.tenant_status) from public, anon;
grant execute on function public.list_tenant_applications(public.tenant_status) to authenticated;

-- Approve or reject a pending application. Approval makes the store public;
-- the owner then switches order acceptance on in the merchant settings.
create or replace function public.review_tenant_application(
  p_tenant_id uuid,
  p_decision text,
  p_note text default null
)
returns public.tenant_status
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_status public.tenant_status;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_uid is null or not public.is_platform_admin() then
    raise exception 'platform_admin_required' using errcode = '42501';
  end if;
  if p_decision not in ('approve', 'reject') then
    raise exception 'invalid_review_decision' using errcode = '22023';
  end if;
  if v_note is not null and length(v_note) > 500 then
    raise exception 'invalid_review_note' using errcode = '22023';
  end if;
  if p_decision = 'reject' and v_note is null then
    raise exception 'review_note_required' using errcode = '22023';
  end if;

  select t.status into v_status
  from public.tenants t
  where t.id = p_tenant_id
  for update;

  if not found then
    raise exception 'tenant_not_found' using errcode = 'P0002';
  end if;
  if v_status <> 'pending_review' then
    raise exception 'tenant_not_pending_review' using errcode = '55000';
  end if;

  if p_decision = 'approve' then
    update public.tenants
    set status = 'active', is_active = true, reviewed_at = now(), reviewed_by = v_uid, review_note = v_note
    where id = p_tenant_id;
    return 'active';
  end if;

  update public.tenants
  set status = 'rejected', is_active = false, reviewed_at = now(), reviewed_by = v_uid, review_note = v_note
  where id = p_tenant_id;
  return 'rejected';
end;
$$;

revoke all on function public.review_tenant_application(uuid, text, text) from public, anon;
grant execute on function public.review_tenant_application(uuid, text, text) to authenticated;

comment on function public.create_tenant_application(text, text, text, text) is
  'Verified Auth users submit one hidden store application; the caller becomes its owner.';
comment on function public.review_tenant_application(uuid, text, text) is
  'Platform admins approve (publish) or reject a pending store application.';

-- The applicant's own stores, including the review outcome and note.
create or replace function public.list_my_tenant_applications()
returns table (
  tenant_id uuid,
  name text,
  slug text,
  status public.tenant_status,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  review_note text,
  role public.member_role
)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id, t.name, t.slug, t.status, t.submitted_at, t.reviewed_at,
         case when m.role = 'owner' then t.review_note end, m.role
  from public.memberships m
  join public.tenants t on t.id = m.tenant_id
  where m.user_id = (select auth.uid())
  order by t.submitted_at desc nulls last, t.created_at desc;
$$;

revoke all on function public.list_my_tenant_applications() from public, anon;
grant execute on function public.list_my_tenant_applications() to authenticated;

-- Review bookkeeping (who applied, who reviewed, review notes) is not public.
-- Replace the table-wide SELECT grant with column grants so anon and other
-- merchants can still read storefront columns but not the review columns.
revoke select on public.tenants from anon, authenticated;
grant select (id, name, slug, phone, address, currency, is_active, created_at)
  on public.tenants to anon;
grant select (id, name, slug, phone, address, currency, is_active, created_at, status, submitted_at)
  on public.tenants to authenticated;

-- Only stores that are waiting for review or live keep their management rights.
-- Rejected or suspended stores stay readable to their members through
-- is_tenant_member, but owners and managers can no longer change them.
create or replace function public.has_tenant_role(target_tenant uuid, allowed public.member_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
    where m.tenant_id = target_tenant
      and m.user_id = (select auth.uid())
      and m.role = any(allowed)
      and t.status in ('pending_review', 'active')
  )
$$;

-- Staff invitations send platform email, so only approved, live stores may
-- invite, and each store may send at most 10 invitation emails per 24 hours.
-- The API reserves a slot with reserve_tenant_invite_email before Auth sends
-- the email. Both the reservation and the invite trigger take the same
-- per-store lock, so concurrent requests cannot slip past the limit.
create table public.tenant_invite_email_sends (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  normalized_email text not null,
  actor_user_id uuid,
  created_at timestamptz not null default now()
);

create index tenant_invite_email_sends_recent_idx
  on public.tenant_invite_email_sends (tenant_id, created_at);

alter table public.tenant_invite_email_sends enable row level security;
revoke all on public.tenant_invite_email_sends from public, anon, authenticated;

create or replace function public.reserve_tenant_invite_email(
  target_tenant_id uuid,
  target_email text,
  actor_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'),
    ''
  ) <> 'service_role' then
    raise exception 'service_role_required' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(target_tenant_id::text || ':invite-quota', 0)
  );
  -- Keep only a week of reservations; they exist to enforce the daily cap.
  delete from public.tenant_invite_email_sends s
  where s.tenant_id = target_tenant_id and s.created_at < now() - interval '7 days';
  if not exists (
    select 1 from public.tenants t
    where t.id = target_tenant_id and t.status = 'active' and t.is_active
  ) then
    raise exception 'tenant_not_active' using errcode = '42501';
  end if;
  if (
    select count(*) from public.tenant_invite_email_sends s
    where s.tenant_id = target_tenant_id and s.created_at > now() - interval '24 hours'
  ) >= 10 then
    raise exception 'tenant_invite_rate_limited' using errcode = '54000';
  end if;
  insert into public.tenant_invite_email_sends (tenant_id, normalized_email, actor_user_id)
  values (target_tenant_id, lower(btrim(target_email)), actor_user_id);
end;
$$;

revoke all on function public.reserve_tenant_invite_email(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.reserve_tenant_invite_email(uuid, text, uuid) to service_role;

create or replace function public.enforce_tenant_member_invite_policy()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The daily email cap is enforced by reserve_tenant_invite_email before
  -- Auth sends mail. Recording an invite whose email was already sent must
  -- not be blocked by a count here, so this trigger only checks the store.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(new.tenant_id::text || ':invite-quota', 0)
  );
  if not exists (
    select 1 from public.tenants t
    where t.id = new.tenant_id and t.status = 'active' and t.is_active
  ) then
    raise exception 'tenant_not_active' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_tenant_member_invite_policy() from public, anon, authenticated;

create trigger tenant_membership_invites_policy
  before insert on public.tenant_membership_invites
  for each row execute function public.enforce_tenant_member_invite_policy();

-- A store waiting for review (or rejected/suspended) cannot turn on ordering,
-- whether by updating its settings row or by deleting and re-inserting it.
create or replace function public.enforce_store_accepting_orders_policy()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.is_accepting_orders
     and (tg_op = 'INSERT' or not old.is_accepting_orders)
     and not exists (
       select 1 from public.tenants t
       where t.id = new.tenant_id and t.status = 'active' and t.is_active
     ) then
    if tg_op = 'INSERT' and pg_catalog.pg_trigger_depth() > 1 then
      -- The default settings row created by the tenants trigger starts
      -- closed until the store is approved.
      new.is_accepting_orders := false;
    else
      raise exception 'tenant_not_active' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_store_accepting_orders_policy() from public, anon, authenticated;

create trigger store_settings_accepting_orders_policy
  before insert or update of is_accepting_orders on public.store_settings
  for each row execute function public.enforce_store_accepting_orders_policy();

-- Supabase grants table-wide privileges on public tables by default. The app
-- never deletes a store's settings row, so browsers may not either.
revoke delete, truncate on public.store_settings from anon, authenticated;
