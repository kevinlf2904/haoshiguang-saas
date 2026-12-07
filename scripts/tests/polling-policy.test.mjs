import test from "node:test";
import assert from "node:assert/strict";
import {
  ACTIVE_ORDER_STATUSES,
  ACTIVE_ORDERS_SAFETY_LIMIT,
  ALL_ORDERS_LIMIT,
  buildActiveOrdersCutoffIso,
  isTerminalOrderStatus,
  isValidMerchantOrdersScope,
  MERCHANT_ORDERS_POLL_INTERVAL_MS,
  mergeActiveAndRecentOrders,
  ORDER_TRACKING_POLL_INTERVAL_MS,
  RECENT_TERMINAL_ORDERS_LIMIT,
  shouldPollDocument,
  sliceActiveOrderWindow,
  STOREFRONT_POLL_INTERVAL_MS,
} from "../../src/lib/polling-policy.mjs";

test("identifies terminal order statuses so tracking stops polling", () => {
  assert.equal(isTerminalOrderStatus("completed"), true);
  assert.equal(isTerminalOrderStatus("cancelled"), true);
  for (const active of ACTIVE_ORDER_STATUSES) {
    assert.equal(isTerminalOrderStatus(active), false);
  }
  assert.equal(isTerminalOrderStatus(null), false);
  assert.equal(isTerminalOrderStatus(undefined), false);
});

test("polls only while the browser document is visible", () => {
  assert.equal(shouldPollDocument("visible"), true);
  assert.equal(shouldPollDocument("hidden"), false);
  assert.equal(shouldPollDocument("prerender"), false);
  assert.equal(shouldPollDocument(undefined), false);
});

test("validates merchant orders scope and computes 24-hour active cutoff", () => {
  assert.equal(isValidMerchantOrdersScope("active"), true);
  assert.equal(isValidMerchantOrdersScope("all"), true);
  assert.equal(isValidMerchantOrdersScope("recent"), false);
  assert.equal(isValidMerchantOrdersScope(""), false);
  assert.equal(isValidMerchantOrdersScope(null), false);

  const fixedNow = Date.parse("2026-12-07T08:00:00.000Z");
  assert.equal(buildActiveOrdersCutoffIso(fixedNow), "2026-12-06T08:00:00.000Z");
});

test("uses conservative intervals and bounded query limits to protect free-tier quotas", () => {
  assert.equal(STOREFRONT_POLL_INTERVAL_MS, 90_000);
  assert.equal(ORDER_TRACKING_POLL_INTERVAL_MS, 20_000);
  assert.equal(MERCHANT_ORDERS_POLL_INTERVAL_MS, 30_000);
  assert.ok(RECENT_TERMINAL_ORDERS_LIMIT < ALL_ORDERS_LIMIT);
  assert.ok(ACTIVE_ORDERS_SAFETY_LIMIT >= 100);
});

test("sliceActiveOrderWindow flags truncation only when active orders exceed the safety limit", () => {
  const exactLimit = Array.from({ length: ACTIVE_ORDERS_SAFETY_LIMIT }, (_, i) => ({ id: `o-${i}` }));
  const exactResult = sliceActiveOrderWindow(exactLimit);
  assert.equal(exactResult.truncated, false);
  assert.equal(exactResult.orders.length, ACTIVE_ORDERS_SAFETY_LIMIT);
  assert.equal(exactResult.limit, ACTIVE_ORDERS_SAFETY_LIMIT);

  const overLimit = Array.from({ length: ACTIVE_ORDERS_SAFETY_LIMIT + 1 }, (_, i) => ({ id: `o-${i}` }));
  const overResult = sliceActiveOrderWindow(overLimit);
  assert.equal(overResult.truncated, true);
  assert.equal(overResult.orders.length, ACTIVE_ORDERS_SAFETY_LIMIT);
  assert.equal(overResult.orders[overResult.orders.length - 1].id, `o-${ACTIVE_ORDERS_SAFETY_LIMIT - 1}`);
});

test("mergeActiveAndRecentOrders preserves older active orders even with >50 newer terminal orders", () => {
  const olderPending = { id: "active-old-1", status: "pending", created_at: "2026-12-05T03:00:00.000Z" };
  const olderPreparing = { id: "active-old-2", status: "preparing", created_at: "2026-12-06T04:00:00.000Z" };
  const racingOrderActive = { id: "order-race", status: "ready", created_at: "2026-12-07T07:59:00.000Z" };
  const racingOrderTerminal = { id: "order-race", status: "completed", created_at: "2026-12-07T07:59:00.000Z" };

  const recentTerminals = Array.from({ length: 55 }, (_, index) => ({
    id: `terminal-${String(index).padStart(2, "0")}`,
    status: index % 2 === 0 ? "completed" : "cancelled",
    created_at: new Date(Date.parse("2026-12-07T06:00:00.000Z") + index * 60_000).toISOString(),
  }));

  const merged = mergeActiveAndRecentOrders(
    [racingOrderActive, olderPreparing, olderPending],
    [racingOrderTerminal, ...recentTerminals],
  );

  assert.equal(merged.length, 58);
  assert.ok(merged.some(order => order.id === "active-old-1"));
  assert.ok(merged.some(order => order.id === "active-old-2"));
  assert.equal(merged.filter(order => order.id === "order-race").length, 1);
  assert.equal(merged.find(order => order.id === "order-race")?.status, "ready");
  assert.equal(merged[0].id, "order-race");
  assert.equal(merged[merged.length - 1].id, "active-old-1");
});
