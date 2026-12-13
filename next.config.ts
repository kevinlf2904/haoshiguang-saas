import type { NextConfig } from "next";
import { turnstileSiteKey } from "./src/lib/captcha-config.mjs";

// A set-but-malformed Turnstile site key would silently turn the CAPTCHA widget
// off; if Supabase Auth already requires CAPTCHA, every login would then fail.
const rawTurnstileKey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "").trim();
if (rawTurnstileKey && !turnstileSiteKey(rawTurnstileKey)) {
  throw new Error("NEXT_PUBLIC_TURNSTILE_SITE_KEY is set but is not a valid Turnstile site key.");
}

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

export default nextConfig;
