import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getTrustedClientIp } from "../../../lib/trusted-client-ip.mjs";
import { normalizePhoneNumber } from "../../../lib/phone-normalization.mjs";
import { deriveTrackingToken, hashTrackingToken, loadTrackingKeyRing } from "../../../lib/order-tracking-crypto.mjs";
import { NOTIFY_DEADLINE_MS, notifyNewOrder, sendOpsAlert, settleWithin } from "../../../lib/push-notify.mjs";

export const runtime = "nodejs";

type CheckoutSelection = { groupId?: unknown; optionIds?: unknown };
type CheckoutItem = {
  productId?: unknown;
  name?: unknown;
  category?: unknown;
  quantity?: unknown;
  selections?: unknown;
};
type CheckoutBody = {
  storeSlug?: unknown;
  customerName?: unknown;
  customerPhone?: unknown;
  fulfillment?: unknown;
  tableLabel?: unknown;
  note?: unknown;
  items?: unknown;
};

const json = (message: string, status: number) => NextResponse.json({ error: message }, { status });

// Unexpected server-side failures (not customer input errors) alert the operator.
// The alert names the store and a short reason only, never customer details.
async function alertOrderFailure(
  reason: string,
  storeSlug: string,
  supabase: Parameters<typeof sendOpsAlert>[0]["supabase"] = null,
) {
  // Capped so an alert can never hold the customer's response for long.
  await settleWithin(sendOpsAlert({
    kind: `order_failure:${reason}`,
    title: "好在有食光｜下單失敗",
    message: `店家 ${storeSlug} 有顧客下單失敗（${reason}），請盡快檢查。`,
    supabase,
  }), NOTIFY_DEADLINE_MS);
}
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function keyedHash(value: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function POST(request: NextRequest) {
  let body: CheckoutBody;
  try { body = await request.json() as CheckoutBody; }
  catch { return json("請確認訂單資料格式。", 400); }

  if (!body || typeof body !== "object" || Array.isArray(body)) return json("請確認訂單資料格式。", 400);
  if (typeof body.storeSlug !== "string" || !/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(body.storeSlug)) {
    return json("店家網址格式不正確。", 400);
  }
  if (typeof body.customerName !== "string" || body.customerName.trim().length < 1 || body.customerName.trim().length > 60) {
    return json("請填寫正確的稱呼。", 400);
  }
  if (typeof body.customerPhone !== "string") return json("請填寫正確的聯絡電話。", 400);
  const normalizedPhone = normalizePhoneNumber(body.customerPhone);
  if (normalizedPhone.length < 8 || normalizedPhone.length > 15) return json("請填寫正確的聯絡電話。", 400);
  if (body.fulfillment !== "takeaway" && body.fulfillment !== "dine_in") return json("請選擇取餐方式。", 400);
  if (body.fulfillment === "dine_in" &&
      (typeof body.tableLabel !== "string" || !body.tableLabel.trim() || body.tableLabel.trim().length > 20)) {
    return json("內用請填寫桌號。", 400);
  }
  if (body.tableLabel !== undefined && typeof body.tableLabel !== "string") return json("桌號格式錯誤。", 400);
  if (body.note !== undefined && typeof body.note !== "string") return json("備註格式錯誤。", 400);
  if (typeof body.note === "string" && body.note.length > 500) return json("備註不可超過 500 字。", 400);
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 30) {
    return json("訂單至少需要一項餐點，最多 30 項。", 400);
  }

  const items: {
    product_id?: string;
    product_name?: string;
    category_name?: string;
    quantity: number;
    selections: { group_id: string; option_ids: string[] }[];
  }[] = [];
  for (const raw of body.items as CheckoutItem[]) {
    if (!raw || typeof raw !== "object" || !Number.isInteger(raw.quantity) ||
        Number(raw.quantity) < 1 || Number(raw.quantity) > 99) {
      return json("餐點資料有誤，請重新確認購物車。", 400);
    }
    const item: typeof items[number] = {
      quantity: Number(raw.quantity),
      selections: [],
    };
    if (typeof raw.productId === "string") {
      if (!uuidPattern.test(raw.productId)) return json("商品識別碼格式錯誤，請重新整理菜單。", 400);
      item.product_id = raw.productId;
    } else {
      // Legacy payload compatibility for clients still sending product/category names.
      if (typeof raw.name !== "string" || !raw.name.trim() || raw.name.trim().length > 100 ||
          typeof raw.category !== "string" || !raw.category.trim() || raw.category.trim().length > 50) {
        return json("餐點資料有誤，請重新確認購物車。", 400);
      }
      item.product_name = raw.name.trim();
      item.category_name = raw.category.trim();
    }
    if (raw.selections !== undefined) {
      if (!Array.isArray(raw.selections) || raw.selections.length > 20) return json("商品規格選擇格式錯誤。", 400);
      for (const selection of raw.selections as CheckoutSelection[]) {
        if (!selection || typeof selection !== "object" || typeof selection.groupId !== "string" ||
            !uuidPattern.test(selection.groupId) || !Array.isArray(selection.optionIds) ||
            selection.optionIds.length > 20 ||
            selection.optionIds.some(id => typeof id !== "string" || !uuidPattern.test(id))) {
          return json("商品規格選擇格式錯誤，請重新確認。", 400);
        }
        item.selections.push({ group_id: selection.groupId, option_ids: selection.optionIds as string[] });
      }
    }
    items.push(item);
  }

  const idempotencyKey = request.headers.get("idempotency-key") || "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
    return json("訂單識別碼無效，請重新送出。", 400);
  }
  const clientIp = getTrustedClientIp(request.headers);
  if (!clientIp) return json("無法確認連線來源，請稍後再試。", 400);

  const requestFingerprint = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify({
    storeSlug: body.storeSlug,
    customerName: body.customerName.trim(),
    customerPhone: normalizedPhone,
    fulfillment: body.fulfillment,
    tableLabel: body.fulfillment === "dine_in" ? (body.tableLabel as string).trim() : "",
    note: typeof body.note === "string" ? body.note.trim() : "",
    items,
  }))).then(buffer => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, "0")).join(""));

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const trackingKeyRing = loadTrackingKeyRing();
  if (!supabaseUrl || !serviceRoleKey || !trackingKeyRing) {
    await alertOrderFailure("訂單服務設定不完整", body.storeSlug);
    return json("訂單服務尚未設定，請稍後再試。", 503);
  }

  const [ipHash, phoneHash] = await Promise.all([
    keyedHash("ip:" + clientIp, serviceRoleKey),
    keyedHash("phone:" + normalizedPhone, serviceRoleKey),
  ]);
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const activeTrackingSecret = trackingKeyRing.keys.get(trackingKeyRing.activeVersion)!;
  const trackingToken = deriveTrackingToken(body.storeSlug, idempotencyKey, activeTrackingSecret);
  const trackingTokenHash = hashTrackingToken(trackingToken, activeTrackingSecret);
  const { data, error } = await supabase.rpc("create_public_order", {
    p_tenant_slug: body.storeSlug,
    p_customer_name: body.customerName.trim(),
    p_customer_phone: normalizedPhone,
    p_fulfillment: body.fulfillment,
    p_table_label: body.fulfillment === "dine_in" ? (body.tableLabel as string).trim() : null,
    p_note: typeof body.note === "string" ? body.note.trim() : "",
    p_items: items,
    p_idempotency_key: idempotencyKey,
    p_client_ip_hash: ipHash,
    p_phone_hash: phoneHash,
    p_request_hash: requestFingerprint,
  });

  if (error) {
    if (error.message.includes("store_unavailable")) return json("這間店目前暫停接單。", 404);
    if (error.message.includes("store_closed")) return json("目前不在店家營業時間或為公休日，暫時無法送出訂單。", 409);
    if (error.message.includes("item_unavailable_or_invalid")) return json("部分餐點已停售或資料有變動，請重新整理菜單。", 409);
    if (error.message.includes("modifier_selection_invalid")) return json("商品規格已變更或選擇不完整，請重新選擇規格。", 409);
    if (error.message.includes("order_rate_limited")) return json("送單次數過於頻繁，請 10 分鐘後再試。", 429);
    if (error.message.includes("order_ip_rate_limited")) return json("目前連線送單過於頻繁，請 10 分鐘後再試。", 429);
    if (error.message.includes("order_total_exceeds_limit")) return json("訂單金額超過系統允許上限，請聯絡店家。", 400);
    if (error.message.includes("idempotency_key_payload_mismatch")) return json("這筆送單識別碼已用於不同訂單內容，請重新整理購物車後再送出。", 409);
    if (error.code === "22023") return json("訂單資料不完整或格式有誤，請重新確認。", 400);
    console.error("public_order_create_failed", JSON.stringify({ code: error.code || null }));
    await alertOrderFailure(`資料庫錯誤 ${error.code || "unknown"}`, body.storeSlug, supabase);
    return json("訂單暫時無法建立，請稍後再試。", 500);
  }

  // The order exists from here on: notify store devices while the tracking
  // link is prepared. Waiting keeps the serverless function alive mid-send,
  // but never longer than NOTIFY_DEADLINE_MS. notifyNewOrder never throws and
  // skips checkout replays.
  const keyRing = trackingKeyRing;
  const notification = settleWithin(
    notifyNewOrder({ supabase, tenantSlug: body.storeSlug, order: data }),
    NOTIFY_DEADLINE_MS,
  );
  const [orderResponse] = await Promise.all([
    issueTrackingLink(),
    notification,
  ]);
  if (orderResponse.status >= 500) await alertOrderFailure("訂單已建立但查詢連結失敗", body.storeSlug, supabase);
  return orderResponse;

  async function issueTrackingLink() {
    const { error: trackingError } = await supabase.from("public_order_tracking").upsert(
      { order_id: data.id, token_hash: trackingTokenHash, key_version: keyRing.activeVersion },
      { onConflict: "order_id", ignoreDuplicates: true },
    );
    if (trackingError) return json("訂單已建立，但查詢連結尚未準備完成；請保留原頁面並重試。", 503);

    const { data: trackingRecord, error: trackingReadError } = await supabase
      .from("public_order_tracking").select("token_hash,key_version").eq("order_id", data.id).maybeSingle();
    if (trackingReadError || !trackingRecord) return json("訂單已建立，但查詢連結尚未準備完成；請保留原頁面並重試。", 503);
    const issuedSecret = keyRing.keys.get(trackingRecord.key_version);
    if (!issuedSecret) return json("訂單查詢金鑰尚未完成設定，請稍後再試。", 503);
    const issuedToken = deriveTrackingToken(body.storeSlug, idempotencyKey, issuedSecret);
    if (hashTrackingToken(issuedToken, issuedSecret) !== trackingRecord.token_hash) {
      return json("訂單查詢連結驗證失敗，請聯絡店家確認。", 503);
    }

    return NextResponse.json({ order: { ...data, tracking_token: issuedToken } }, { status: 201 });
  }
}
