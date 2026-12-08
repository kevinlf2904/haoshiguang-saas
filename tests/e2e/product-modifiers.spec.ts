import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const anonymous = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

test("商品規格選擇由資料庫重新計價並保存訂單快照", async ({ page, request }) => {
  const { data: tenant, error: tenantError } = await admin.from("tenants")
    .select("id").eq("slug", "laozhang").single();
  expect(tenantError).toBeNull();
  expect(tenant).not.toBeNull();

  const { data: product, error: productError } = await admin.from("products")
    .select("id,name,price").eq("tenant_id", tenant!.id).eq("is_available", true)
    .order("sort_order").limit(1).single();
  expect(productError).toBeNull();
  expect(product).not.toBeNull();

  const groupName = "E2E 必選加購";
  const optionName = "E2E 加蛋";
  const { data: group, error: groupError } = await admin.from("modifier_groups").insert({
    tenant_id: tenant!.id, name: groupName, selection_type: "single",
    is_required: true, min_selections: 1, max_selections: 1,
  }).select("id").single();
  expect(groupError).toBeNull();
  expect(group).not.toBeNull();

  let orderNumber: number | null = null;
  try {
    const { data: option, error: optionError } = await admin.from("modifier_options").insert({
      tenant_id: tenant!.id, group_id: group!.id, name: optionName, price_delta: 15,
    }).select("id").single();
    expect(optionError).toBeNull();
    expect(option).not.toBeNull();

    const { data: unpublishedGroups } = await anonymous
      .from("modifier_groups").select("id").eq("id", group!.id);
    const { data: unpublishedOptions } = await anonymous
      .from("modifier_options").select("id").eq("id", option!.id);
    expect(unpublishedGroups).toHaveLength(0);
    expect(unpublishedOptions).toHaveLength(0);

    const { error: assignmentError } = await admin.from("product_modifier_groups").insert({
      tenant_id: tenant!.id, product_id: product!.id, group_id: group!.id,
    });
    expect(assignmentError).toBeNull();

    const { data: publicGroups, error: publicGroupsError } = await anonymous
      .from("modifier_groups").select("id").eq("id", group!.id);
    expect(publicGroupsError).toBeNull();
    expect(publicGroups).toHaveLength(1);
    const { data: publicOptions, error: publicOptionsError } = await anonymous
      .from("modifier_options").select("id").eq("id", option!.id);
    expect(publicOptionsError).toBeNull();
    expect(publicOptions).toHaveLength(1);

    const trustedIpHeader = (process.env.TRUSTED_CLIENT_IP_PROVIDER || "netlify").trim().toLowerCase() === "vercel"
      ? "x-vercel-forwarded-for" : "x-nf-client-connection-ip";
    const invalidCheckout = (phone: string, selections: unknown[]) => request.post("/api/orders", {
      data: {
        storeSlug: "laozhang", customerName: "E2E 規格驗證", customerPhone: phone,
        fulfillment: "takeaway", items: [{ productId: product!.id, quantity: 1, selections }],
      },
      headers: {
        "Idempotency-Key": randomUUID(),
        [trustedIpHeader]: "203.0.113.44",
      },
    });
    const missingRequired = await invalidCheckout("0987654301", []);
    expect(missingRequired.status()).toBe(409);
    const forgedGroup = await invalidCheckout("0987654302", [{
      groupId: "00000000-0000-4000-8000-000000000000", optionIds: [],
    }]);
    expect(forgedGroup.status()).toBe(409);
    const duplicateOption = await invalidCheckout("0987654303", [{
      groupId: group!.id, optionIds: [option!.id, option!.id],
    }]);
    expect(duplicateOption.status()).toBe(409);
    const { error: disableOptionError } = await admin.from("modifier_options")
      .update({ is_available: false }).eq("id", option!.id);
    expect(disableOptionError).toBeNull();
    const unavailableOption = await invalidCheckout("0987654304", [{
      groupId: group!.id, optionIds: [option!.id],
    }]);
    expect(unavailableOption.status()).toBe(409);
    const { error: restoreOptionError } = await admin.from("modifier_options")
      .update({ is_available: true }).eq("id", option!.id);
    expect(restoreOptionError).toBeNull();

    // UUID text is case-insensitive: uppercase group IDs must pass required-group validation.
    const uppercaseGroupCheckout = await invalidCheckout("0987654305", [{
      groupId: group!.id.toUpperCase(), optionIds: [option!.id],
    }]);
    expect(uppercaseGroupCheckout.status()).toBe(201);
    const uppercaseGroupPayload = await uppercaseGroupCheckout.json();
    expect(uppercaseGroupPayload.order.total).toBe(product!.price + 15);

    // Concurrent retries sharing one idempotency key must return the same order.
    const concurrentKey = randomUUID();
    const concurrentBody = {
      storeSlug: "laozhang",
      customerName: "E2E 併發重送",
      customerPhone: "0987654399",
      fulfillment: "takeaway",
      items: [{ productId: product!.id, quantity: 1,
        selections: [{ groupId: group!.id, optionIds: [option!.id] }] }],
    };
    const concurrentHeaders = {
      "Idempotency-Key": concurrentKey,
      [trustedIpHeader]: "203.0.113.45",
    };
    const concurrentResponses = await Promise.all([
      request.post("/api/orders", { data: concurrentBody, headers: concurrentHeaders }),
      request.post("/api/orders", { data: concurrentBody, headers: concurrentHeaders }),
    ]);
    expect(concurrentResponses.map(response => response.status()).sort()).toEqual([201, 201]);
    const concurrentPayloads = await Promise.all(concurrentResponses.map(response => response.json()));
    expect(concurrentPayloads[0].order.id).toBe(concurrentPayloads[1].order.id);
    expect(concurrentPayloads[0].order.order_number).toBe(concurrentPayloads[1].order.order_number);

    await page.goto("/store/laozhang");
    await expect(page.getByRole("heading", { name: "老張麵店" })).toBeVisible();
    await page.getByRole("button", { name: "加入" + product!.name }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: product!.name })).toBeVisible();
    await dialog.getByLabel(optionName).check();
    await expect(dialog.getByRole("button", { name: "加入購物車" })).toBeEnabled();
    await dialog.getByRole("button", { name: "加入購物車" }).click();

    await page.getByLabel("稱呼").fill("E2E 規格測試");
    await page.getByLabel("聯絡電話").fill("0987654321");
    await page.route("**/api/orders", async route => {
      if (route.request().method() !== "POST") return route.continue();
      const forged = route.request().postDataJSON() as { items: Record<string, unknown>[] };
      forged.items = forged.items.map(item => ({
        ...item, price: 1, unit_price: 1,
        selections: (item.selections as Record<string, unknown>[]).map(selection => ({ ...selection, price_delta: -9999 })),
      }));
      await route.continue({ postData: JSON.stringify(forged) });
    });
    const responsePromise = page.waitForResponse(response =>
      response.url().includes("/api/orders") && response.request().method() === "POST");
    await page.getByRole("button", { name: /送出訂單/ }).click();
    const response = await responsePromise;
    expect(response.status()).toBe(201);
    const payload = await response.json() as { order?: { order_number: number; total: number; tracking_token: string } };
    expect(payload.order?.total).toBe(product!.price + 15);
    orderNumber = payload.order!.order_number;

    const { data: order, error: orderError } = await admin.from("orders")
      .select("id,total").eq("tenant_id", tenant!.id).eq("order_number", orderNumber).single();
    expect(orderError).toBeNull();
    expect(order?.total).toBe(product!.price + 15);
    const { data: orderItem, error: itemError } = await admin.from("order_items")
      .select("id,unit_price,line_total").eq("order_id", order!.id).single();
    expect(itemError).toBeNull();
    expect(orderItem?.unit_price).toBe(product!.price + 15);
    const { data: snapshots, error: snapshotError } = await admin.from("order_item_options")
      .select("group_name,option_name,price_delta").eq("order_item_id", orderItem!.id);
    expect(snapshotError).toBeNull();
    expect(snapshots).toEqual([{ group_name: groupName, option_name: optionName, price_delta: 15 }]);

    await page.getByRole("link", { name: /查看訂單進度/ }).click();
    await expect(page.getByText(groupName + "：" + optionName)).toBeVisible();

    await page.goto("/merchant/login");
    await page.getByLabel("電子郵件").fill("e2e-owner@haoshiguang.test");
    await page.getByLabel("密碼").fill("LocalOnly-E2E-Password-2026!");
    await page.getByRole("button", { name: "登入管理後台" }).click();
    await expect(page).toHaveURL(new RegExp("/merchant/orders$"));
    // Authenticated API must reject non-object JSON roots consistently.
    for (const method of ["POST", "PATCH"]) {
      for (const malformed of ["null", "[]", "true", "123", "\"text\""]) {
        const status = await page.evaluate(async ({ method, malformed }) => {
          const response = await fetch("/api/merchant/modifiers", {
            method,
            headers: { "Content-Type": "application/json" },
            body: malformed,
          });
          return response.status;
        }, { method, malformed });
        expect(status).toBe(400);
      }
    }
    await page.goto("/merchant/modifiers");
    const groupCard = page.locator(".modifier-group-card").filter({ hasText: groupName });
    const optionRow = groupCard.locator(".modifier-options > div").filter({ hasText: optionName });
    await optionRow.getByRole("button", { name: "編輯" }).click();
    const editForm = groupCard.locator(".modifier-option-edit");
    await editForm.getByLabel("選項名稱").fill(optionName + " 已改名");
    await editForm.getByLabel("加價（元）").fill("20");
    await editForm.getByRole("button", { name: "儲存" }).click();
    await expect(page.getByRole("status")).toContainText("規格選項已更新");
    await expect(groupCard.getByText(optionName + " 已改名")).toBeVisible();

    const { data: persistedSnapshot, error: persistedSnapshotError } = await admin
      .from("order_item_options").select("group_name,option_name,price_delta")
      .eq("order_item_id", orderItem!.id);
    expect(persistedSnapshotError).toBeNull();
    expect(persistedSnapshot).toEqual([{ group_name: groupName, option_name: optionName, price_delta: 15 }]);
  } finally {
    await admin.from("product_modifier_groups").delete().eq("group_id", group!.id);
    await admin.from("modifier_groups").delete().eq("id", group!.id);
  }
});
