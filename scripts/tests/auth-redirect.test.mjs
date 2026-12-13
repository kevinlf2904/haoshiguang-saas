import test from "node:test";
import assert from "node:assert/strict";
import { isValidStoreSlug, normalizeStoreSlug, safeAuthRedirect } from "../../src/lib/auth-redirect.mjs";

test("safeAuthRedirect keeps merchant and admin paths", () => {
  assert.equal(safeAuthRedirect("/merchant/onboarding"), "/merchant/onboarding");
  assert.equal(safeAuthRedirect("/merchant/reset-password"), "/merchant/reset-password");
  assert.equal(safeAuthRedirect("/admin/applications?status=pending_review"), "/admin/applications?status=pending_review");
});

test("safeAuthRedirect rejects other sites and tricks", () => {
  for (const value of [
    undefined, null, "", "https://evil.example/merchant/", "//evil.example/merchant/",
    "/\\evil.example", "/merchant/../store/x", "/merchant/%2F%2Fevil", "/store/laozhang",
    "/", "javascript:alert(1)", "/merchant/ x", "/merchantx",
  ]) {
    assert.equal(safeAuthRedirect(value), "/merchant/onboarding", String(value));
  }
  assert.equal(safeAuthRedirect("https://evil.example", "/merchant/login"), "/merchant/login");
});

test("store slug validation matches the database rule", () => {
  assert.equal(normalizeStoreSlug("  Lao-Zhang "), "lao-zhang");
  assert.equal(isValidStoreSlug("lao-zhang"), true);
  assert.equal(isValidStoreSlug("abc"), true);
  assert.equal(isValidStoreSlug("ab"), false);
  assert.equal(isValidStoreSlug("-abc"), false);
  assert.equal(isValidStoreSlug("abc-"), false);
  assert.equal(isValidStoreSlug("ab--c"), false);
  assert.equal(isValidStoreSlug("老張"), false);
  assert.equal(isValidStoreSlug("a".repeat(51)), false);
});
