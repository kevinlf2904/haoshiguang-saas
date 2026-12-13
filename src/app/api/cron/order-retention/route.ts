import { NextRequest, NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/cron-auth.mjs";
import { notifyOrderRetentionFailure, runOrderRetentionCleanup } from "@/lib/order-retention.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const response = (message: string, status: number) =>
  NextResponse.json({ error: message }, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return response("排程維護尚未設定。", 503);
  if (!isAuthorizedCronRequest(request.headers.get("authorization"), cronSecret)) {
    return response("未授權的排程請求。", 401);
  }

  let result: Awaited<ReturnType<typeof runOrderRetentionCleanup>>;
  try {
    result = await runOrderRetentionCleanup(process.env);
  } catch (error) {
    console.error("order_retention_cron_cleanup_threw", JSON.stringify({ message: String(error).slice(0, 200) }));
    result = { ok: false, status: 500, error: "資料保留清理未完成，請檢查維護日誌。" };
  }
  if (!result.ok) {
    await notifyOrderRetentionFailure(result, process.env);
    if (result.cleanup !== undefined) {
      return NextResponse.json({ ok: false, cleanup: result.cleanup }, {
        status: result.status,
        headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
      });
    }
    return response(result.error || "資料保留清理未完成，請檢查維護日誌。", result.status);
  }

  return NextResponse.json({ ok: true, cleanup: result.cleanup }, {
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}
