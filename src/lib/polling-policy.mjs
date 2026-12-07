export const STOREFRONT_POLL_INTERVAL_MS = 90_000;
export const ORDER_TRACKING_POLL_INTERVAL_MS = 20_000;
export const MERCHANT_ORDERS_POLL_INTERVAL_MS = 30_000;

export const ACTIVE_ORDER_STATUSES = Object.freeze([
  "pending",
  "accepted",
  "preparing",
  "ready",
]);

export const TERMINAL_ORDER_STATUSES = Object.freeze([
  "completed",
  "cancelled",
]);

export const ACTIVE_ORDERS_WINDOW_MS = 24 * 60 * 60 * 1000;
export const ACTIVE_ORDERS_SAFETY_LIMIT = 500;
export const RECENT_TERMINAL_ORDERS_LIMIT = 50;
export const ALL_ORDERS_LIMIT = 100;

export function isTerminalOrderStatus(status) {
  return status === "completed" || status === "cancelled";
}

export function shouldPollDocument(visibilityState) {
  return visibilityState === "visible";
}

export function isValidMerchantOrdersScope(scope) {
  return scope === "active" || scope === "all";
}

export function buildActiveOrdersCutoffIso(nowMs = Date.now()) {
  return new Date(nowMs - ACTIVE_ORDERS_WINDOW_MS).toISOString();
}

/**
 * Detect whether the active-order safety query (fetched with `limit + 1`)
 * exceeded `limit` rows so callers can surface an explicit truncation alert
 * instead of silently hiding older active work.
 */
export function sliceActiveOrderWindow(rows = [], limit = ACTIVE_ORDERS_SAFETY_LIMIT) {
  const truncated = rows.length > limit;
  return {
    orders: truncated ? rows.slice(0, limit) : rows,
    truncated,
    limit,
  };
}

/**
 * Merge active (non-terminal) orders (up to ACTIVE_ORDERS_SAFETY_LIMIT, with
 * explicit truncation reporting via sliceActiveOrderWindow) and bounded recent
 * terminal orders so recent completed/cancelled orders cannot crowd out active
 * kitchen work.
 */
export function mergeActiveAndRecentOrders(activeOrders = [], recentTerminalOrders = []) {
  const merged = new Map();
  for (const order of activeOrders) {
    if (order && typeof order.id === "string" && !merged.has(order.id)) {
      merged.set(order.id, order);
    }
  }
  for (const order of recentTerminalOrders) {
    if (order && typeof order.id === "string" && !merged.has(order.id)) {
      merged.set(order.id, order);
    }
  }
  return Array.from(merged.values()).sort((a, b) => {
    const timeA = Date.parse(a.created_at || "") || 0;
    const timeB = Date.parse(b.created_at || "") || 0;
    if (timeB !== timeA) return timeB - timeA;
    return String(b.id).localeCompare(String(a.id));
  });
}
