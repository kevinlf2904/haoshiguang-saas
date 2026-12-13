import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { liveMemberships } from "@/lib/merchant-tenants";

export const runtime = "nodejs";

const fail = (message: string, status: number) => NextResponse.json({ error: message }, { status });
type GroupUpdates = { name?: string; is_active?: boolean };
type OptionUpdates = { name?: string; price_delta?: number; is_available?: boolean };
const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

async function context() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return { supabase: null, userId: null, response: fail("請先登入店家管理帳號。", 401) };
  return { supabase, userId: user.id, response: null };
}

async function canManage(supabase: NonNullable<Awaited<ReturnType<typeof context>>["supabase"]>, userId: string, tenantId: string) {
  const { data, error } = await supabase.from("memberships")
    .select("role").eq("tenant_id", tenantId).eq("user_id", userId).maybeSingle();
  return !error && (data?.role === "owner" || data?.role === "manager");
}

export async function GET(request: NextRequest) {
  const { supabase, userId, response } = await context();
  if (response || !supabase || !userId) return response ?? fail("請先登入店家管理帳號。", 401);

  const { data: membershipsRows, error: membershipError } = await supabase
    .from("memberships").select("tenant_id,role,tenants(id,name,slug,status)").eq("user_id", userId);
  if (membershipError) return fail("無法讀取店家權限。", 403);
  const memberships = liveMemberships(membershipsRows);

  const tenantId = request.nextUrl.searchParams.get("tenantId");
  if (!tenantId) return NextResponse.json({ memberships: memberships || [] }, { headers: { "Cache-Control": "no-store" } });
  if (!uuid(tenantId) || !(memberships || []).some(row => row.tenant_id === tenantId)) {
    return fail("沒有這間店的管理權限。", 403);
  }

  const [{ data: groups, error: groupError }, { data: options, error: optionError },
    { data: assignments, error: assignmentError }, { data: products, error: productError }] = await Promise.all([
    supabase.from("modifier_groups")
      .select("id,name,selection_type,is_required,min_selections,max_selections,sort_order,is_active")
      .eq("tenant_id", tenantId).order("sort_order").order("name"),
    supabase.from("modifier_options")
      .select("id,group_id,name,price_delta,sort_order,is_available")
      .eq("tenant_id", tenantId).order("sort_order").order("name"),
    supabase.from("product_modifier_groups")
      .select("product_id,group_id,sort_order,is_active").eq("tenant_id", tenantId),
    supabase.from("products")
      .select("id,name,price,is_available,category_id").eq("tenant_id", tenantId)
      .order("sort_order").order("name"),
  ]);
  if (groupError || optionError || assignmentError || productError) {
    return fail("無法讀取商品規格資料，請確認資料庫 migration 已套用。", 503);
  }

  const optionRows = options || [];
  const assignmentRows = assignments || [];
  const enrichedGroups = (groups || []).map(group => ({
    ...group,
    options: optionRows.filter(option => option.group_id === group.id),
    productIds: assignmentRows.filter(row => row.group_id === group.id && row.is_active).map(row => row.product_id),
  }));
  const role = (memberships || []).find(row => row.tenant_id === tenantId)?.role;
  return NextResponse.json({
    memberships: memberships || [],
    groups: enrichedGroups,
    products: products || [],
    canManage: role === "owner" || role === "manager",
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const { supabase, userId, response } = await context();
  if (response || !supabase || !userId) return response ?? fail("請先登入店家管理帳號。", 401);

  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; }
  catch { return fail("請確認送出的資料格式。", 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail("請確認送出的資料格式。", 400);
  const tenantId = body.tenantId;
  if (!uuid(tenantId)) return fail("店家識別碼格式錯誤。", 400);
  if (!(await canManage(supabase, userId, tenantId))) return fail("只有店家負責人或管理者可以修改商品規格。", 403);

  if (body.action === "group") {
    if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 60) return fail("規格群組名稱需為 1 至 60 個字。", 400);
    if (body.selectionType !== "single" && body.selectionType !== "multiple") return fail("請選擇單選或多選。", 400);
    if (typeof body.isRequired !== "boolean") return fail("必選設定格式錯誤。", 400);
    const max = body.selectionType === "single" ? 1 : Number(body.maxSelections);
    const min = body.isRequired ? Number(body.minSelections ?? 1) : 0;
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max < 1 || max > 20 || min > max || (body.isRequired && min < 1)) {
      return fail("請確認最少與最多選取數量。", 400);
    }
    const { data, error } = await supabase.from("modifier_groups").insert({
      tenant_id: tenantId, name: body.name.trim(), selection_type: body.selectionType,
      is_required: body.isRequired, min_selections: min, max_selections: max,
      sort_order: typeof body.sortOrder === "number" && Number.isInteger(body.sortOrder) ? body.sortOrder : 0,
    }).select("id,name,selection_type,is_required,min_selections,max_selections,sort_order,is_active").single();
    if (error) return fail(error.code === "23505" ? "新增規格群組失敗，請確認名稱與設定。" : "新增規格群組失敗。", 400);
    return NextResponse.json({ group: data }, { status: 201 });
  }

  if (body.action === "option") {
    if (!uuid(body.groupId)) return fail("規格群組識別碼格式錯誤。", 400);
    if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 60) return fail("選項名稱需為 1 至 60 個字。", 400);
    if (!Number.isSafeInteger(body.priceDelta) || Number(body.priceDelta) < -10000000 || Number(body.priceDelta) > 10000000) return fail("加價需為 -10,000,000 至 10,000,000 的整數。", 400);
    const { data: group } = await supabase.from("modifier_groups").select("id")
      .eq("id", body.groupId).eq("tenant_id", tenantId).maybeSingle();
    if (!group) return fail("找不到規格群組。", 404);
    const { data, error } = await supabase.from("modifier_options").insert({
      tenant_id: tenantId, group_id: body.groupId, name: body.name.trim(),
      price_delta: Number(body.priceDelta), sort_order: typeof body.sortOrder === "number" && Number.isInteger(body.sortOrder) ? body.sortOrder : 0,
    }).select("id,group_id,name,price_delta,sort_order,is_available").single();
    if (error) return fail("新增規格選項失敗。", 400);
    return NextResponse.json({ option: data }, { status: 201 });
  }

  if (body.action === "assignment") {
    if (!uuid(body.productId) || !uuid(body.groupId) || typeof body.isActive !== "boolean") {
      return fail("商品規格關聯資料格式錯誤。", 400);
    }
    const [{ data: product }, { data: group }] = await Promise.all([
      supabase.from("products").select("id").eq("id", body.productId).eq("tenant_id", tenantId).maybeSingle(),
      supabase.from("modifier_groups").select("id").eq("id", body.groupId).eq("tenant_id", tenantId).maybeSingle(),
    ]);
    if (!product || !group) return fail("商品或規格群組不存在。", 404);
    const { data, error } = await supabase.from("product_modifier_groups").upsert({
      tenant_id: tenantId, product_id: body.productId, group_id: body.groupId,
      is_active: body.isActive,
    }, { onConflict: "product_id,group_id" })
      .select("product_id,group_id,is_active").single();
    if (error) return fail("更新商品規格關聯失敗。", 400);
    return NextResponse.json({ assignment: data });
  }

  return fail("不支援的操作。", 400);
}

export async function PATCH(request: NextRequest) {
  const { supabase, userId, response } = await context();
  if (response || !supabase || !userId) return response ?? fail("請先登入店家管理帳號。", 401);

  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; }
  catch { return fail("請確認送出的資料格式。", 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail("請確認送出的資料格式。", 400);
  const tenantId = body.tenantId;
  if (!uuid(tenantId)) return fail("店家識別碼格式錯誤。", 400);
  if (!(await canManage(supabase, userId, tenantId))) return fail("只有店家負責人或管理者可以修改商品規格。", 403);

  if (body.action === "group") {
    if (!uuid(body.id)) return fail("規格群組識別碼格式錯誤。", 400);
    const updates: GroupUpdates = {};
    if (body.name !== undefined) {
      if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 60) return fail("規格群組名稱需為 1 至 60 個字。", 400);
      updates.name = body.name.trim();
    }
    if (body.isActive !== undefined) {
      if (typeof body.isActive !== "boolean") return fail("規格群組狀態格式錯誤。", 400);
      updates.is_active = body.isActive;
    }
    if (!Object.keys(updates).length) return fail("沒有可更新的欄位。", 400);
    const { data, error } = await supabase.from("modifier_groups").update(updates)
      .eq("id", body.id).eq("tenant_id", tenantId)
      .select("id,name,selection_type,is_required,min_selections,max_selections,sort_order,is_active").maybeSingle();
    if (error) return fail("更新規格群組失敗。", 400);
    if (!data) return fail("找不到規格群組。", 404);
    return NextResponse.json({ group: data });
  }

  if (body.action === "option") {
    if (!uuid(body.id)) return fail("規格選項識別碼格式錯誤。", 400);
    const updates: OptionUpdates = {};
    if (body.name !== undefined) {
      if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 60) return fail("選項名稱需為 1 至 60 個字。", 400);
      updates.name = body.name.trim();
    }
    if (body.priceDelta !== undefined) {
      if (!Number.isSafeInteger(body.priceDelta) || Number(body.priceDelta) < -10000000 || Number(body.priceDelta) > 10000000) return fail("加價格式錯誤。", 400);
      updates.price_delta = Number(body.priceDelta);
    }
    if (body.isAvailable !== undefined) {
      if (typeof body.isAvailable !== "boolean") return fail("選項狀態格式錯誤。", 400);
      updates.is_available = body.isAvailable;
    }
    if (!Object.keys(updates).length) return fail("沒有可更新的欄位。", 400);
    const { data, error } = await supabase.from("modifier_options").update(updates)
      .eq("id", body.id).eq("tenant_id", tenantId)
      .select("id,group_id,name,price_delta,sort_order,is_available").maybeSingle();
    if (error) return fail("更新規格選項失敗。", 400);
    if (!data) return fail("找不到規格選項。", 404);
    return NextResponse.json({ option: data });
  }

  return fail("不支援的更新操作。", 400);
}
