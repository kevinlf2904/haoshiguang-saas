import test from "node:test";
import assert from "node:assert/strict";
import {
  getVapidConfig,
  isAllowedPushEndpoint,
  MAX_PUSH_FAILURES,
  sendPushToSubscriptions,
  settleWithin,
  notifyNewOrder,
  parseOpsAlertEmails,
  resetOpsAlertThrottle,
  sendOpsAlert,
} from "../../src/lib/push-notify.mjs";

const env = {
  VAPID_PUBLIC_KEY: "public-key",
  VAPID_PRIVATE_KEY: "private-key",
  VAPID_SUBJECT: "mailto:ops@example.test",
};

/** Minimal chainable stand-in for the Supabase query builder. */
function fakeSupabase(tables) {
  const calls = [];
  const from = table => {
    const state = { table, op: "select", filters: [] };
    const builder = {
      select() { return builder; },
      upsert(row) { state.op = "upsert"; state.row = row; return builder; },
      update(row) { state.op = "update"; state.row = row; return builder; },
      delete() { state.op = "delete"; return builder; },
      eq(column, value) { state.filters.push(["eq", column, value]); return builder; },
      in(column, values) { state.filters.push(["in", column, values]); return builder; },
      maybeSingle() { return Promise.resolve(resolve(true)); },
      then(onFulfilled, onRejected) { return Promise.resolve(resolve(false)).then(onFulfilled, onRejected); },
    };
    function resolve(single) {
      calls.push({ ...state });
      const handler = tables[table];
      const result = handler ? handler(state) : { data: null, error: null };
      return single && Array.isArray(result.data) ? { ...result, data: result.data[0] ?? null } : result;
    }
    return builder;
  };
  return { from, calls };
}

function fakeSender(behaviour = () => ({})) {
  const sent = [];
  return {
    sent,
    async sendNotification(subscription, payload, options) {
      sent.push({ subscription, payload: JSON.parse(payload), options });
      const outcome = behaviour(subscription);
      if (outcome.statusCode) throw Object.assign(new Error("push failed"), { statusCode: outcome.statusCode });
    },
  };
}

const order = { id: "order-1", order_number: 42, total: 230, customer_name: "王小明", customer_phone: "0912345678" };

test("VAPID config needs both keys and a mailto or https subject", () => {
  assert.deepEqual(getVapidConfig(env), { publicKey: "public-key", privateKey: "private-key", subject: "mailto:ops@example.test" });
  assert.equal(getVapidConfig({ ...env, VAPID_SUBJECT: "ops@example.test" }), null);
  assert.equal(getVapidConfig({ ...env, VAPID_PRIVATE_KEY: "" }), null);
});

test("OPS_ALERT_EMAILS is trimmed, lower-cased and de-duplicated", () => {
  assert.deepEqual(parseOpsAlertEmails({ OPS_ALERT_EMAILS: " Owner@Example.test, owner@example.test,not-an-email ,b@x.tw" }),
    ["owner@example.test", "b@x.tw"]);
});

test("new order pushes to every store member device without customer details", async () => {
  const supabase = fakeSupabase({
    order_push_notifications: () => ({ data: [{ order_id: "order-1" }], error: null }),
    tenants: () => ({ data: [{ id: "tenant-1", name: "老張麵店" }], error: null }),
    memberships: () => ({ data: [{ user_id: "u1" }, { user_id: "u2" }], error: null }),
    push_subscriptions: state => state.op === "select"
      ? { data: [
          { id: "s1", endpoint: "https://fcm.googleapis.com/fcm/send/1", p256dh: "k1", auth_secret: "a1", failure_count: 0 },
          { id: "s2", endpoint: "https://fcm.googleapis.com/fcm/send/2", p256dh: "k2", auth_secret: "a2", failure_count: 0 },
        ], error: null }
      : { data: null, error: null },
  });
  const sender = fakeSender(subscription => subscription.endpoint.endsWith("/2") ? { statusCode: 410 } : {});
  const result = await notifyNewOrder({ supabase, tenantSlug: "laozhang", order, env, sender });

  assert.deepEqual(result, { sent: 1, failed: 0, removed: 1 });
  assert.equal(sender.sent.length, 2);
  const payload = sender.sent[0].payload;
  assert.equal(payload.title, "老張麵店｜新訂單 #42");
  assert.equal(payload.url, "/merchant/orders");
  assert.doesNotMatch(JSON.stringify(payload), /王小明|0912345678/);
  const membersQuery = supabase.calls.find(call => call.table === "push_subscriptions" && call.op === "select");
  assert.deepEqual(membersQuery.filters, [["in", "user_id", ["u1", "u2"]]]);
  assert.ok(supabase.calls.some(call => call.table === "push_subscriptions" && call.op === "delete"),
    "expired (410) subscription must be deleted");
});

test("checkout replay of an already-notified order sends nothing", async () => {
  const supabase = fakeSupabase({
    order_push_notifications: () => ({ data: [], error: null }),
  });
  const sender = fakeSender();
  assert.deepEqual(await notifyNewOrder({ supabase, tenantSlug: "laozhang", order, env, sender }), { skipped: "already_notified" });
  assert.equal(sender.sent.length, 0);
});

test("without VAPID keys new-order push is skipped and never throws", async () => {
  const supabase = fakeSupabase({});
  assert.deepEqual(await notifyNewOrder({ supabase, tenantSlug: "laozhang", order, env: {}, sender: fakeSender() }),
    { skipped: "not_configured" });
  assert.equal(supabase.calls.length, 0);
});

test("ops alerts go to the webhook and ops devices, then throttle for 10 minutes", async () => {
  resetOpsAlertThrottle();
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { requests.push({ url, init }); return { ok: true }; };
  try {
    const supabase = fakeSupabase({
      push_subscriptions: state => state.op === "select"
        ? { data: [{ id: "s9", endpoint: "https://fcm.googleapis.com/fcm/send/9", p256dh: "k", auth_secret: "a", failure_count: 0 }], error: null }
        : { data: null, error: null },
    });
    const sender = fakeSender();
    const alertEnv = { ...env, OPS_ALERT_EMAILS: "Ops@Example.test", ALERT_WEBHOOK_URL: "https://hooks.example.test/x" };
    const first = await sendOpsAlert({ kind: "test", title: "好在有食光｜測試", message: "訊息", supabase, env: alertEnv, sender, now: 1_000 });
    assert.equal(first.webhook, true);
    assert.deepEqual(first.push, { sent: 1, failed: 0, removed: 0 });
    assert.equal(requests.length, 1);
    assert.match(requests[0].init.body, /好在有食光｜測試/);
    const opsQuery = supabase.calls.find(call => call.table === "push_subscriptions" && call.op === "select");
    assert.deepEqual(opsQuery.filters, [["in", "user_email", ["ops@example.test"]]]);

    const second = await sendOpsAlert({ kind: "test", title: "x", message: "y", supabase, env: alertEnv, sender, now: 1_000 + 60_000 });
    assert.deepEqual(second, { throttled: true });
    const third = await sendOpsAlert({ kind: "test", title: "x", message: "y", supabase, env: alertEnv, sender, now: 1_000 + 11 * 60_000 });
    assert.equal(third.webhook, true);
  } finally {
    globalThis.fetch = originalFetch;
    resetOpsAlertThrottle();
  }
});

test("ntfy webhook gets plain text with an encoded title, and http webhooks are refused", async () => {
  resetOpsAlertThrottle();
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { requests.push({ url, init }); return { ok: true }; };
  try {
    const ntfy = await sendOpsAlert({ kind: "n", title: "好在有食光｜清理失敗", message: "請檢查", env: { ALERT_WEBHOOK_URL: "https://ntfy.sh/some-topic" } });
    assert.equal(ntfy.webhook, true);
    assert.equal(requests[0].init.body, "請檢查");
    assert.match(requests[0].init.headers.Title, /^=\?UTF-8\?B\?/);
    const insecure = await sendOpsAlert({ kind: "h", title: "t", message: "m", env: { ALERT_WEBHOOK_URL: "http://example.test/hook" } });
    assert.equal(insecure.webhook, false);
    assert.equal(requests.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    resetOpsAlertThrottle();
  }
});

test("only real browser push services are accepted as endpoints", () => {
  assert.equal(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc"), true);
  assert.equal(isAllowedPushEndpoint("https://web.push.apple.com/QAbc"), true);
  assert.equal(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x"), true);
  assert.equal(isAllowedPushEndpoint("https://wns2-par02p.notify.windows.com/w/?token=x"), true);
  assert.equal(isAllowedPushEndpoint("http://fcm.googleapis.com/fcm/send/abc"), false);
  assert.equal(isAllowedPushEndpoint("https://fcm.googleapis.com:8443/x"), false);
  assert.equal(isAllowedPushEndpoint("https://169.254.169.254/latest"), false);
  assert.equal(isAllowedPushEndpoint("https://fcm.googleapis.com.evil.test/x"), false);
});

test("settleWithin returns the fallback when a send hangs, and never rejects", async () => {
  const hung = new Promise(() => {});
  assert.deepEqual(await settleWithin(hung, 20), { skipped: "deadline" });
  assert.deepEqual(await settleWithin(Promise.reject(new Error("x")), 20), { skipped: "deadline" });
  assert.equal(await settleWithin(Promise.resolve(7), 20), 7);
});

test("a replay of an order already past pending sends nothing", async () => {
  const supabase = fakeSupabase({});
  const sender = fakeSender();
  assert.deepEqual(await notifyNewOrder({ supabase, tenantSlug: "laozhang", order: { ...order, status: "accepted" }, env, sender }),
    { skipped: "not_pending" });
  assert.equal(supabase.calls.length, 0);
});

test("endpoints that keep failing or are not push services get removed", async () => {
  const supabase = fakeSupabase({ push_subscriptions: () => ({ data: null, error: null }) });
  const sender = fakeSender(() => ({ statusCode: 500 }));
  const result = await sendPushToSubscriptions(supabase, [
    { id: "a", endpoint: "https://fcm.googleapis.com/fcm/send/a", p256dh: "k", auth_secret: "s", failure_count: MAX_PUSH_FAILURES - 1 },
    { id: "b", endpoint: "https://fcm.googleapis.com/fcm/send/b", p256dh: "k", auth_secret: "s", failure_count: 0 },
    { id: "c", endpoint: "https://internal.example.test/hook", p256dh: "k", auth_secret: "s", failure_count: 0 },
  ], { title: "t", body: "b", url: "/merchant/orders", tag: "x" }, env, sender);
  assert.deepEqual(result, { sent: 0, failed: 2, removed: 2 });
  assert.equal(sender.sent.length, 2, "non push-service endpoint must never be contacted");
  const deleted = supabase.calls.filter(call => call.op === "delete").map(call => call.filters[0][2]).sort();
  assert.deepEqual(deleted, ["a", "c"]);
});
