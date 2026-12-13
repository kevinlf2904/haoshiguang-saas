import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getVapidConfig, isAllowedPushEndpoint, parseOpsAlertEmails } from "@/lib/push-notify.mjs";

const MAX_DEVICES_PER_USER = 10;

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fail = (message: string, status: number) =>
  NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });

type SubscribeBody = { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } | null };

async function signedInMember() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return { user: null, response: fail("請先登入店家管理帳號。", 401) };
  // Only store members may register devices: the push is about their store's orders.
  const { data: memberships, error: membershipError } = await supabase.from("memberships")
    .select("tenant_id").eq("user_id", user.id).limit(1);
  if (membershipError) return { user: null, response: fail("無法確認店家權限。", 503) };
  if (!memberships || memberships.length === 0) return { user: null, response: fail("沒有店家管理權限。", 403) };
  return { user, response: null };
}

// Only real browser push services are accepted (see isAllowedPushEndpoint).
const validEndpoint = isAllowedPushEndpoint;

export async function GET() {
  const { user, response } = await signedInMember();
  if (response || !user) return response;
  const vapid = getVapidConfig();
  const email = (user.email || "").toLowerCase();
  return NextResponse.json({
    configured: Boolean(vapid),
    publicKey: vapid?.publicKey || null,
    receivesOpsAlerts: Boolean(email) && parseOpsAlertEmails().includes(email),
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const { user, response } = await signedInMember();
  if (response || !user) return response;
  if (!getVapidConfig()) return fail("手機推播尚未設定，請先完成伺服器設定。", 503);

  let body: SubscribeBody;
  try { body = await request.json() as SubscribeBody; } catch { return fail("請確認推播資料格式。", 400); }
  const p256dh = body?.keys?.p256dh;
  const auth = body?.keys?.auth;
  if (!validEndpoint(body?.endpoint) ||
      typeof p256dh !== "string" || p256dh.length < 1 || p256dh.length > 200 ||
      typeof auth !== "string" || auth.length < 1 || auth.length > 100) {
    return fail("推播資料不完整，請重新開啟。", 400);
  }

  const admin = createSupabaseAdminClient();
  const { data: existing, error: countError } = await admin.from("push_subscriptions")
    .select("endpoint").eq("user_id", user.id).limit(MAX_DEVICES_PER_USER + 1);
  if (countError) return fail("無法儲存推播設定，請稍後再試。", 503);
  const alreadyRegistered = (existing || []).some(row => row.endpoint === body.endpoint);
  if (!alreadyRegistered && (existing || []).length >= MAX_DEVICES_PER_USER) {
    return fail(`一個帳號最多 ${MAX_DEVICES_PER_USER} 台裝置開啟推播，請先在不用的裝置關閉。`, 409);
  }
  // One row per device endpoint; a device that signs in as someone else moves to that user.
  const { error } = await admin.from("push_subscriptions").upsert({
    user_id: user.id,
    user_email: user.email ? user.email.toLowerCase().slice(0, 254) : null,
    endpoint: body.endpoint,
    p256dh,
    auth_secret: auth,
    user_agent: (request.headers.get("user-agent") || "").slice(0, 300) || null,
    failure_count: 0,
  }, { onConflict: "endpoint" });
  if (error) return fail("無法儲存推播設定，請稍後再試。", 503);
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return fail("請先登入店家管理帳號。", 401);
  let body: { endpoint?: unknown };
  try { body = await request.json() as { endpoint?: unknown }; } catch { return fail("請確認推播資料格式。", 400); }
  if (!validEndpoint(body?.endpoint)) return fail("推播資料不完整。", 400);
  const admin = createSupabaseAdminClient();
  const { error } = await admin.from("push_subscriptions").delete()
    .eq("endpoint", body.endpoint).eq("user_id", user.id);
  if (error) return fail("無法關閉推播，請稍後再試。", 503);
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
