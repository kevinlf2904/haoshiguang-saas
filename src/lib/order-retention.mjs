import { createClient } from "@supabase/supabase-js";
import { sendOpsAlert } from "./push-notify.mjs";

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

/**
 * Tells the operator that the daily cleanup did not finish. Uses the
 * webhook and/or ops push devices configured in env; never throws.
 */
export async function notifyOrderRetentionFailure(result, env = process.env, createSupabaseClient = createClient) {
  const supabaseUrl = env?.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = env?.SUPABASE_SERVICE_ROLE_KEY;
  let supabase = null;
  if (supabaseUrl && serviceRoleKey) {
    try {
      supabase = createSupabaseClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
    } catch {
      supabase = null;
    }
  }
  const failedStores = Number(result?.cleanup?.tenants_failed || 0);
  const detail = failedStores > 0
    ? `有 ${failedStores} 間店的資料沒有清理完成`
    : (result?.error || "清理程序沒有完成");
  try {
    return await sendOpsAlert({
      kind: "order_retention_failure",
      title: "好在有食光｜每日資料清理失敗",
      message: `${detail}，請檢查 Netlify 函式紀錄與 Supabase 狀態。`,
      supabase,
      env,
    });
  } catch {
    return null;
  }
}
