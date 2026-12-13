-- Push subscriptions and the once-per-order push marker are service-role only.
\set ON_ERROR_STOP on

do $$
declare
  r text;
  p text;
begin
  foreach r in array array['anon','authenticated'] loop
    foreach p in array array['SELECT','INSERT','UPDATE','DELETE'] loop
      if has_table_privilege(r, 'public.push_subscriptions', p) then
        raise exception '% must not have % on push_subscriptions', r, p;
      end if;
      if has_table_privilege(r, 'public.order_push_notifications', p) then
        raise exception '% must not have % on order_push_notifications', r, p;
      end if;
    end loop;
  end loop;
end $$;

insert into public.orders(id, tenant_id, customer_name, customer_phone, fulfillment, subtotal, total)
values ('c0000000-0000-4000-8000-0000000000c1','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','推播測試','0933333333','takeaway',100,100);

set role service_role;
do $$
declare
  first_claim uuid;
  second_claim uuid;
begin
  insert into public.push_subscriptions(user_id, user_email, endpoint, p256dh, auth_secret)
  values ('10000000-0000-4000-8000-000000000001', 'owner@example.test',
          'https://push.example.test/sub/1', 'p256dh-key', 'auth-secret');

  begin
    insert into public.push_subscriptions(user_id, endpoint, p256dh, auth_secret)
    values ('10000000-0000-4000-8000-000000000001', 'http://insecure.example.test/x', 'k', 'a');
    raise exception 'non_https_endpoint_was_allowed';
  exception when check_violation then null;
  end;

  insert into public.order_push_notifications(order_id)
  values ('c0000000-0000-4000-8000-0000000000c1')
  on conflict do nothing returning order_id into first_claim;
  insert into public.order_push_notifications(order_id)
  values ('c0000000-0000-4000-8000-0000000000c1')
  on conflict do nothing returning order_id into second_claim;
  if first_claim is null or second_claim is not null then
    raise exception 'order push marker must be claimable exactly once';
  end if;

  delete from public.push_subscriptions where endpoint = 'https://push.example.test/sub/1';
end $$;
reset role;

delete from public.orders where id = 'c0000000-0000-4000-8000-0000000000c1';

do $$ begin raise notice 'PASS: push notification tables'; end $$;
