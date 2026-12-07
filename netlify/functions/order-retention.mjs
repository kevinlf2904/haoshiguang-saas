import { runOrderRetentionCleanup } from "../../src/lib/order-retention.mjs";

/**
 * Netlify Scheduled Function replacing Vercel Cron for daily order-retention
 * cleanup (03:17 UTC = 11:17 Asia/Taipei).
 *
 * Scheduled functions only run automatically on published production deploys.
 * Logs only aggregate counts and never secrets or customer PII.
 */
export default async function handler(request) {
  let nextRun = null;
  try {
    const payload = await request?.json?.();
    if (typeof payload?.next_run === "string") nextRun = payload.next_run;
  } catch {
    // Some local or manual invocations omit a JSON body.
  }

  const result = await runOrderRetentionCleanup(process.env);
  if (!result.ok) {
    console.error("order_retention_scheduled_cleanup_failed", JSON.stringify({
      status: result.status,
      tenants_processed: Number(result.cleanup?.tenants_processed || 0),
      tenants_failed: Number(result.cleanup?.tenants_failed || 0),
      next_run: nextRun,
    }));
    throw new Error(result.error || "Order retention scheduled cleanup failed.");
  }

  console.info("order_retention_scheduled_cleanup_ok", JSON.stringify({
    tenants_processed: Number(result.cleanup?.tenants_processed || 0),
    tenants_failed: Number(result.cleanup?.tenants_failed || 0),
    ip_limit_rows_deleted: Number(result.cleanup?.ip_limit_rows_deleted || 0),
    phone_limit_rows_deleted: Number(result.cleanup?.phone_limit_rows_deleted || 0),
    idempotency_rows_deleted: Number(result.cleanup?.idempotency_rows_deleted || 0),
    next_run: nextRun,
  }));
}

export const config = {
  schedule: "17 3 * * *",
};
