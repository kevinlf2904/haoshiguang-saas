import { createClient } from "@supabase/supabase-js";

/**
 * Shared server-side retention cleanup runner used by both the Next.js cron
 * route (/api/cron/order-retention) and the Netlify Scheduled Function.
 *
 * Intentionally avoids importing Next.js or `server-only` so standalone
 * Netlify Functions bundled with esbuild can execute the exact same logic.
 */
export async function runOrderRetentionCleanup(
  env = process.env,
  createSupabaseClient = createClient,
) {
  const supabaseUrl = env?.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = env?.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    return {
      ok: false,
      status: 503,
      error: "排程維護服務尚未設定。",
    };
  }

  const supabase = createSupabaseClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.rpc("cleanup_all_public_order_retention");
  if (error) {
    return {
      ok: false,
      status: 500,
      error: "資料保留清理未完成，請檢查維護日誌。",
    };
  }

  if (Number(data?.tenants_failed || 0) > 0) {
    return {
      ok: false,
      status: 500,
      cleanup: data,
    };
  }

  return {
    ok: true,
    status: 200,
    cleanup: data,
  };
}
