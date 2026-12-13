export type PushSubscriptionRow = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth_secret: string;
  failure_count?: number | null;
};
export type PushPayload = { title: string; body: string; url: string; tag: string };
export type PushSendResult = { sent: number; failed: number; removed: number };
type PushSender = {
  sendNotification(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
    options?: Record<string, unknown>,
  ): Promise<unknown>;
};
// The Supabase client is typed loosely here; routes pass a service-role client.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnySupabase = any;

export function getVapidConfig(env?: NodeJS.ProcessEnv): { publicKey: string; privateKey: string; subject: string } | null;
export function parseOpsAlertEmails(env?: NodeJS.ProcessEnv): string[];
export function sendPushToSubscriptions(
  supabase: AnySupabase,
  subscriptions: PushSubscriptionRow[],
  payload: PushPayload,
  env?: NodeJS.ProcessEnv,
  sender?: PushSender,
): Promise<PushSendResult>;
export function notifyNewOrder(input: {
  supabase: AnySupabase;
  tenantSlug: string;
  order: { id: string; order_number: number | string; total?: number | string | null; status?: string };
  env?: NodeJS.ProcessEnv;
  sender?: PushSender;
}): Promise<PushSendResult | { skipped: string }>;
export function sendOpsAlert(input: {
  kind: string;
  title: string;
  message: string;
  supabase?: AnySupabase | null;
  env?: NodeJS.ProcessEnv;
  sender?: PushSender;
  now?: number;
}): Promise<{ throttled: true } | { webhook: boolean; push: PushSendResult | null }>;
export function resetOpsAlertThrottle(): void;
export const MAX_PUSH_FAILURES: number;
export const NOTIFY_DEADLINE_MS: number;
export function isAllowedPushEndpoint(value: unknown): value is string;
export function settleWithin<T, F = { skipped: "deadline" }>(promise: Promise<T> | T, ms: number, fallback?: F): Promise<T | F>;
