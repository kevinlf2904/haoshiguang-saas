-- Phase 1: tenant-scoped product modifiers and immutable order snapshots.
-- All catalog writes remain governed by owner/manager RLS; checkout is service-role only.

alter table public.products
  add constraint products_id_tenant_unique unique (id, tenant_id);

alter table public.order_items
  add constraint order_items_id_tenant_unique unique (id, tenant_id);

create table public.modifier_groups (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 60),
  selection_type text not null default 'single' check (selection_type in ('single','multiple')),
  is_required boolean not null default false,
  min_selections integer not null default 0 check (min_selections between 0 and 20),
  max_selections integer not null default 1 check (max_selections between 1 and 20),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, tenant_id),
  constraint modifier_group_selection_bounds check (
    min_selections <= max_selections
    and (selection_type <> 'single' or max_selections = 1)
    and (is_required or min_selections = 0)
    and (not is_required or min_selections >= 1)
  )
);
create index modifier_groups_tenant_active_idx
  on public.modifier_groups (tenant_id, is_active, sort_order);

create table public.modifier_options (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  group_id uuid not null,
  name text not null check (length(btrim(name)) between 1 and 60),
  price_delta integer not null default 0 check (price_delta between -10000000 and 10000000),
  sort_order integer not null default 0,
  is_available boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, tenant_id, group_id),
  foreign key (group_id, tenant_id)
    references public.modifier_groups(id, tenant_id) on delete cascade
);
create index modifier_options_group_active_idx
  on public.modifier_options (tenant_id, group_id, is_available, sort_order);

create table public.product_modifier_groups (
  tenant_id uuid not null,
  product_id uuid not null,
  group_id uuid not null,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (product_id, group_id),
  foreign key (product_id, tenant_id)
    references public.products(id, tenant_id) on delete cascade,
  foreign key (group_id, tenant_id)
    references public.modifier_groups(id, tenant_id) on delete cascade
);
create index product_modifier_groups_tenant_product_idx
  on public.product_modifier_groups (tenant_id, product_id, is_active, sort_order);
create index product_modifier_groups_group_idx
  on public.product_modifier_groups (tenant_id, group_id, is_active);

create table public.order_item_options (
  id uuid primary key default gen_random_uuid(),
  order_item_id uuid not null,
  tenant_id uuid not null,
  group_name text not null,
  option_name text not null,
  price_delta integer not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  foreign key (order_item_id, tenant_id)
    references public.order_items(id, tenant_id) on delete cascade
);
create index order_item_options_order_item_idx
  on public.order_item_options (order_item_id, sort_order, id);

alter table public.modifier_groups enable row level security;
alter table public.modifier_options enable row level security;
alter table public.product_modifier_groups enable row level security;
alter table public.order_item_options enable row level security;

create policy modifier_groups_public_read on public.modifier_groups
  for select using (
    is_active and exists (
      select 1 from public.tenants t where t.id = tenant_id and t.is_active
    )
  );
create policy modifier_groups_member_read on public.modifier_groups
  for select using (public.is_tenant_member(tenant_id));
create policy modifier_groups_manager_write on public.modifier_groups
  for all
  using (public.has_tenant_role(tenant_id, array['owner','manager']::public.member_role[]))
  with check (public.has_tenant_role(tenant_id, array['owner','manager']::public.member_role[]));

create policy modifier_options_public_read on public.modifier_options
  for select using (
    is_available and exists (
      select 1 from public.modifier_groups g
      join public.tenants t on t.id = g.tenant_id
      where g.id = group_id and g.tenant_id = modifier_options.tenant_id
        and g.is_active and t.is_active
    )
  );
create policy modifier_options_member_read on public.modifier_options
  for select using (public.is_tenant_member(tenant_id));
create policy modifier_options_manager_write on public.modifier_options
  for all
  using (public.has_tenant_role(tenant_id, array['owner','manager']::public.member_role[]))
  with check (public.has_tenant_role(tenant_id, array['owner','manager']::public.member_role[]));

create policy product_modifier_groups_public_read on public.product_modifier_groups
  for select using (
    is_active
    and exists (
      select 1 from public.products p
      join public.categories c on c.id = p.category_id and c.tenant_id = p.tenant_id
      join public.tenants t on t.id = p.tenant_id
      where p.id = product_id and p.tenant_id = product_modifier_groups.tenant_id
        and p.is_available and c.is_active and t.is_active
    )
    and exists (
      select 1 from public.modifier_groups g
      where g.id = group_id and g.tenant_id = product_modifier_groups.tenant_id
        and g.is_active
    )
  );
create policy product_modifier_groups_member_read on public.product_modifier_groups
  for select using (public.is_tenant_member(tenant_id));
create policy product_modifier_groups_manager_write on public.product_modifier_groups
  for all
  using (public.has_tenant_role(tenant_id, array['owner','manager']::public.member_role[]))
  with check (public.has_tenant_role(tenant_id, array['owner','manager']::public.member_role[]));

create policy order_item_options_member_read on public.order_item_options
  for select using (public.is_tenant_member(tenant_id));

revoke all on public.modifier_groups, public.modifier_options, public.product_modifier_groups
  from public, anon, authenticated;
grant select on public.modifier_groups, public.modifier_options, public.product_modifier_groups
  to anon, authenticated;
grant insert, update on public.modifier_groups, public.modifier_options, public.product_modifier_groups
  to authenticated;
revoke all on public.order_item_options from public, anon, authenticated;
grant select on public.order_item_options to authenticated;

-- Replace the existing hardened RPC without changing its signature. Legacy clients
-- may still submit product/category names; the new storefront submits product UUIDs
-- and selected modifier IDs. Prices are always resolved and snapshotted in this RPC.
create or replace function public.create_public_order(
  p_tenant_slug text,
  p_customer_name text,
  p_customer_phone text,
  p_fulfillment public.fulfillment_type,
  p_table_label text,
  p_note text,
  p_items jsonb,
  p_idempotency_key uuid,
  p_client_ip_hash text,
  p_phone_hash text,
  p_request_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid;
  v_order_id uuid;
  v_order_number bigint;
  v_subtotal bigint := 0;
  v_phone text;
  v_item jsonb;
  v_selection jsonb;
  v_option_id text;
  v_existing_order jsonb;
  v_existing_request_hash text;
  v_settings public.store_settings%rowtype;
  v_local_now timestamp;
  v_day_key text;
  v_slots jsonb;
  v_product_id uuid;
  v_product_name text;
  v_base_price integer;
  v_unit_price bigint;
  v_modifier_total bigint;
  v_quantity integer;
  v_selections jsonb;
  v_snapshots jsonb;
  v_group_id uuid;
  v_group_name text;
  v_selection_type text;
  v_is_required boolean;
  v_min_selections integer;
  v_max_selections integer;
  v_selected_count integer;
  v_distinct_count integer;
  v_option_name text;
  v_option_delta integer;
  v_order_item_id uuid;
  v_line_total bigint;
  v_priced_items jsonb := '[]'::jsonb;
  v_priced_item jsonb;
  v_group_record record;
begin
  if p_tenant_slug is null or length(p_tenant_slug) not between 3 and 50 then
    raise exception 'invalid_store' using errcode = '22023';
  end if;
  if p_customer_name is null or length(btrim(p_customer_name)) not between 1 and 60 then
    raise exception 'invalid_customer_name' using errcode = '22023';
  end if;
  v_phone := regexp_replace(coalesce(p_customer_phone,''), '[^0-9]', '', 'g');
  if length(v_phone) not between 8 and 15 then
    raise exception 'invalid_customer_phone' using errcode = '22023';
  end if;
  if p_fulfillment = 'dine_in' and (p_table_label is null or length(btrim(p_table_label)) not between 1 and 20) then
    raise exception 'table_required' using errcode = '22023';
  end if;
  if p_fulfillment = 'takeaway' then p_table_label := null; end if;
  if p_note is not null and length(p_note) > 500 then
    raise exception 'note_too_long' using errcode = '22023';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'invalid_order_items' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 30 then
    raise exception 'invalid_order_items' using errcode = '22023';
  end if;

  select t.id into v_tenant_id
  from public.tenants t where t.slug = p_tenant_slug and t.is_active = true;
  if v_tenant_id is null then
    raise exception 'store_unavailable' using errcode = 'P0002';
  end if;

  if p_idempotency_key is null or p_client_ip_hash is null
     or p_client_ip_hash !~ '^[a-f0-9]{64}$'
     or p_phone_hash is null or p_phone_hash !~ '^[a-f0-9]{64}$'
     or p_request_hash is null or length(p_request_hash) <> 64
     or p_request_hash !~ '^[a-f0-9]+$' then
    raise exception 'invalid_checkout_context' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_tenant_id::text || ':idem:' || p_idempotency_key::text, 0));
  select jsonb_build_object('id', o.id, 'order_number', o.order_number,
    'subtotal', o.subtotal, 'total', o.total, 'currency', 'TWD', 'status', o.status), i.request_hash
    into v_existing_order, v_existing_request_hash
  from public.public_order_idempotency i
  join public.orders o on o.id = i.order_id
  where i.tenant_id = v_tenant_id and i.idempotency_key = p_idempotency_key;
  if v_existing_order is not null then
    if v_existing_request_hash <> p_request_hash then
      raise exception 'idempotency_key_payload_mismatch' using errcode = '22023';
    end if;
    return v_existing_order;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_tenant_id::text || ':ip:' || p_client_ip_hash, 0));
  if (select count(*) from public.public_order_ip_limits r
      where r.tenant_id = v_tenant_id and r.ip_hash = p_client_ip_hash
        and r.created_at > now() - interval '10 minutes') >= 20 then
    raise exception 'order_ip_rate_limited' using errcode = 'P0001';
  end if;

  select * into v_settings
  from public.store_settings
  where tenant_id = v_tenant_id
  for share;

  if found then
    if not v_settings.is_accepting_orders then
      raise exception 'store_unavailable' using errcode = 'P0002';
    end if;
    v_local_now := now() at time zone 'Asia/Taipei';
    if v_local_now::date = any(v_settings.closed_dates) then
      raise exception 'store_closed' using errcode = 'P0002';
    end if;
    if v_settings.weekly_hours <> '{}'::jsonb then
      v_day_key := case extract(isodow from v_local_now)::integer
        when 1 then 'mon' when 2 then 'tue' when 3 then 'wed'
        when 4 then 'thu' when 5 then 'fri' when 6 then 'sat'
        else 'sun' end;
      v_slots := coalesce(v_settings.weekly_hours -> v_day_key, '[]'::jsonb);
      if not public.is_within_business_slots(v_slots, v_local_now::time) then
        raise exception 'store_closed' using errcode = 'P0002';
      end if;
    end if;
  end if;

  -- Build a trusted price/snapshot representation while locking all catalog rows.
  for v_item in select value from jsonb_array_elements(p_items) loop
    if coalesce(v_item ->> 'quantity','') !~ '^[0-9]+$'
       or (v_item ->> 'quantity')::integer not between 1 and 99 then
      raise exception 'item_unavailable_or_invalid' using errcode = '22023';
    end if;
    v_quantity := (v_item ->> 'quantity')::integer;

    if nullif(v_item ->> 'product_id','') is not null then
      if (v_item ->> 'product_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
        raise exception 'item_unavailable_or_invalid' using errcode = '22023';
      end if;
      v_product_id := (v_item ->> 'product_id')::uuid;
      select p.name, p.price into v_product_name, v_base_price
      from public.products p
      join public.categories c on c.id = p.category_id and c.tenant_id = p.tenant_id
      where p.id = v_product_id and p.tenant_id = v_tenant_id
        and p.is_available and c.is_active
      for share of p, c;
    else
      -- Backward compatibility for the previous name/category checkout payload.
      select p.id, p.name, p.price into v_product_id, v_product_name, v_base_price
      from public.products p
      join public.categories c on c.id = p.category_id and c.tenant_id = p.tenant_id
      where p.tenant_id = v_tenant_id
        and p.name = v_item ->> 'product_name'
        and c.name = v_item ->> 'category_name'
        and p.is_available and c.is_active
      for share of p, c;
    end if;
    if not found then
      raise exception 'item_unavailable_or_invalid' using errcode = '22023';
    end if;

    v_modifier_total := 0;
    v_snapshots := '[]'::jsonb;
    v_selections := coalesce(v_item -> 'selections', '[]'::jsonb);
    if jsonb_typeof(v_selections) <> 'array' then
      raise exception 'modifier_selection_invalid' using errcode = '22023';
    end if;
    if jsonb_array_length(v_selections) > 20 then
      raise exception 'modifier_selection_invalid' using errcode = '22023';
    end if;

    select count(*), count(distinct lower(value ->> 'group_id'))
      into v_selected_count, v_distinct_count
    from jsonb_array_elements(v_selections);
    if v_selected_count <> v_distinct_count then
      raise exception 'modifier_selection_invalid' using errcode = '22023';
    end if;

    -- Each submitted group must be actively attached to this product and tenant.
    for v_selection in select value from jsonb_array_elements(v_selections) loop
      if coalesce(v_selection ->> 'group_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
        raise exception 'modifier_selection_invalid' using errcode = '22023';
      end if;
      if coalesce(jsonb_typeof(v_selection -> 'option_ids'), '') <> 'array' then
        raise exception 'modifier_selection_invalid' using errcode = '22023';
      end if;
      if jsonb_array_length(v_selection -> 'option_ids') > 20 then
        raise exception 'modifier_selection_invalid' using errcode = '22023';
      end if;
      v_group_id := (v_selection ->> 'group_id')::uuid;

      select g.name, g.selection_type, g.is_required, g.min_selections, g.max_selections
        into v_group_name, v_selection_type, v_is_required, v_min_selections, v_max_selections
      from public.modifier_groups g
      join public.product_modifier_groups pmg
        on pmg.group_id = g.id and pmg.tenant_id = g.tenant_id
      where g.id = v_group_id and g.tenant_id = v_tenant_id
        and g.is_active and pmg.is_active and pmg.product_id = v_product_id
      for share of g, pmg;
      if not found then
        raise exception 'modifier_selection_invalid' using errcode = '22023';
      end if;

      select count(*), count(distinct lower(value))
        into v_selected_count, v_distinct_count
      from jsonb_array_elements_text(v_selection -> 'option_ids');
      if v_selected_count <> v_distinct_count
         or v_selected_count < v_min_selections
         or v_selected_count > v_max_selections
         or (v_selection_type = 'single' and v_selected_count > 1) then
        raise exception 'modifier_selection_invalid' using errcode = '22023';
      end if;

      for v_option_id in select value from jsonb_array_elements_text(v_selection -> 'option_ids') loop
        if v_option_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
          raise exception 'modifier_selection_invalid' using errcode = '22023';
        end if;
        select o.name, o.price_delta into v_option_name, v_option_delta
        from public.modifier_options o
        where o.id = v_option_id::uuid and o.group_id = v_group_id
          and o.tenant_id = v_tenant_id and o.is_available
        for share;
        if not found then
          raise exception 'modifier_selection_invalid' using errcode = '22023';
        end if;
        v_modifier_total := v_modifier_total + v_option_delta;
        v_snapshots := v_snapshots || jsonb_build_array(jsonb_build_object(
          'group_name', v_group_name,
          'option_name', v_option_name,
          'price_delta', v_option_delta
        ));
      end loop;
    end loop;

    -- Required groups cannot be omitted, even if the browser tampers with the payload.
    for v_group_record in
      select g.id, g.name, g.min_selections
      from public.modifier_groups g
      join public.product_modifier_groups pmg
        on pmg.group_id = g.id and pmg.tenant_id = g.tenant_id
      where g.tenant_id = v_tenant_id and pmg.product_id = v_product_id
        and g.is_active and pmg.is_active and g.is_required
      for share of g, pmg
    loop
      if not exists (
        select 1 from jsonb_array_elements(v_selections) as s(value)
        where s.value ->> 'group_id' = v_group_record.id::text
      ) then
        raise exception 'modifier_selection_invalid' using errcode = '22023';
      end if;
    end loop;

    v_unit_price := v_base_price::bigint + v_modifier_total;
    if v_unit_price < 0 or v_unit_price > 2000000000 then
      raise exception 'order_total_exceeds_limit' using errcode = '22023';
    end if;
    v_line_total := v_unit_price * v_quantity;
    if v_line_total > 2000000000 then
      raise exception 'order_total_exceeds_limit' using errcode = '22023';
    end if;
    v_subtotal := v_subtotal + v_line_total;
    if v_subtotal > 2000000000 then
      raise exception 'order_total_exceeds_limit' using errcode = '22023';
    end if;

    v_priced_item := jsonb_build_object(
      'product_id', v_product_id,
      'product_name', v_product_name,
      'unit_price', v_unit_price,
      'quantity', v_quantity,
      'line_total', v_line_total,
      'options', v_snapshots
    );
    -- Keep the per-line trusted values in a local JSON array for atomic insertion below.
    if v_priced_items is null then v_priced_items := '[]'::jsonb; end if;
    v_priced_items := v_priced_items || jsonb_build_array(v_priced_item);
  end loop;

  perform pg_advisory_xact_lock(hashtextextended(v_tenant_id::text || ':' || p_phone_hash, 0));
  if (select count(*) from public.public_order_rate_limits r
      where r.tenant_id = v_tenant_id and r.phone_hash = p_phone_hash
        and r.created_at > now() - interval '10 minutes') >= 5 then
    raise exception 'order_rate_limited' using errcode = 'P0001';
  end if;
  insert into public.public_order_rate_limits(tenant_id, phone_hash)
  values (v_tenant_id, p_phone_hash);
  insert into public.public_order_ip_limits(tenant_id, ip_hash)
  values (v_tenant_id, p_client_ip_hash);

  insert into public.orders(
    tenant_id, customer_name, customer_phone, fulfillment, table_label, note, subtotal, total
  ) values (
    v_tenant_id, btrim(p_customer_name), v_phone, p_fulfillment, p_table_label,
    coalesce(p_note, ''), v_subtotal::integer, v_subtotal::integer
  )
  returning id, order_number into v_order_id, v_order_number;

  insert into public.public_order_idempotency(tenant_id, idempotency_key, request_hash, order_id)
  values (v_tenant_id, p_idempotency_key, p_request_hash, v_order_id);

  for v_priced_item in select value from jsonb_array_elements(v_priced_items) loop
    insert into public.order_items(
      order_id, tenant_id, product_id, product_name, unit_price, quantity, line_total
    ) values (
      v_order_id, v_tenant_id, (v_priced_item ->> 'product_id')::uuid,
      v_priced_item ->> 'product_name', (v_priced_item ->> 'unit_price')::integer,
      (v_priced_item ->> 'quantity')::integer, (v_priced_item ->> 'line_total')::integer
    )
    returning id into v_order_item_id;

    insert into public.order_item_options(
      order_item_id, tenant_id, group_name, option_name, price_delta, sort_order
    )
    select v_order_item_id, v_tenant_id,
      snapshot ->> 'group_name', snapshot ->> 'option_name',
      (snapshot ->> 'price_delta')::integer, snapshot_order.ordinality::integer
    from jsonb_array_elements(v_priced_item -> 'options') with ordinality as snapshot_order(snapshot, ordinality);
  end loop;

  return jsonb_build_object(
    'id', v_order_id,
    'order_number', v_order_number,
    'subtotal', v_subtotal::integer,
    'total', v_subtotal::integer,
    'currency', 'TWD',
    'status', 'pending'
  );
end;
$$;

revoke all on function public.create_public_order(text,text,text,public.fulfillment_type,text,text,jsonb,uuid,text,text,text)
  from public, anon, authenticated;
grant execute on function public.create_public_order(text,text,text,public.fulfillment_type,text,text,jsonb,uuid,text,text,text)
  to service_role;

         or coalesce(jsonb_typeof(v_selection -> 'option_ids'), '') <> 'array' then
        raise exception 'modifier_selection_invalid' using errcode = '22023';
      end if;
      if jsonb_array_length(v_selection -> 'option_ids') > 20 then
        raise exception 'modifier_selection_invalid' using errcode = '22023';
      end if;
      v_group_id := (v_selection ->> 'group_id')::uuid;

      select g.name, g.selection_type, g.is_required, g.min_selections, g.max_selections
        into v_group_name, v_selection_type, v_is_required, v_min_selections, v_max_selections
      from public.modifier_groups g
      join public.product_modifier_groups pmg
        on pmg.group_id = g.id and pmg.tenant_id = g.tenant_id
      where g.id = v_group_id and g.tenant_id = v_tenant_id
        and g.is_active and pmg.is_active and pmg.product_id = v_product_id
      for share of g, pmg;
      if not found then
        raise exception 'modifier_selection_invalid' using errcode = '22023';
      end if;

      select count(*), count(distinct value)
        into v_selected_count, v_distinct_count
      from jsonb_array_elements_text(v_selection -> 'option_ids');
      if v_selected_count <> v_distinct_count
         or v_selected_count < v_min_selections
         or v_selected_count > v_max_selections
         or (v_selection_type = 'single' and v_selected_count > 1) then
        raise exception 'modifier_selection_invalid' using errcode = '22023';
      end if;

      for v_option_id in select value from jsonb_array_elements_text(v_selection -> 'option_ids') loop
        if v_option_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
          raise exception 'modifier_selection_invalid' using errcode = '22023';
        end if;
        select o.name, o.price_delta into v_option_name, v_option_delta
        from public.modifier_options o
        where o.id = v_option_id::uuid and o.group_id = v_group_id
          and o.tenant_id = v_tenant_id and o.is_available
        for share;
        if not found then
          raise exception 'modifier_selection_invalid' using errcode = '22023';
        end if;
        v_modifier_total := v_modifier_total + v_option_delta;
        v_snapshots := v_snapshots || jsonb_build_array(jsonb_build_object(
          'group_name', v_group_name,
          'option_name', v_option_name,
          'price_delta', v_option_delta
        ));
      end loop;
    end loop;

    -- Required groups cannot be omitted, even if the browser tampers with the payload.
    for v_group_record in
      select g.id, g.name, g.min_selections
      from public.modifier_groups g
      join public.product_modifier_groups pmg
        on pmg.group_id = g.id and pmg.tenant_id = g.tenant_id
      where g.tenant_id = v_tenant_id and pmg.product_id = v_product_id
        and g.is_active and pmg.is_active and g.is_required
      for share of g, pmg
    loop
      if not exists (
        select 1 from jsonb_array_elements(v_selections) s
        where s ->> 'group_id' = v_group_record.id::text
      ) then
        raise exception 'modifier_selection_invalid' using errcode = '22023';
      end if;
    end loop;

    v_unit_price := v_base_price::bigint + v_modifier_total;
    if v_unit_price < 0 or v_unit_price > 2000000000 then
      raise exception 'order_total_exceeds_limit' using errcode = '22023';
    end if;
    v_line_total := v_unit_price * v_quantity;
    if v_line_total > 2000000000 then
      raise exception 'order_total_exceeds_limit' using errcode = '22023';
    end if;
    v_subtotal := v_subtotal + v_line_total;
    if v_subtotal > 2000000000 then
      raise exception 'order_total_exceeds_limit' using errcode = '22023';
    end if;

    v_priced_item := jsonb_build_object(
      'product_id', v_product_id,
      'product_name', v_product_name,
      'unit_price', v_unit_price,
      'quantity', v_quantity,
      'line_total', v_line_total,
      'options', v_snapshots
    );
    -- Keep the per-line trusted values in a local JSON array for atomic insertion below.
    if v_priced_items is null then v_priced_items := '[]'::jsonb; end if;
    v_priced_items := v_priced_items || jsonb_build_array(v_priced_item);
  end loop;

  perform pg_advisory_xact_lock(hashtextextended(v_tenant_id::text || ':' || p_phone_hash, 0));
  if (select count(*) from public.public_order_rate_limits r
      where r.tenant_id = v_tenant_id and r.phone_hash = p_phone_hash
        and r.created_at > now() - interval '10 minutes') >= 5 then
    raise exception 'order_rate_limited' using errcode = 'P0001';
  end if;
  insert into public.public_order_rate_limits(tenant_id, phone_hash)
  values (v_tenant_id, p_phone_hash);
  insert into public.public_order_ip_limits(tenant_id, ip_hash)
  values (v_tenant_id, p_client_ip_hash);

  insert into public.orders(
    tenant_id, customer_name, customer_phone, fulfillment, table_label, note, subtotal, total
  ) values (
    v_tenant_id, btrim(p_customer_name), v_phone, p_fulfillment, p_table_label,
    coalesce(p_note, ''), v_subtotal::integer, v_subtotal::integer
  )
  returning id, order_number into v_order_id, v_order_number;

  insert into public.public_order_idempotency(tenant_id, idempotency_key, request_hash, order_id)
  values (v_tenant_id, p_idempotency_key, p_request_hash, v_order_id);

  for v_priced_item in select value from jsonb_array_elements(v_priced_items) loop
    insert into public.order_items(
      order_id, tenant_id, product_id, product_name, unit_price, quantity, line_total
    ) values (
      v_order_id, v_tenant_id, (v_priced_item ->> 'product_id')::uuid,
      v_priced_item ->> 'product_name', (v_priced_item ->> 'unit_price')::integer,
      (v_priced_item ->> 'quantity')::integer, (v_priced_item ->> 'line_total')::integer
    )
    returning id into v_order_item_id;

    insert into public.order_item_options(
      order_item_id, tenant_id, group_name, option_name, price_delta, sort_order
    )
    select v_order_item_id, v_tenant_id,
      snapshot ->> 'group_name', snapshot ->> 'option_name',
      (snapshot ->> 'price_delta')::integer, snapshot_order.ordinality::integer
    from jsonb_array_elements(v_priced_item -> 'options') with ordinality as snapshot_order(snapshot, ordinality);
  end loop;

  return jsonb_build_object(
    'id', v_order_id,
    'order_number', v_order_number,
    'subtotal', v_subtotal::integer,
    'total', v_subtotal::integer,
    'currency', 'TWD',
    'status', 'pending'
  );
end;
$$;

revoke all on function public.create_public_order(text,text,text,public.fulfillment_type,text,text,jsonb,uuid,text,text,text)
  from public, anon, authenticated;
grant execute on function public.create_public_order(text,text,text,public.fulfillment_type,text,text,jsonb,uuid,text,text,text)
  to service_role;
