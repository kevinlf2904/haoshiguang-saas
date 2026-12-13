import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const fail = (message: string, status: number) =>
  NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
const statuses = ["pending_review", "active", "rejected", "suspended"] as const;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Platform admin access is decided inside the database functions (platform_admins
// table); this route only forwards the signed-in user's session.
async function context() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return null;
  return supabase;
}

export async function GET(request: NextRequest) {
  const supabase = await context();
  if (!supabase) return fail("請先登入。", 401);
  const requested = request.nextUrl.searchParams.get("status") || "pending_review";
  if (!statuses.includes(requested as typeof statuses[number])) return fail("狀態參數錯誤。", 400);

  const { data, error } = await supabase.rpc("list_tenant_applications", { p_status: requested });
  if (error) {
    if (error.message === "platform_admin_required") return fail("只有平台管理員可以查看申請。", 403);
    return fail("暫時無法讀取申請。", 503);
  }
  return NextResponse.json({ applications: data || [] }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const supabase = await context();
  if (!supabase) return fail("請先登入。", 401);

  let body: { tenantId?: unknown; decision?: unknown; note?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return fail("請確認審核資料格式。", 400);
  }
  if (!body || typeof body.tenantId !== "string" || !uuidPattern.test(body.tenantId)) return fail("店家識別碼格式錯誤。", 400);
  if (body.decision !== "approve" && body.decision !== "reject") return fail("審核結果只能是通過或退回。", 400);
  if (body.note !== undefined && body.note !== null && typeof body.note !== "string") return fail("備註格式錯誤。", 400);

  const { data, error } = await supabase.rpc("review_tenant_application", {
    p_tenant_id: body.tenantId,
    p_decision: body.decision,
    p_note: typeof body.note === "string" ? body.note : null,
  });
  if (error) {
    const messages: Record<string, [string, number]> = {
      platform_admin_required: ["只有平台管理員可以審核。", 403],
      review_note_required: ["退回時請寫原因，店家會看到這段文字。", 400],
      invalid_review_note: ["備註最多 500 字。", 400],
      tenant_not_found: ["找不到這筆申請。", 404],
      tenant_not_pending_review: ["這筆申請已經審核過了。", 409],
    };
    const mapped = messages[error.message];
    if (mapped) return fail(mapped[0], mapped[1]);
    return fail("審核失敗，請稍後再試。", 503);
  }
  return NextResponse.json({ status: data });
}
