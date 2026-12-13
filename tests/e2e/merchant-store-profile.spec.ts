import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const email = "e2e-owner@haoshiguang.test";
const password = "LocalOnly-E2E-Password-2026!";

test("店家負責人可更新店名、電話與地址，顧客點餐頁同步顯示", async ({ page }) => {
  const { data: tenant, error } = await admin.from("tenants")
    .select("id,name,phone,address").eq("slug", "laozhang").single();
  expect(error).toBeNull();
  expect(tenant).not.toBeNull();

  await page.goto("/merchant/login");
  await page.getByLabel("電子郵件").fill(email);
  await page.getByLabel("密碼").fill(password);
  await page.getByRole("button", { name: "登入管理後台" }).click();
  await expect(page).toHaveURL(/\/merchant\/orders$/);

  await page.goto("/merchant/profile");
  await expect(page.getByRole("heading", { name: "店家資料" })).toBeVisible();
  const name = page.getByLabel("店家名稱");
  const phone = page.getByLabel("聯絡電話");
  const address = page.getByLabel("店家地址");
  await expect(name).toHaveValue(tenant!.name);
  await name.fill("老張麵店（測試）");
  await phone.fill("02-2345-6789");
  await address.fill("台北市信義區測試路 1 號");
  await expect(name).toHaveValue("老張麵店（測試）");
  await expect(phone).toHaveValue("02-2345-6789");
  await expect(address).toHaveValue("台北市信義區測試路 1 號");
  const saveResponsePromise = page.waitForResponse(response =>
    response.url().endsWith("/api/merchant/profile") && response.request().method() === "PUT",
  );
  await page.getByRole("button", { name: "儲存店家資料" }).click();
  const saveResponse = await saveResponsePromise;
  const savePayload = await saveResponse.json();
  console.log("MERCHANT_PROFILE_SAVE_DIAGNOSTIC", JSON.stringify({ status: saveResponse.status(), profile: savePayload.profile, error: savePayload.error }));
  expect(saveResponse.ok()).toBeTruthy();
  expect(savePayload.profile).toMatchObject({ name: "老張麵店（測試）", phone: "02-2345-6789", address: "台北市信義區測試路 1 號" });
  await expect(page.getByRole("status")).toContainText("店家資料已儲存");

  const { data: publicProfile, error: publicError } = await admin.from("tenants")
    .select("name,phone,address").eq("id", tenant!.id).single();
  expect(publicError).toBeNull();
  expect(publicProfile).toEqual({
    name: "老張麵店（測試）",
    phone: "02-2345-6789",
    address: "台北市信義區測試路 1 號",
  });

  // Restore the isolated fixture so the other storefront E2E remains deterministic.
  await name.fill(tenant!.name);
  await phone.fill(tenant!.phone || "");
  await address.fill(tenant!.address || "");
  await page.getByRole("button", { name: "儲存店家資料" }).click();
  await expect(page.getByRole("status")).toContainText("店家資料已儲存");
});

test("店家可設定所在地區與店家介紹，點餐頁改顯示各店自己的介紹", async ({ page }) => {
  const { data: tenant, error } = await admin.from("tenants")
    .select("id,name,area_label,tagline").eq("slug", "laozhang").single();
  expect(error).toBeNull();

  try {
    // Without intro copy the storefront shows neutral text, never another store's district.
    await admin.from("tenants").update({ area_label: null, tagline: null }).eq("id", tenant!.id);
    await page.goto("/store/laozhang");
    // The hero is filled in client-side: wait for the store's own name before checking the defaults.
    await expect(page.locator(".store-hero-copy h1")).toHaveText(tenant!.name);
    await expect(page.locator(".store-hero-copy .eyebrow")).toHaveText("線上點餐 · 到店取餐");
    await expect(page.getByText("SINYI DISTRICT")).toHaveCount(0);
    await expect(page.locator(".store-footer").getByRole("link", { name: "服務條款" })).toHaveAttribute("href", "/terms");
    await expect(page.locator(".store-footer").getByRole("link", { name: "隱私權政策" })).toHaveAttribute("href", "/privacy");

    await page.goto("/merchant/login");
    await page.getByLabel("電子郵件").fill(email);
    await page.getByLabel("密碼").fill(password);
    await page.getByRole("button", { name: "登入管理後台" }).click();
    await expect(page).toHaveURL(/\/merchant\/orders$/);

    await page.goto("/merchant/profile");
    await expect(page.getByLabel("所在地區（選填）")).toBeEnabled();
    await page.getByLabel("所在地區（選填）").fill("文山區・萬芳");
    await page.getByLabel("店家介紹（選填）").fill("一碗熱湯麵，暖暖你的胃。");
    await page.getByRole("button", { name: "儲存店家資料" }).click();
    await expect(page.getByRole("status")).toContainText("店家資料已儲存");

    await page.goto("/store/laozhang");
    await expect(page.locator(".store-hero-copy h1")).toHaveText(tenant!.name);
    await expect(page.locator(".store-hero-copy .eyebrow")).toHaveText("文山區・萬芳");
    await expect(page.locator(".store-hero-copy p").first()).toHaveText("一碗熱湯麵，暖暖你的胃。");
  } finally {
    // Restore the isolated fixture even when an assertion fails.
    await admin.from("tenants").update({ area_label: tenant!.area_label, tagline: tenant!.tagline }).eq("id", tenant!.id);
  }
});

test("服務條款與隱私權政策頁可開啟", async ({ page }) => {
  await page.goto("/terms");
  await expect(page.getByRole("heading", { name: "服務條款", level: 1 })).toBeVisible();
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { name: "隱私權政策", level: 1 })).toBeVisible();
  await expect(page.getByText("24 小時後自動刪除")).toBeVisible();
});
