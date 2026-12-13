-- Merchant payment status: store members may flip unpaid <-> paid on their own
-- store's orders only; other columns and other values stay locked.
\set ON_ERROR_STOP on

do $$
begin
  if has_column_privilege('authenticated','public.orders','payment_status','UPDATE') is not true then
    raise exception 'authenticated role must be able to update payment_status';
  end if;
  if has_column_privilege('authenticated','public.orders','total','UPDATE')
     or has_column_privilege('authenticated','public.orders','customer_phone','UPDATE') then
    raise exception 'authenticated role must not update order amounts or customer details';
  end if;
  if has_column_privilege('anon','public.orders','payment_status','UPDATE') then
    raise exception 'anon must not update payment_status';
  end if;
end $$;

insert into public.orders(id, tenant_id, customer_name, customer_phone, fulfillment, subtotal, total)
values
  ('a0000000-0000-4000-8000-0000000000a1','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','付款測試 A','0911111111','takeaway',100,100),
  ('b0000000-0000-4000-8000-0000000000b1','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','付款測試 B','0922222222','takeaway',100,100);

set role authenticated;
-- Staff of store A.
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',false);
do $$
declare affected integer;
begin
  update public.orders set payment_status = 'paid' where id = 'a0000000-0000-4000-8000-0000000000a1';
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'staff must mark own store order paid'; end if;

  update public.orders set payment_status = 'unpaid' where id = 'a0000000-0000-4000-8000-0000000000a1';
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'staff must undo paid back to unpaid'; end if;

  begin
    update public.orders set payment_status = 'refunded' where id = 'a0000000-0000-4000-8000-0000000000a1';
    raise exception 'refunded_was_allowed';
  exception when check_violation then null;
  end;

  update public.orders set payment_status = 'paid' where id = 'b0000000-0000-4000-8000-0000000000b1';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'store A staff must not change store B payment'; end if;
end $$;
reset role;

do $$
begin
  if (select payment_status from public.orders where id = 'b0000000-0000-4000-8000-0000000000b1') <> 'unpaid' then
    raise exception 'cross-store payment change leaked';
  end if;
  if (select payment_status from public.orders where id = 'a0000000-0000-4000-8000-0000000000a1') <> 'unpaid' then
    raise exception 'store A order should be back to unpaid';
  end if;
end $$;

delete from public.orders where id in ('a0000000-0000-4000-8000-0000000000a1','b0000000-0000-4000-8000-0000000000b1');
