import { test, expect } from "@playwright/test";
import { NextRequest } from "next/server";
import { POST as createOrder } from "../../src/app/api/orders/route";
import { createClient } from "@supabase/supabase-js";
import { deriveTrackingToken, hashTrackingToken } from "../../src/lib/order-tracking-crypto.mjs";
import { GET as getTrackingOrder } from "../../src/app/api/orders/[token]/route";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const email = "e2e-owner@haoshiguang.test";
const password = "LocalOnly-E2E-Password-2026!";
const customerName = "E2E 完整流程顧客";
const trustedIpProvider =
  (process.env.TRUSTED_CLIENT_IP_PROVIDER || "netlify").trim().toLowerCase() === "vercel"
    ? "vercel"
    : "netlify";
const trustedIpHeader =
  trustedIpProvider === "vercel" ? "x-vercel-forwarded-for" : "x-nf-client-connection-ip";
const alternatePlatformIpHeader =
  trustedIpHeader === "x-nf-client-connection-ip" ? "x-vercel-forwarded-for" : "x-nf-client-connection-ip";

function taipeiDate() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const value = (type: string) => parts.find(part => part.type === type)?.value || "";
  return value("year") + "-" + value("month") + "-" + value("day");
}

test("顧客菜單 → 店家營業設定 → 資料庫拒單 → 真實建立訂單 → 店家接單", async ({ page, request }) => {
  test.setTimeout(90_000);
  const { data: tenant, error: tenantError } = await admin.from("tenants")
    .select("id").eq("slug", "laozhang").single();
  expect(tenantError).toBeNull();
  expect(tenant).not.toBeNull();

  // Prove the public menu reflects live catalog availability rather than a static JSON snapshot.
  const { data: soldOut } = await admin.from("products").select("id")
    .eq("tenant_id", tenant!.id).eq("name", "海鮮湯麵").single();
  expect(soldOut).not.toBeNull();
  const { error: soldOutUpdateError } = await admin.from("products").update({ is_available: false }).eq("id", soldOut!.id);
  expect(soldOutUpdateError).toBeNull();
  await page.goto("/store/laozhang");
  await expect(page.getByRole("heading", { name: "老張麵店" })).toBeVisible();
  await expect(page.getByText("海鮮湯麵", { exact: true })).toHaveCount(0);
  const { error: soldOutRestoreError } = await admin.from("products").update({ is_available: true }).eq("id", soldOut!.id);
  expect(soldOutRestoreError).toBeNull();

  const { data: soupCategory } = await admin.from("categories").select("id")
    .eq("tenant_id", tenant!.id).eq("name", "湯類").single();
  expect(soupCategory).not.toBeNull();
  const { error: categoryDisableError } = await admin.from("categories").update({ is_active: false }).eq("id", soupCategory!.id);
  expect(categoryDisableError).toBeNull();
  await page.reload();
  await expect(page.getByRole("button", { name: "湯類", exact: true })).toHaveCount(0);
  const { error: categoryRestoreError } = await admin.from("categories").update({ is_active: true }).eq("id", soupCategory!.id);
  expect(categoryRestoreError).toBeNull();
  await page.reload();
  await expect(page.getByText("海鮮湯麵", { exact: true })).toBeVisible();
  await expect(page.locator(".menu-count")).toContainText("27");

  // Keep an already-open customer page and cart synchronized with merchant catalog edits.
  await page.getByRole("button", { name: "湯麵類", exact: true }).click();
  await page.getByRole("button", { name: "加入海鮮湯麵" }).click();
  const { data: soupProduct, error: soupProductError } = await admin.from("products")
    .select("id,price").eq("tenant_id", tenant!.id).eq("name", "海鮮湯麵").single();
  expect(soupProductError).toBeNull();
  expect(soupProduct).not.toBeNull();
  const originalSoupPrice = soupProduct!.price;
  const { error: priceUpdateError } = await admin.from("products")
    .update({ price: originalSoupPrice + 1 }).eq("id", soupProduct!.id);
  expect(priceUpdateError).toBeNull();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator(".cart-line-main span")).toHaveText(`NT$${originalSoupPrice + 1} / 份`);
  await expect(page.locator(".cart-total strong")).toHaveText(`NT$${originalSoupPrice + 1}`);
  const { error: priceRestoreError } = await admin.from("products")
    .update({ price: originalSoupPrice }).eq("id", soupProduct!.id);
  expect(priceRestoreError).toBeNull();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator(".cart-total strong")).toHaveText(`NT$${originalSoupPrice}`);

  // A product becoming unavailable while already in the cart must remove that line.
  const { error: cartSoldOutError } = await admin.from("products")
    .update({ is_available: false }).eq("id", soupProduct!.id);
  expect(cartSoldOutError).toBeNull();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator(".cart-line")).toHaveCount(0);
  await expect(page.locator(".cart-total strong")).toHaveText("NT$0");
  const { error: cartSoldOutRestoreError } = await admin.from("products")
    .update({ is_available: true }).eq("id", soupProduct!.id);
  expect(cartSoldOutRestoreError).toBeNull();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("button", { name: "加入海鮮湯麵" })).toBeEnabled();

  // The later order-creation assertion uses the canonical pilot price after restoration.

  // Merchant signs in and pauses orders through the actual settings UI.
  await page.goto("/merchant/login");
  await page.getByLabel("電子郵件").fill(email);
  await page.getByLabel("密碼").fill(password);
  await page.getByRole("button", { name: "登入管理後台" }).click();
  // The click resolves before the async sign-in handler finishes; wait for its redirect
  // so Supabase SSR cookies are persisted before navigating to a protected page.
  await expect(page).toHaveURL(/\/merchant\/orders$/);
  await page.goto("/merchant/settings");
  await expect(page.getByRole("heading", { name: "營業設定" })).toBeVisible();
  // Emit only non-secret auth diagnostics so CI distinguishes session, membership and UI failures.
  const authProbe = await page.evaluate(async () => {
    const response = await fetch("/api/merchant/settings", { cache: "no-store" });
    const body = await response.json().catch(() => ({}));
    return {
      status: response.status,
      body,
      cookieNames: document.cookie.split(";").map(item => item.trim().split("=")[0]).filter(Boolean),
      storageKeys: Object.keys(localStorage).filter(key => key.startsWith("sb-")),
      pageText: document.body.innerText.slice(0, 1200),
    };
  });
  console.log("MERCHANT_SETTINGS_AUTH_DIAGNOSTIC", JSON.stringify(authProbe));
  // Wait for the authenticated owner controls, not merely the page shell heading.
  await expect(page.getByRole("button", { name: "接單中 · 點擊暫停" })).toBeVisible();
  await expect(page.locator(".prep-time-card input")).toBeVisible();
  await page.locator(".prep-time-card input").fill("35");
  await page.getByRole("button", { name: "接單中 · 點擊暫停" }).click();
  await page.getByRole("button", { name: "儲存營業設定" }).click();
  await expect(page.getByRole("status")).toContainText("營業設定已儲存");

  await page.goto("/store/laozhang");
  await expect(page.getByText("目前暫停線上接單")).toBeVisible();
  const checkoutBody = {
    storeSlug: "laozhang", customerName, customerPhone: "0912345678",
    fulfillment: "takeaway", tableLabel: "", note: "",
    items: [{ name: "海鮮湯麵", category: "湯麵類", quantity: 1 }],
  };

  // Client-controlled forwarding headers or headers from another platform must not replace the active platform's ingress value.
  const missingTrustedIpResponse = await request.post("/api/orders", {
    data: checkoutBody,
    headers: {
      "Idempotency-Key": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa0",
      [trustedIpHeader]: "",
      "x-forwarded-for": "198.51.100.77",
    },
  });
  expect(missingTrustedIpResponse.status()).toBe(400);
  expect((await missingTrustedIpResponse.json()).error).toContain("連線來源");

  const spoofedOtherPlatformIpResponse = await request.post("/api/orders", {
    data: checkoutBody,
    headers: {
      "Idempotency-Key": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7",
      [trustedIpHeader]: "",
      [alternatePlatformIpHeader]: "203.0.113.10",
    },
  });
  expect(spoofedOtherPlatformIpResponse.status()).toBe(400);
  expect((await spoofedOtherPlatformIpResponse.json()).error).toContain("連線來源");

  const chainedTrustedIpResponse = await request.post("/api/orders", {
    data: checkoutBody,
    headers: {
      "Idempotency-Key": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
      [trustedIpHeader]: "203.0.113.10, 198.51.100.77",
      "x-forwarded-for": "198.51.100.77",
    },
  });
  expect(chainedTrustedIpResponse.status()).toBe(400);
  expect((await chainedTrustedIpResponse.json()).error).toContain("連線來源");

  const malformedTrustedIpResponse = await request.post("/api/orders", {
    data: checkoutBody,
    headers: {
      "Idempotency-Key": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4",
      [trustedIpHeader]: "not-an-ip",
    },
  });
  expect(malformedTrustedIpResponse.status()).toBe(400);
  expect((await malformedTrustedIpResponse.json()).error).toContain("連線來源");

  // Optional text fields must reject malformed JSON types rather than throw 500.
  const invalidNoteResponse = await request.post("/api/orders", {
    data: { ...checkoutBody, note: 123 },
    headers: {
      "Idempotency-Key": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5",
      [trustedIpHeader]: "203.0.113.10",
    },
  });
  expect(invalidNoteResponse.status()).toBe(400);
  expect((await invalidNoteResponse.json()).error).toContain("備註格式");

  const invalidTableLabelResponse = await request.post("/api/orders", {
    data: { ...checkoutBody, tableLabel: 123 },
    headers: {
      "Idempotency-Key": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6",
      [trustedIpHeader]: "203.0.113.10",
    },
  });
  expect(invalidTableLabelResponse.status()).toBe(400);
  expect((await invalidTableLabelResponse.json()).error).toContain("桌號格式");

  const pausedResponse = await request.post("/api/orders", { data: checkoutBody, headers: {
    "Idempotency-Key": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
    [trustedIpHeader]: "203.0.113.10",
  } });
  expect(pausedResponse.status()).toBe(404);
  expect((await pausedResponse.json()).error).toContain("暫停接單");

  // Resume orders, add today's Taipei date as a holiday, and prove the RPC still blocks checkout.
  await page.goto("/merchant/settings");
  await page.getByRole("button", { name: "已暫停 · 點擊恢復" }).click();
  const today = taipeiDate();
  await page.locator('input[type="date"]').fill(today);
  await page.getByRole("button", { name: "新增公休日" }).click();
  await page.getByRole("button", { name: "儲存營業設定" }).click();
  await expect(page.getByRole("status")).toContainText("營業設定已儲存");

  await page.goto("/store/laozhang");
  await expect(page.getByText("目前暫停線上接單")).toBeVisible();
  const holidayResponse = await request.post("/api/orders", { data: checkoutBody, headers: {
    "Idempotency-Key": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
    [trustedIpHeader]: "203.0.113.10",
  } });
  expect(holidayResponse.status()).toBe(409);
  expect((await holidayResponse.json()).error).toContain("公休日");

  // Remove the holiday and prepare a merchant tab before a new order is created.
  await page.goto("/merchant/settings");
  await page.locator(".closed-date-list span").filter({ hasText: today })
    .getByRole("button", { name: "移除" }).click();
  await page.getByRole("button", { name: "儲存營業設定" }).click();
  await expect(page.getByRole("status")).toContainText("營業設定已儲存");

  const merchantPage = await page.context().newPage();
  await merchantPage.addInitScript(() => {
    Object.defineProperty(window, "AudioContext", { value: undefined, configurable: true });
    (window as Window & { __notificationConstructorCalls?: number }).__notificationConstructorCalls = 0;
    let permissionReads = 0;
    class FailingNotification {
      static get permission() {
        permissionReads += 1;
        return permissionReads === 1 ? "default" : "granted";
      }
      static requestPermission() { return Promise.reject("permission unavailable"); }
      constructor() {
        const target = window as Window & { __notificationConstructorCalls?: number };
        target.__notificationConstructorCalls = (target.__notificationConstructorCalls || 0) + 1;
        throw new Error("simulated Notification constructor failure");
      }
    }
    Object.defineProperty(window, "Notification", { value: FailingNotification, configurable: true });
  });
  await merchantPage.goto("/merchant/orders");
  await expect(merchantPage.getByRole("heading", { name: "訂單管理" })).toBeVisible();
  await expect(merchantPage.getByText("每 30 秒自動更新")).toBeVisible();
  // Push is not configured in the isolated E2E stack: the page must say so instead of breaking.
  await expect(merchantPage.getByRole("region", { name: "手機推播設定" })).toBeVisible();
  const invalidScopeStatus = await merchantPage.evaluate(async () => {
    const response = await fetch("/api/merchant/orders?scope=invalid", { cache: "no-store" });
    return response.status;
  });
  expect(invalidScopeStatus).toBe(400);
  await merchantPage.context().grantPermissions(["notifications"]);
  await merchantPage.getByRole("button", { name: "開啟新單提示音／通知" }).click();
  await expect(merchantPage.getByRole("button", { name: "已開啟新單提示" })).toBeVisible();

  await page.goto("/store/laozhang");
  await expect(page.getByText("線上接單中 · 預計備餐 35 分鐘")).toBeVisible();
  await page.getByRole("button", { name: "加入海鮮湯麵" }).click();
  await page.getByLabel("稱呼").fill(customerName);
  await page.getByLabel("聯絡電話").fill("0912345678");
  const checkoutResponsePromise = page.waitForResponse(response => response.url().includes("/api/orders") && response.request().method() === "POST");
  await page.getByRole("button", { name: /送出訂單/ }).click();
  const checkoutResponse = await checkoutResponsePromise;
  expect(checkoutResponse.status()).toBe(201);
  const checkoutPayload = await checkoutResponse.json() as { order?: { order_number?: number; total?: number; currency?: string; tracking_token?: string } };
  expect(checkoutPayload.order?.order_number).toBeTruthy();
  expect(checkoutPayload.order?.currency).toBe("TWD");
  expect(Number(checkoutPayload.order?.total)).toBe(180);
  expect(checkoutPayload.order?.tracking_token).toMatch(/^[a-f0-9]{64}$/);
  await expect(page.getByText("訂單已建立")).toBeVisible();
  await expect(page.locator(".checkout-result span")).toHaveText("應付金額 NT$180");
  await expect(page.getByRole("link", { name: /查看訂單進度/ })).toBeVisible();

  const invalidTrackingResponse = await request.get("/api/orders/" + "a".repeat(64));
  expect(invalidTrackingResponse.status()).toBe(404);
  expect((await invalidTrackingResponse.json()).error).toContain("找不到訂單");

  await page.getByRole("link", { name: /查看訂單進度/ }).click();
  await expect(page).toHaveURL(/\/order\/[a-f0-9]{64}$/);
  await expect(page.getByRole("heading", { name: "查看訂單進度" })).toBeVisible();
  await expect(page.locator(".tracking-status strong")).toHaveText("等待店家確認");
  await expect(page.getByText("海鮮湯麵 × 1")).toBeVisible();
  await expect(page.locator(".tracking-details")).toContainText("NT$180");
  const trackingUrl = page.url();

  // The new order appears in the already-open merchant tab without a manual refresh.
  await expect(merchantPage.getByText(customerName, { exact: true })).toBeVisible({ timeout: 35_000 });
  const newOrderCard = merchantPage.locator(".merchant-order-card").filter({ hasText: customerName });
  await expect(newOrderCard).toHaveClass(/is-new-order/);
  await expect(merchantPage.getByRole("status").filter({ hasText: "收到 1 筆新訂單" })).toBeVisible();
  const notificationConstructorCalls = await merchantPage.evaluate(() =>
    (window as Window & { __notificationConstructorCalls?: number }).__notificationConstructorCalls || 0
  );
  expect(notificationConstructorCalls).toBeGreaterThan(0);
  await newOrderCard.getByRole("button", { name: "接受訂單" }).click();
  await expect(newOrderCard.locator(".order-status")).toHaveText("已接單");

// Exercise the real tracking API across a key rotation while retaining the previous key.
  // The disposable E2E keyring has v1 + v2 configured, with v2 active for new orders.
  const { data: createdOrder, error: createdOrderError } = await admin.from("orders")
    .select("id").eq("tenant_id", tenant!.id).eq("order_number", checkoutPayload.order!.order_number!).single();
  expect(createdOrderError).toBeNull();
  expect(createdOrder).not.toBeNull();
  const { data: originalTracking, error: originalTrackingError } = await admin.from("public_order_tracking")
    .select("token_hash,key_version").eq("order_id", createdOrder!.id).single();
  expect(originalTrackingError).toBeNull();
  expect(originalTracking).not.toBeNull();

  const rotationTestIdempotencyKey = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const oldRotationSecret = "ci-order-tracking-key-material-at-least-32-bytes";
  const newRotationSecret = "ci-order-tracking-key-material-version-two-32-bytes";
  const oldRotationToken = deriveTrackingToken("laozhang", rotationTestIdempotencyKey, oldRotationSecret);
  const newRotationToken = deriveTrackingToken("laozhang", rotationTestIdempotencyKey, newRotationSecret);
  try {
    const { error: oldKeySeedError } = await admin.from("public_order_tracking")
      .update({ token_hash: hashTrackingToken(oldRotationToken, oldRotationSecret), key_version: 1 })
      .eq("order_id", createdOrder!.id);
    expect(oldKeySeedError).toBeNull();
    const oldKeyResponse = await request.get("/api/orders/" + oldRotationToken);
    expect(oldKeyResponse.status()).toBe(200);
    expect((await oldKeyResponse.json()).order.order_number).toBe(checkoutPayload.order!.order_number);

    // Removing v1 from the configured key ring must invalidate a v1 bearer token.
    const originalKeyRing = process.env.ORDER_TRACKING_HMAC_KEYS;
    const originalActiveKeyVersion = process.env.ORDER_TRACKING_HMAC_ACTIVE_KEY_VERSION;
    try {
      process.env.ORDER_TRACKING_HMAC_KEYS = JSON.stringify({ "2": newRotationSecret });
      process.env.ORDER_TRACKING_HMAC_ACTIVE_KEY_VERSION = "2";
      const removedOldKeyResponse = await getTrackingOrder(
        {} as never,
        { params: Promise.resolve({ token: oldRotationToken }) },
      );
      expect(removedOldKeyResponse.status).toBe(404);
    } finally {
      if (originalKeyRing === undefined) delete process.env.ORDER_TRACKING_HMAC_KEYS;
      else process.env.ORDER_TRACKING_HMAC_KEYS = originalKeyRing;
      if (originalActiveKeyVersion === undefined) delete process.env.ORDER_TRACKING_HMAC_ACTIVE_KEY_VERSION;
      else process.env.ORDER_TRACKING_HMAC_ACTIVE_KEY_VERSION = originalActiveKeyVersion;
    }

    const { error: newKeySeedError } = await admin.from("public_order_tracking")
      .update({ token_hash: hashTrackingToken(newRotationToken, newRotationSecret), key_version: 2 })
      .eq("order_id", createdOrder!.id);
    expect(newKeySeedError).toBeNull();
    const newKeyResponse = await request.get("/api/orders/" + newRotationToken);
    expect(newKeyResponse.status()).toBe(200);
    expect((await newKeyResponse.json()).order.order_number).toBe(checkoutPayload.order!.order_number);

    // Missing key-ring configuration must fail closed before any database lookup.
    const savedKeys = process.env.ORDER_TRACKING_HMAC_KEYS;
    const savedActiveVersion = process.env.ORDER_TRACKING_HMAC_ACTIVE_KEY_VERSION;
    try {
      delete process.env.ORDER_TRACKING_HMAC_KEYS;
      delete process.env.ORDER_TRACKING_HMAC_ACTIVE_KEY_VERSION;
      const missingKeyRingResponse = await getTrackingOrder(
        {} as never,
        { params: Promise.resolve({ token: newRotationToken }) },
      );
      expect(missingKeyRingResponse.status).toBe(503);
      expect((await missingKeyRingResponse.json()).error).toContain("暫時無法使用");
    } finally {
      if (savedKeys === undefined) delete process.env.ORDER_TRACKING_HMAC_KEYS;
      else process.env.ORDER_TRACKING_HMAC_KEYS = savedKeys;
      if (savedActiveVersion === undefined) delete process.env.ORDER_TRACKING_HMAC_ACTIVE_KEY_VERSION;
      else process.env.ORDER_TRACKING_HMAC_ACTIVE_KEY_VERSION = savedActiveVersion;
    }
  } finally {
    const { error: restoreTrackingError } = await admin.from("public_order_tracking")
      .update({ token_hash: originalTracking!.token_hash, key_version: originalTracking!.key_version })
      .eq("order_id", createdOrder!.id);
    expect(restoreTrackingError).toBeNull();
  }

  // The bearer tracking URL reflects the merchant's accepted status without exposing PII.
  await page.goto(trackingUrl);
  await expect(page.locator(".tracking-status strong")).toHaveText("店家已接單");
  await expect(page.getByText(customerName, { exact: true })).toHaveCount(0);
  await expect(page.getByText("0912345678", { exact: true })).toHaveCount(0);

  // An idempotent checkout retry during key rotation must return the original
  // bearer token and retain the original tracking row's key version.
  const savedKeyRing = process.env.ORDER_TRACKING_HMAC_KEYS;
  const savedActiveKeyVersion = process.env.ORDER_TRACKING_HMAC_ACTIVE_KEY_VERSION;
  const savedTrustedIpProvider = process.env.TRUSTED_CLIENT_IP_PROVIDER;
  const retryIdempotencyKey = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const retryBody = {
    storeSlug: "laozhang",
    customerName: "E2E 金鑰輪替重試",
    customerPhone: "0912345678",
    fulfillment: "takeaway" as const,
    tableLabel: "",
    note: "idempotency rotation test",
    items: [{ name: "海鮮湯麵", category: "湯麵類", quantity: 1 }],
  };
  const postCheckoutWithActiveVersion = async (
    provider: "netlify" | "vercel" = "netlify",
    ipHeaderName: string = provider === "vercel" ? "x-vercel-forwarded-for" : "x-nf-client-connection-ip",
  ) => {
    process.env.TRUSTED_CLIENT_IP_PROVIDER = provider;
    return createOrder(new NextRequest("http://localhost/api/orders", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": retryIdempotencyKey,
        [ipHeaderName]: "203.0.113.20",
      },
      body: JSON.stringify(retryBody),
    }));
  };
  try {
    process.env.ORDER_TRACKING_HMAC_KEYS = JSON.stringify({
      "1": oldRotationSecret,
      "2": newRotationSecret,
    });
    process.env.ORDER_TRACKING_HMAC_ACTIVE_KEY_VERSION = "1";
    const firstCheckout = await postCheckoutWithActiveVersion("netlify");
    expect(firstCheckout.status).toBe(201);
    const firstCheckoutPayload = await firstCheckout.json() as {
      order?: { id?: string; tracking_token?: string };
    };
    expect(firstCheckoutPayload.order?.id).toBeTruthy();
    expect(firstCheckoutPayload.order?.tracking_token).toMatch(/^[a-f0-9]{64}$/);

    // Verify Vercel rollback mode still accepts Vercel's ingress header and replays idempotently.
    process.env.ORDER_TRACKING_HMAC_ACTIVE_KEY_VERSION = "2";
    const retriedCheckout = await postCheckoutWithActiveVersion("vercel");
    expect(retriedCheckout.status).toBe(201);
    const retriedCheckoutPayload = await retriedCheckout.json() as {
      order?: { id?: string; tracking_token?: string };
    };
    expect(retriedCheckoutPayload.order?.id).toBe(firstCheckoutPayload.order?.id);
    expect(retriedCheckoutPayload.order?.tracking_token).toBe(firstCheckoutPayload.order?.tracking_token);

    const { data: retryTrackingRow, error: retryTrackingError } = await admin
      .from("public_order_tracking")
      .select("key_version")
      .eq("order_id", firstCheckoutPayload.order!.id!)
      .single();
    expect(retryTrackingError).toBeNull();
    expect(retryTrackingRow?.key_version).toBe(1);

    // Once v1 is intentionally retired, retrying the existing checkout must fail closed.
    // It must not overwrite the original v1 tracking row or mint a replacement v2 URL.
    process.env.ORDER_TRACKING_HMAC_KEYS = JSON.stringify({ "2": newRotationSecret });
    process.env.ORDER_TRACKING_HMAC_ACTIVE_KEY_VERSION = "2";
    const retryAfterOldKeyRemoval = await postCheckoutWithActiveVersion("netlify");
    expect(retryAfterOldKeyRemoval.status).toBe(503);
    const { data: retainedTrackingRow, error: retainedTrackingError } = await admin
      .from("public_order_tracking")
      .select("key_version")
      .eq("order_id", firstCheckoutPayload.order!.id!)
      .single();
    expect(retainedTrackingError).toBeNull();
    expect(retainedTrackingRow?.key_version).toBe(1);
  } finally {
    if (savedKeyRing === undefined) delete process.env.ORDER_TRACKING_HMAC_KEYS;
    else process.env.ORDER_TRACKING_HMAC_KEYS = savedKeyRing;
    if (savedActiveKeyVersion === undefined) delete process.env.ORDER_TRACKING_HMAC_ACTIVE_KEY_VERSION;
    else process.env.ORDER_TRACKING_HMAC_ACTIVE_KEY_VERSION = savedActiveKeyVersion;
    if (savedTrustedIpProvider === undefined) delete process.env.TRUSTED_CLIENT_IP_PROVIDER;
    else process.env.TRUSTED_CLIENT_IP_PROVIDER = savedTrustedIpProvider;
  }

  // Regression: >50 newer terminal orders within 24h must never crowd out older active orders.
  const regressionIds: string[] = [];
  try {
    const nowMs = Date.now();
    const oldPendingCreatedAt = new Date(nowMs - 26 * 60 * 60 * 1000).toISOString();
    const oldPreparingCreatedAt = new Date(nowMs - 3 * 60 * 60 * 1000).toISOString();

    const syntheticRows = [
      {
        tenant_id: tenant!.id,
        customer_name: "E2E 舊待接單不可被擠掉",
        customer_phone: "0911000001",
        fulfillment: "takeaway" as const,
        table_label: null,
        note: "",
        status: "pending" as const,
        subtotal: 100,
        total: 100,
        created_at: oldPendingCreatedAt,
      },
      {
        tenant_id: tenant!.id,
        customer_name: "E2E 舊製作中不可被擠掉",
        customer_phone: "0911000002",
        fulfillment: "takeaway" as const,
        table_label: null,
        note: "",
        status: "preparing" as const,
        subtotal: 120,
        total: 120,
        created_at: oldPreparingCreatedAt,
      },
      ...Array.from({ length: 55 }, (_, index) => ({
        tenant_id: tenant!.id,
        customer_name: `E2E 近期終態單 ${index + 1}`,
        customer_phone: "0911000099",
        fulfillment: "takeaway" as const,
        table_label: null,
        note: "",
        status: (index % 2 === 0 ? "completed" : "cancelled") as "completed" | "cancelled",
        subtotal: 90,
        total: 90,
        created_at: new Date(nowMs - (55 - index) * 1000).toISOString(),
      })),
    ];

    const { data: insertedOrders, error: insertRegressionError } = await admin
      .from("orders")
      .insert(syntheticRows)
      .select("id,customer_name");
    expect(insertRegressionError).toBeNull();
    expect(insertedOrders).toHaveLength(57);
    for (const row of insertedOrders || []) regressionIds.push(row.id);

    const oldPendingId = insertedOrders!.find(row => row.customer_name === "E2E 舊待接單不可被擠掉")!.id;
    const oldPreparingId = insertedOrders!.find(row => row.customer_name === "E2E 舊製作中不可被擠掉")!.id;

    const activeScopeResponse = await merchantPage.evaluate(async () => {
      const response = await fetch("/api/merchant/orders?scope=active", { cache: "no-store" });
      const body = await response.json() as {
        orders?: { id: string; status: string }[];
        scope?: string;
        activeOrdersTruncated?: boolean;
        activeOrdersLimit?: number;
      };
      return { status: response.status, body };
    });
    expect(activeScopeResponse.status).toBe(200);
    expect(activeScopeResponse.body.scope).toBe("active");
    expect(activeScopeResponse.body.activeOrdersTruncated).toBe(false);
    expect(activeScopeResponse.body.activeOrdersLimit).toBe(500);
    const returnedOrders = activeScopeResponse.body.orders || [];
    const returnedIds = returnedOrders.map(order => order.id);
    expect(new Set(returnedIds).size).toBe(returnedIds.length);
    expect(returnedIds).toContain(oldPendingId);
    expect(returnedIds).toContain(oldPreparingId);
    const terminalCount = returnedOrders.filter(
      order => order.status === "completed" || order.status === "cancelled",
    ).length;
    expect(terminalCount).toBeLessThanOrEqual(50);
  } finally {
    if (regressionIds.length > 0) {
      await admin.from("orders").delete().in("id", regressionIds);
    }
  }

  await merchantPage.close();
});
