import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isMissingColumnError, TENANT_INTRO_DEFAULTS } from "@/lib/tenant-intro-columns";

export const runtime = "nodejs";

const fail = (message: string, status: number) =>
  NextResponse.json({ error: message }, { status });
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LEGACY_PROFILE_COLUMNS = "id,name,slug,phone,address";
const PROFILE_COLUMNS = "id,name,slug,phone,address,area_label,tagline";
const AREA_LABEL_MAX = 30;
const TAGLINE_MAX = 120;

// Optional storefront copy: absent keeps the stored value, blank clears it.
function optionalText(value: unknown, max: number): { ok: true; value: string | null | undefined } | { ok: false } {
  if (value === undefined) return { ok: true, value: undefined };
  if (typeof value !== "string") return { ok: false };
  const trimmed = value.trim();
  if (trimmed.length > max) return { ok: false };
  return { ok: true, value: trimmed || null };
}

async function authenticatedContext() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) {
    return { supabase: null, userId: null, response: fail("請先登入店家管理帳號。", 401) };
  }
  return { supabase, userId: user.id, response: null };
}

async function membershipRole(
  supabase: NonNullable<Awaited<ReturnType<typeof authenticatedContext>>["supabase"]>,
  userId: string,
  tenantId: string,
) {
  const { data, error } = await supabase.from("memberships").select("role")
    .eq("tenant_id", tenantId).eq("user_id", userId).maybeSingle();
  if (error) return { role: null, error: true };
  return { role: data?.role || null, error: false };
}

export async function GET(request: NextRequest) {
  const { supabase, userId, response } = await authenticatedContext();
  if (response) return response;
  if (!supabase || !userId) return fail("請先登入店家管理帳號。", 401);

  const tenantId = request.nextUrl.searchParams.get("tenantId") || "";
  if (!uuidPattern.test(tenantId)) return fail("店家識別碼格式錯誤。", 400);

  const membership = await membershipRole(supabase, userId, tenantId);
  if (membership.error) return fail("無法讀取店家權限。", 503);
  if (!membership.role) return fail("沒有這間店的查看權限。", 403);

  let { data, error } = await supabase.from("tenants")
    .select(PROFILE_COLUMNS)
    .eq("id", tenantId).maybeSingle();
  let introAvailable = true;
  if (error && isMissingColumnError(error)) {
    introAvailable = false;
    ({ data, error } = await supabase.from("tenants")
      .select(LEGACY_PROFILE_COLUMNS).eq("id", tenantId).maybeSingle());
  }
  if (error) return fail("無法讀取店家資料。", 503);
  if (!data) return fail("找不到店家。", 404);

  return NextResponse.json({
    profile: introAvailable ? data : { ...TENANT_INTRO_DEFAULTS, ...data },
    introAvailable,
    canManage: membership.role === "owner" || membership.role === "manager",
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: NextRequest) {
  const { supabase, userId, response } = await authenticatedContext();
  if (response) return response;
  if (!supabase || !userId) return fail("請先登入店家管理帳號。", 401);

  let body: { tenantId?: unknown; name?: unknown; phone?: unknown; address?: unknown; areaLabel?: unknown; tagline?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return fail("請確認店家資料格式。", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      typeof body.tenantId !== "string" || !uuidPattern.test(body.tenantId)) {
    return fail("店家識別碼格式錯誤。", 400);
  }
  if (typeof body.name !== "string" || body.name.trim().length < 1 || body.name.trim().length > 80) {
    return fail("店家名稱需為 1 至 80 個字。", 400);
  }
  if (typeof body.phone !== "string" || body.phone.trim().length > 30) {
    return fail("聯絡電話不可超過 30 個字。", 400);
  }
  if (typeof body.address !== "string" || body.address.trim().length > 200) {
    return fail("店家地址不可超過 200 個字。", 400);
  }
  const areaLabel = optionalText(body.areaLabel, AREA_LABEL_MAX);
  if (!areaLabel.ok) return fail("所在地區不可超過 " + AREA_LABEL_MAX + " 個字。", 400);
  const tagline = optionalText(body.tagline, TAGLINE_MAX);
  if (!tagline.ok) return fail("店家介紹不可超過 " + TAGLINE_MAX + " 個字。", 400);

  const membership = await membershipRole(supabase, userId, body.tenantId);
  if (membership.error) return fail("無法驗證店家權限。", 503);
  if (membership.role !== "owner" && membership.role !== "manager") {
    return fail("只有店家負責人或管理者可以修改店家資料。", 403);
  }

  // The database RLS policy is the final authorization boundary; the API role
  // check provides a clear error but cannot grant access across tenants.
  const updates: { name: string; phone: string | null; address: string | null; area_label?: string | null; tagline?: string | null } = {
    name: body.name.trim(),
    phone: body.phone.trim() || null,
    address: body.address.trim() || null,
  };
  if (areaLabel.value !== undefined) updates.area_label = areaLabel.value;
  if (tagline.value !== undefined) updates.tagline = tagline.value;
  let { data, error } = await supabase.from("tenants").update(updates)
    .eq("id", body.tenantId).select(PROFILE_COLUMNS).maybeSingle();
  if (error && isMissingColumnError(error)) {
    // Intro columns are not migrated yet: still save the original fields, and
    // only report failure when the merchant actually tried to set intro copy.
    const { area_label: wantedArea, tagline: wantedTagline, ...legacyUpdates } = updates;
    ({ data, error } = await supabase.from("tenants").update(legacyUpdates)
      .eq("id", body.tenantId).select(LEGACY_PROFILE_COLUMNS).maybeSingle());
    if (!error && data && (wantedArea || wantedTagline)) {
      return fail("店名、電話與地址已儲存；所在地區與店家介紹要等資料庫更新後才能儲存。", 503);
    }
    if (!error && data) return NextResponse.json({ profile: { ...TENANT_INTRO_DEFAULTS, ...data } });
  }

  if (error) return fail("儲存店家資料失敗，請確認資料庫 Migration。", 503);
  if (!data) return fail("找不到店家或沒有修改權限。", 403);
  return NextResponse.json({ profile: data });
}
