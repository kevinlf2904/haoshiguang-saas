export type OrderRetentionCleanupResult =
  | {
      ok: true;
      status: 200;
      cleanup: unknown;
    }
  | {
      ok: false;
      status: 500 | 503;
      error?: string;
      cleanup?: unknown;
    };

export function runOrderRetentionCleanup(
  env?: NodeJS.ProcessEnv,
): Promise<OrderRetentionCleanupResult>;

export function notifyOrderRetentionFailure(
  result: OrderRetentionCleanupResult | { ok: false; status: number; error?: string; cleanup?: unknown },
  env?: NodeJS.ProcessEnv,
): Promise<unknown>;
