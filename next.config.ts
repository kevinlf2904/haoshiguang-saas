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
// Dynamic import keeps this config loadable on Node versions without require(esm).
export default async function config(): Promise<NextConfig> {
  const rawTurnstileKey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "").trim();
  if (rawTurnstileKey) {
    const { turnstileSiteKey } = await import("./src/lib/captcha-config.mjs");
    if (!turnstileSiteKey(rawTurnstileKey)) {
      throw new Error("NEXT_PUBLIC_TURNSTILE_SITE_KEY is set but is not a valid Turnstile site key.");
    }
  }
  return nextConfig;
}
