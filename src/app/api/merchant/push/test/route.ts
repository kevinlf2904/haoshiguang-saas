import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getVapidConfig, sendPushToSubscriptions } from "@/lib/push-notify.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fail = (message: string, status: number) =>
  NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });

// Sends a test notification to the signed-in user's own devices only.
export async function POST() {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return fail("請先登入店家管理帳號。", 401);
  if (!getVapidConfig()) return fail("手機推播尚未設定。", 503);

  const admin = createSupabaseAdminClient();
  const { data: subscriptions, error } = await admin.from("push_subscriptions")
    .select("id,endpoint,p256dh,auth_secret,failure_count").eq("user_id", user.id).limit(20);
  if (error) return fail("無法讀取推播設定。", 503);
  if (!subscriptions || subscriptions.length === 0) return fail("這個帳號還沒有開啟推播的裝置。", 404);

  const result = await sendPushToSubscriptions(admin, subscriptions, {
    title: "好在有食光｜測試通知",
    body: "收到這則通知，代表新訂單會推播到這台裝置。",
    url: "/merchant/orders",
    tag: "push-test",
  });
  return NextResponse.json({ ...result, devices: subscriptions.length }, { headers: { "Cache-Control": "no-store" } });
}
