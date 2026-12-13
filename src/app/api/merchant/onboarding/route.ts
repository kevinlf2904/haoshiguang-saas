import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isValidStoreSlug, normalizeStoreSlug } from "@/lib/auth-redirect.mjs";

export const runtime = "nodejs";

const fail = (message: string, status: number) =>
  NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });

// Database error codes from create_tenant_application mapped to plain messages.
const applicationErrors: Record<string, [string, number]> = {
  email_not_confirmed: ["請先到信箱點驗證連結，再填寫店家資料。", 403],
  tenant_limit_reached: ["每個帳號目前只能開一間店。", 409],
  tenant_application_rate_limited: ["今天送出的申請太多次，請明天再試。", 429],
  store_slug_unavailable: ["這個店家網址已被使用或保留，請換一個。", 409],
  invalid_store_slug: ["店家網址只能用小寫英文、數字和連字號，長度 3 到 50 字。", 400],
  invalid_store_name: ["店名需為 1 到 60 個字。", 400],
  invalid_store_phone: ["請填寫正確的聯絡電話。", 400],
  invalid_store_address: ["地址需為 4 到 200 個字。", 400],
};

async function context() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return { supabase: null, user: null };
  return { supabase, user };
}

export async function GET(request: NextRequest) {
  const { supabase, user } = await context();
  if (!supabase || !user) return fail("請先登入。", 401);

  const slug = request.nextUrl.searchParams.get("slug");
  if (slug !== null) {
    const normalized = normalizeStoreSlug(slug);
    if (!isValidStoreSlug(normalized)) return NextResponse.json({ slug: normalized, availability: "invalid" });
    const { data, error } = await supabase.rpc("check_tenant_slug", { p_slug: normalized });
    if (error) return fail("暫時無法檢查店家網址。", 503);
    return NextResponse.json({ slug: normalized, availability: data }, { headers: { "Cache-Control": "no-store" } });
  }

  const { data, error } = await supabase.rpc("list_my_tenant_applications");
  if (error) return fail("暫時無法讀取你的店家資料。", 503);
  return NextResponse.json({
    email: user.email || "",
    emailConfirmed: Boolean(user.email_confirmed_at),
    stores: data || [],
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const { supabase, user } = await context();
  if (!supabase || !user) return fail("請先登入。", 401);

  let body: { name?: unknown; slug?: unknown; phone?: unknown; address?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return fail("請確認店家資料格式。", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail("請確認店家資料格式。", 400);
  const { name, slug, phone, address } = body;
  if (typeof name !== "string" || typeof slug !== "string" || typeof phone !== "string" || typeof address !== "string") {
    return fail("請填寫所有欄位。", 400);
  }
  if (!isValidStoreSlug(slug)) return fail(applicationErrors.invalid_store_slug[0], 400);

  const { data, error } = await supabase.rpc("create_tenant_application", {
    p_name: name,
    p_slug: normalizeStoreSlug(slug),
    p_phone: phone,
    p_address: address,
  });
  if (error) {
    const mapped = applicationErrors[error.message];
    if (mapped) return fail(mapped[0], mapped[1]);
    return fail("送出申請失敗，請稍後再試。", 503);
  }
  return NextResponse.json({ tenantId: data }, { status: 201 });
}
