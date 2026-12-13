import test from "node:test";
import assert from "node:assert/strict";
import { isCaptchaError, turnstileSiteKey } from "../../src/lib/captcha-config.mjs";

test("CAPTCHA stays off when no site key is configured", () => {
  assert.equal(turnstileSiteKey(undefined), "");
  assert.equal(turnstileSiteKey(""), "");
  assert.equal(turnstileSiteKey("   "), "");
});

test("a Turnstile site key is accepted and trimmed", () => {
  assert.equal(turnstileSiteKey(" 0x4AAAAAAAB_cD-ef12345 "), "0x4AAAAAAAB_cD-ef12345");
  assert.equal(turnstileSiteKey("1x00000000000000000000AA"), "1x00000000000000000000AA");
});

test("malformed site keys are ignored instead of reaching the widget", () => {
  assert.equal(turnstileSiteKey("short"), "");
  assert.equal(turnstileSiteKey("0x4AAA\"><script>"), "");
  assert.equal(turnstileSiteKey("a".repeat(101)), "");
});

test("captcha failures from Supabase Auth are recognised", () => {
  assert.equal(isCaptchaError({ code: "captcha_failed", message: "x" }), true);
  assert.equal(isCaptchaError({ message: "captcha protection: request disallowed (no captcha response)" }), true);
  assert.equal(isCaptchaError({ code: "invalid_credentials", message: "Invalid login credentials" }), false);
  assert.equal(isCaptchaError(null), false);
  assert.equal(isCaptchaError("captcha"), false);
});
