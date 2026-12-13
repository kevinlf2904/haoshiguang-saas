import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{
      // The push service worker must update promptly when it changes.
      source: "/sw.js",
      headers: [
        { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        { key: "Content-Type", value: "application/javascript; charset=utf-8" },
      ],
    }];
  },
};

// A set-but-malformed Turnstile site key would silently turn the CAPTCHA widget
// off; if Supabase Auth already requires CAPTCHA, every login would then fail.
// Same pattern as turnstileSiteKey() in src/lib/captcha-config.mjs; kept inline so
// this config does not depend on Node loading an ES module through require().
const TURNSTILE_SITE_KEY_PATTERN = /^[0-9A-Za-z_-]{8,100}$/;
const rawTurnstileKey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "").trim();
if (rawTurnstileKey && !TURNSTILE_SITE_KEY_PATTERN.test(rawTurnstileKey)) {
  throw new Error("NEXT_PUBLIC_TURNSTILE_SITE_KEY is set but is not a valid Turnstile site key.");
}

export default nextConfig;
