// Cloudflare Turnstile settings for the merchant sign-up, login and password
// reset forms. Supabase Auth verifies the token server-side once CAPTCHA is
// turned on in its Bot and Abuse Protection settings.
//
// While NEXT_PUBLIC_TURNSTILE_SITE_KEY is unset the forms behave exactly as
// before (no widget, no token), so this can ship before the keys exist.

// Keep in sync with TURNSTILE_SITE_KEY_PATTERN in next.config.ts.
const SITE_KEY_PATTERN = /^[0-9A-Za-z_-]{8,100}$/;

/** Returns the Turnstile site key, or "" when CAPTCHA is not configured. */
export function turnstileSiteKey(value) {
  const key = String(value ?? "").trim();
  return SITE_KEY_PATTERN.test(key) ? key : "";
}

/** True when an error from Supabase Auth was caused by a missing or rejected CAPTCHA token. */
export function isCaptchaError(error) {
  if (!error || typeof error !== "object") return false;
  const code = String(error.code ?? "");
  const message = String(error.message ?? "");
  return code === "captcha_failed" || /captcha/i.test(message);
}
