-- Web Push subscriptions for merchant phones/computers, and a once-per-order
-- marker so an idempotent checkout replay never sends a second notification.
--
-- Both tables are only touched by server code with the service-role key; the
-- browser never reads or writes them directly, so anon/authenticated get no
-- privileges at all.

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- Copied (lower-cased) from the signed-in session when the device subscribes;
  -- used only to route operations alerts to addresses in OPS_ALERT_EMAILS.
  user_email text check (user_email is null or (length(user_email) <= 254 and user_email = lower(user_email))),
  endpoint text not null unique check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh text not null check (length(p256dh) between 1 and 200),
  auth_secret text not null check (length(auth_secret) between 1 and 100),
  user_agent text check (user_agent is null or length(user_agent) <= 300),
  created_at timestamptz not null default now(),
  last_success_at timestamptz,
  failure_count integer not null default 0 check (failure_count >= 0)
);

create index if not exists push_subscriptions_user_idx on public.push_subscriptions(user_id);
create index if not exists push_subscriptions_email_idx on public.push_subscriptions(user_email);

create table if not exists public.order_push_notifications (
  order_id uuid primary key references public.orders(id) on delete cascade,
  sent_at timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;
alter table public.order_push_notifications enable row level security;
revoke all on public.push_subscriptions from public, anon, authenticated;
revoke all on public.order_push_notifications from public, anon, authenticated;
grant select, insert, update, delete on public.push_subscriptions to service_role;
grant select, insert, delete on public.order_push_notifications to service_role;

comment on table public.push_subscriptions is
  'Web Push endpoints per signed-in merchant device. Service-role only.';
comment on table public.order_push_notifications is
  'One row per order whose new-order push was attempted; prevents duplicate pushes on checkout replay.';
