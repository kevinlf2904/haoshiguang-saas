import test from "node:test";
import assert from "node:assert/strict";
import { runOrderRetentionCleanup } from "../../src/lib/order-retention.mjs";
import netlifyScheduledHandler, { config as netlifyScheduleConfig } from "../../netlify/functions/order-retention.mjs";

test("fails closed with 503 when Supabase server environment is incomplete", async () => {
  assert.deepEqual(await runOrderRetentionCleanup({}), {
    ok: false,
    status: 503,
    error: "排程維護服務尚未設定。",
  });
  assert.deepEqual(
    await runOrderRetentionCleanup({ NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co" }),
    {
      ok: false,
      status: 503,
      error: "排程維護服務尚未設定。",
    },
  );
});

test("returns 200 ok when cleanup RPC succeeds with zero tenant failures", async () => {
  let calledRpc = null;
  const fakeCreateClient = (_url, _key, options) => {
    assert.equal(options.auth.persistSession, false);
    return {
      async rpc(name) {
        calledRpc = name;
        return {
          data: {
            tenants_processed: 1,
            tenants_failed: 0,
            ip_limit_rows_deleted: 4,
            phone_limit_rows_deleted: 4,
            idempotency_rows_deleted: 2,
          },
          error: null,
        };
      },
    };
  };

  const result = await runOrderRetentionCleanup(
    {
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
    },
    fakeCreateClient,
  );

  assert.equal(calledRpc, "cleanup_all_public_order_retention");
  assert.equal(result.ok, true);
  assert.equal(result.status, 200);
  assert.equal(result.cleanup.tenants_processed, 1);
});

test("returns 500 when RPC errors or any tenant cleanup fails", async () => {
  const rpcErrorResult = await runOrderRetentionCleanup(
    {
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
    },
    () => ({ async rpc() { return { data: null, error: { message: "boom" } }; } }),
  );
  assert.equal(rpcErrorResult.ok, false);
  assert.equal(rpcErrorResult.status, 500);

  const partialFailureResult = await runOrderRetentionCleanup(
    {
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
    },
    () => ({
      async rpc() {
        return {
          data: { tenants_processed: 1, tenants_failed: 1 },
          error: null,
        };
      },
    }),
  );
  assert.equal(partialFailureResult.ok, false);
  assert.equal(partialFailureResult.status, 500);
  assert.equal(partialFailureResult.cleanup.tenants_failed, 1);
});

test("Netlify Scheduled Function exports the daily 03:17 UTC schedule and fails closed without env", async () => {
  assert.deepEqual(netlifyScheduleConfig, { schedule: "17 3 * * *" });

  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    await assert.rejects(
      () => netlifyScheduledHandler({ async json() { return { next_run: "2026-12-08T03:17:00Z" }; } }),
      /排程維護服務尚未設定/,
    );
  } finally {
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
  }
});
