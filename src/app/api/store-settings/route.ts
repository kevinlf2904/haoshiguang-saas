import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isMissingColumnError, TENANT_INTRO_DEFAULTS } from "@/lib/tenant-intro-columns";
import { compareModifierAssignments } from "@/lib/storefront-display.mjs";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const slug = request.nextUrl.searchParams.get("slug");
  if (!slug || !/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(slug)) {
    return NextResponse.json({ error: "店家網址格式不正確。" }, { status: 400 });
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return NextResponse.json({ error: "店家資訊暫時無法讀取。" }, { status: 503 });
  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  // All public storefront data is read through anon access and tenant-scoped RLS.
  type PublicTenant = {
    id: string; name: string; slug: string; phone: string | null; address: string | null; is_active: boolean;
    area_label: string | null; tagline: string | null;
  };
  const withIntro = await supabase.from("tenants")
    .select("id,name,slug,phone,address,is_active,area_label,tagline").eq("slug", slug).maybeSingle();
  let tenant: PublicTenant | null = withIntro.data;
  let tenantError = withIntro.error;
  if (tenantError && isMissingColumnError(tenantError)) {
    // Code can deploy before the intro-columns migration; keep the storefront up.
    const legacy = await supabase.from("tenants")
      .select("id,name,slug,phone,address,is_active").eq("slug", slug).maybeSingle();
    tenant = legacy.data ? { ...TENANT_INTRO_DEFAULTS, ...legacy.data } : null;
    tenantError = legacy.error;
  }
  if (tenantError || !tenant || !tenant.is_active) {
    return NextResponse.json({ error: "找不到這間店。" }, { status: 404 });
  }

  const [{ data: settings, error: settingsError }, { data: categories, error: categoriesError }] = await Promise.all([
    supabase.from("store_settings").select("is_accepting_orders,prep_time_minutes,weekly_hours,closed_dates")
      .eq("tenant_id", tenant.id).maybeSingle(),
    supabase.from("categories").select("id,name,sort_order,is_active")
      .eq("tenant_id", tenant.id).eq("is_active", true).order("sort_order").order("name"),
  ]);
  if (settingsError || categoriesError) {
    return NextResponse.json({ error: "店家資訊暫時無法讀取。" }, { status: 503 });
  }

  const activeCategoryIds = (categories || []).map(category => category.id);
  let products: { id: string; category_id: string; name: string; description: string; price: number; is_available: boolean; sort_order: number }[] = [];
  if (activeCategoryIds.length) {
    const { data, error } = await supabase.from("products")
      .select("id,category_id,name,description,price,is_available,sort_order")
      .eq("tenant_id", tenant.id).eq("is_available", true)
      .in("category_id", activeCategoryIds).order("sort_order").order("name");
    if (error) return NextResponse.json({ error: "菜單暫時無法讀取。" }, { status: 503 });
    products = data || [];
  }

  const productIds = products.map(product => product.id);
  const modifierGroupsByProduct: Record<string, {
    id: string; name: string; selection_type: "single" | "multiple"; is_required: boolean;
    min_selections: number; max_selections: number; sort_order: number;
    options: { id: string; name: string; price_delta: number; sort_order: number }[];
  }[]> = {};

  if (productIds.length) {
    const [{ data: groups, error: groupError }, { data: options, error: optionError },
      { data: assignments, error: assignmentError }] = await Promise.all([
      supabase.from("modifier_groups")
        .select("id,name,selection_type,is_required,min_selections,max_selections,sort_order")
        .eq("tenant_id", tenant.id).eq("is_active", true).order("sort_order"),
      supabase.from("modifier_options")
        .select("id,group_id,name,price_delta,sort_order")
        .eq("tenant_id", tenant.id).eq("is_available", true).order("sort_order"),
      supabase.from("product_modifier_groups")
        .select("product_id,group_id,sort_order")
        .eq("tenant_id", tenant.id).eq("is_active", true).in("product_id", productIds).order("sort_order"),
    ]);
    if (groupError || optionError || assignmentError) {
      return NextResponse.json({ error: "商品規格暫時無法讀取。" }, { status: 503 });
    }
    const groupRows = groups || [];
    const optionRows = options || [];
    const groupById = new Map(groupRows.map(group => [group.id, group]));
    const orderedAssignments = [...(assignments || [])]
      .sort((a, b) => compareModifierAssignments(a, b, groupById));
    for (const assignment of orderedAssignments) {
      const group = groupById.get(assignment.group_id);
      if (!group) continue;
      const optionsForGroup = optionRows.filter(option => option.group_id === group.id);
      const target = modifierGroupsByProduct[assignment.product_id] || [];
      target.push({ ...group, options: optionsForGroup });
      modifierGroupsByProduct[assignment.product_id] = target;
    }
  }

  return NextResponse.json({
    tenant: {
      id: tenant.id, name: tenant.name, slug: tenant.slug, phone: tenant.phone, address: tenant.address,
      area_label: tenant.area_label ?? null,
      tagline: tenant.tagline ?? null,
    },
    settings: settings || { is_accepting_orders: true, prep_time_minutes: 20, weekly_hours: {}, closed_dates: [] },
    categories: categories || [],
    products,
    modifierGroupsByProduct,
  }, { headers: { "Cache-Control": "no-store" } });
}
