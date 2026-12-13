import webpush from "web-push";

/**
 * Server-side Web Push helpers shared by the Next.js routes and the Netlify
 * scheduled function. Plain .mjs (no Next.js or `server-only` imports) so
 * esbuild can bundle it into standalone Netlify Functions.
 *
 * Nothing here ever puts a customer's name or phone number into a push
 * payload: notifications show on lock screens.
 */

// Kept under NOTIFY_DEADLINE_MS so a send that outlives the checkout response
// (frozen serverless function) is not later miscounted as a device failure.
const SEND_TIMEOUT_MS = 1500;
const ALERT_THROTTLE_MS = 10 * 60 * 1000;
// Endpoints that keep failing (not 404/410) are dropped after this many tries.
export const MAX_PUSH_FAILURES = 5;
// Upper bound on the time checkout waits for notifications or alerts.
export const NOTIFY_DEADLINE_MS = 2000;

// Push services of the browsers merchants use. Restricting endpoints keeps the
// server from POSTing to arbitrary hosts that a member registered.
const PUSH_SERVICE_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
];

/** True for an https URL on a known browser push service, default port. */
export function isAllowedPushEndpoint(value) {
  if (typeof value !== "string" || value.length > 1000) return false;
  let url;
  try { url = new URL(value); } catch { return false; }
  if (url.protocol !== "https:" || url.port !== "" || url.username || url.password) return false;
  return PUSH_SERVICE_HOSTS.some(pattern => pattern.test(url.hostname));
}

/** Resolves to `fallback` if `promise` has not settled within `ms`. Never rejects. */
export function settleWithin(promise, ms, fallback = { skipped: "deadline" }) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback),
    new Promise(resolve => { timer = setTimeout(() => resolve(fallback), ms); }),
  ]).finally(() => clearTimeout(timer));
}
const lastAlertAt = new Map();

/** VAPID settings from env, or null when push is not configured. */
export function getVapidConfig(env = process.env) {
  const publicKey = (env?.VAPID_PUBLIC_KEY || "").trim();
  const privateKey = (env?.VAPID_PRIVATE_KEY || "").trim();
  const subject = (env?.VAPID_SUBJECT || "").trim();
  if (!publicKey || !privateKey || !/^(mailto:|https:\/\/)/.test(subject)) return null;
  return { publicKey, privateKey, subject };
}

/** Lower-cased, de-duplicated addresses from OPS_ALERT_EMAILS (comma separated). */
export function parseOpsAlertEmails(env = process.env) {
  return [...new Set(String(env?.OPS_ALERT_EMAILS || "")
    .split(",")
    .map(value => value.trim().toLowerCase())
    .filter(value => /^[^\s@]+@[^\s@]+$/.test(value) && value.length <= 254))];
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("push_timeout")), ms); }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Sends one payload to each subscription row. Expired endpoints (404/410)
 * are deleted; other failures bump failure_count. Never throws.
 */
export async function sendPushToSubscriptions(supabase, subscriptions, payload, env = process.env, sender = webpush) {
  const vapid = getVapidConfig(env);
  const result = { sent: 0, failed: 0, removed: 0 };
  if (!vapid || !Array.isArray(subscriptions) || subscriptions.length === 0) return result;

  const body = JSON.stringify(payload);
  await Promise.allSettled(subscriptions.map(async subscription => {
    if (!isAllowedPushEndpoint(subscription.endpoint)) {
      result.removed += 1;
      await supabase.from("push_subscriptions").delete().eq("id", subscription.id);
      return;
    }
    try {
      await withTimeout(sender.sendNotification(
        { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth_secret } },
        body,
        {
          TTL: 60 * 60,
          urgency: "high",
          timeout: SEND_TIMEOUT_MS,
          vapidDetails: vapid,
        },
      ), SEND_TIMEOUT_MS + 200);
      result.sent += 1;
      await supabase.from("push_subscriptions")
        .update({ last_success_at: new Date().toISOString(), failure_count: 0 })
        .eq("id", subscription.id);
    } catch (error) {
      const statusCode = Number(error?.statusCode || 0);
      if (statusCode === 404 || statusCode === 410) {
        result.removed += 1;
        await supabase.from("push_subscriptions").delete().eq("id", subscription.id);
      } else {
        result.failed += 1;
        const failures = Number(subscription.failure_count || 0) + 1;
        if (failures >= MAX_PUSH_FAILURES) {
          result.removed += 1;
          await supabase.from("push_subscriptions").delete().eq("id", subscription.id);
        } else {
          await supabase.from("push_subscriptions").update({ failure_count: failures }).eq("id", subscription.id);
        }
      }
    }
  }));
  return result;
}

/**
 * Pushes "new order" to every device of every member of the order's store.
 * Claims order_push_notifications first, so an idempotent checkout replay
 * (same order returned twice) never notifies twice. Never throws.
 */
export async function notifyNewOrder({ supabase, tenantSlug, order, env = process.env, sender = webpush }) {
  try {
    if (!getVapidConfig(env) || !order?.id) return { skipped: "not_configured" };
    // A replayed checkout returns the order's current status: anything past
    // "pending" was already seen by the store, so it is not news.
    if (order.status !== undefined && order.status !== "pending") return { skipped: "not_pending" };

    const { data: claimed, error: claimError } = await supabase.from("order_push_notifications")
      .upsert({ order_id: order.id }, { onConflict: "order_id", ignoreDuplicates: true })
      .select("order_id");
    if (claimError) {
      console.error("order_push_claim_failed", JSON.stringify({ code: claimError.code || null }));
      return { skipped: "claim_failed" };
    }
    if (!Array.isArray(claimed) || claimed.length === 0) return { skipped: "already_notified" };

    const { data: tenant } = await supabase.from("tenants").select("id,name")
      .eq("slug", tenantSlug).maybeSingle();
    if (!tenant) return { skipped: "tenant_not_found" };

    const { data: members } = await supabase.from("memberships").select("user_id").eq("tenant_id", tenant.id);
    const userIds = (members || []).map(member => member.user_id);
    if (userIds.length === 0) return { skipped: "no_members" };

    const { data: subscriptions } = await supabase.from("push_subscriptions")
      .select("id,endpoint,p256dh,auth_secret,failure_count").in("user_id", userIds);

    const total = Number(order.total || 0);
    return await sendPushToSubscriptions(supabase, subscriptions || [], {
      title: `${tenant.name}｜新訂單 #${order.order_number}`,
      body: `金額 ${total} 元，請到接單頁確認。`,
      url: "/merchant/orders",
      tag: `order-${order.id}`,
    }, env, sender);
  } catch (error) {
    console.error("order_push_failed", JSON.stringify({ message: String(error?.message || error).slice(0, 200) }));
    return { skipped: "error" };
  }
}

async function postWebhook(url, title, message) {
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  if (parsed.protocol !== "https:") return false;
  const isNtfy = parsed.hostname === "ntfy.sh" || parsed.hostname.endsWith(".ntfy.sh");
  const signal = AbortSignal.timeout(SEND_TIMEOUT_MS);
  const response = await withTimeout(fetch(parsed.toString(), isNtfy
    ? { method: "POST", signal, headers: { Title: `=?UTF-8?B?${Buffer.from(title, "utf8").toString("base64")}?=`, Priority: "high", Tags: "warning" }, body: message }
    : {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: `${title}\n${message}`, content: `${title}\n${message}` }),
      }), SEND_TIMEOUT_MS);
  return response.ok;
}

/**
 * Operations alert (order failures, cleanup failures). Always logs; then, at
 * most once per kind per 10 minutes per server instance, sends to
 * ALERT_WEBHOOK_URL (works even when the database is down) and pushes to
 * devices whose signed-in email is listed in OPS_ALERT_EMAILS. Never throws.
 */
export async function sendOpsAlert({ kind, title, message, supabase = null, env = process.env, sender = webpush, now = Date.now() }) {
  console.error("ops_alert", JSON.stringify({ kind, title }));
  const previous = lastAlertAt.get(kind);
  if (previous !== undefined && now - previous < ALERT_THROTTLE_MS) return { throttled: true };
  lastAlertAt.set(kind, now);

  const outcome = { webhook: false, push: null };
  const webhookUrl = String(env?.ALERT_WEBHOOK_URL || "").trim();
  const emails = parseOpsAlertEmails(env);
  // Both channels run at the same time so one slow channel does not delay the other.
  await Promise.all([
    webhookUrl
      ? postWebhook(webhookUrl, title, message).then(ok => { outcome.webhook = ok; }, () => { outcome.webhook = false; })
      : null,
    supabase && emails.length > 0 && getVapidConfig(env)
      ? (async () => {
          const { data: subscriptions } = await supabase.from("push_subscriptions")
            .select("id,endpoint,p256dh,auth_secret,failure_count").in("user_email", emails);
          outcome.push = await sendPushToSubscriptions(supabase, subscriptions || [], {
            title, body: message, url: "/merchant/orders", tag: `ops-${kind}`,
          }, env, sender);
        })().catch(() => { outcome.push = null; })
      : null,
  ]);
  return outcome;
}

/** Test hook: forget throttle state. */
export function resetOpsAlertThrottle() {
  lastAlertAt.clear();
}
