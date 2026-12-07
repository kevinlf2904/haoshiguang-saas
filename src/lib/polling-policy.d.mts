export declare const STOREFRONT_POLL_INTERVAL_MS: number;
export declare const ORDER_TRACKING_POLL_INTERVAL_MS: number;
export declare const MERCHANT_ORDERS_POLL_INTERVAL_MS: number;
export declare const ACTIVE_ORDER_STATUSES: readonly string[];
export declare const TERMINAL_ORDER_STATUSES: readonly string[];
export declare const ACTIVE_ORDERS_WINDOW_MS: number;
export declare const ACTIVE_ORDERS_SAFETY_LIMIT: number;
export declare const RECENT_TERMINAL_ORDERS_LIMIT: number;
export declare const ALL_ORDERS_LIMIT: number;

export type MerchantOrdersScope = "active" | "all";

export function isTerminalOrderStatus(status: string | null | undefined): boolean;
export function shouldPollDocument(visibilityState: string | null | undefined): boolean;
export function isValidMerchantOrdersScope(scope: string | null | undefined): scope is MerchantOrdersScope;
export function buildActiveOrdersCutoffIso(nowMs?: number): string;
export function sliceActiveOrderWindow<T>(
  rows?: readonly T[],
  limit?: number,
): { orders: T[]; truncated: boolean; limit: number };
export function mergeActiveAndRecentOrders<T extends { id: string; created_at?: string }>(
  activeOrders?: readonly T[],
  recentTerminalOrders?: readonly T[],
): T[];
