-- Let store members record in-person payment on an order.
-- Only the payment_status column is newly writable, and only unpaid <-> paid
-- changes are allowed; 'pending' and 'refunded' stay reserved for a future
-- online-payment integration.
grant update (payment_status) on public.orders to authenticated;

create or replace function public.enforce_order_payment_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.payment_status = old.payment_status then return new; end if;
  if not (
    (old.payment_status = 'unpaid' and new.payment_status = 'paid') or
    (old.payment_status = 'paid' and new.payment_status = 'unpaid')
  ) then
    raise exception 'invalid_order_payment_transition' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists orders_payment_transition_guard on public.orders;
create trigger orders_payment_transition_guard
before update of payment_status on public.orders
for each row execute function public.enforce_order_payment_transition();
