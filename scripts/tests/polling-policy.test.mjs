import test from "node:test";
import assert from "node:assert/strict";
import {
  ACTIVE_ORDER_STATUSES,
  ACTIVE_ORDERS_LIMIT,
  ALL_ORDERS_LIMIT,
  buildActiveOrdersCutoffIso,
  isTerminalOrderStatus,
  isValidMerchantOrdersScope,
  MERCHANT_ORDERS_POLL_INTERVAL_MS,
  ORDER_TRACKING_POLL_INTERVAL_MS,
  shouldPollDocument,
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
  assert.ok(ACTIVE_ORDERS_LIMIT < ALL_ORDERS_LIMIT);
});
