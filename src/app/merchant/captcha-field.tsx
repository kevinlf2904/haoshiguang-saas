"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { turnstileSiteKey } from "@/lib/captcha-config.mjs";

// Inlined at build time; empty string means CAPTCHA is off.
const SITE_KEY = turnstileSiteKey(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
export const CAPTCHA_ENABLED = SITE_KEY !== "";

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

type TurnstileApi = {
  render(container: HTMLElement, options: Record<string, unknown>): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
};

declare global {
  interface Window { turnstile?: TurnstileApi }
}

let scriptPromise: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile_unavailable"));
    script.onerror = () => reject(new Error("turnstile_load_failed"));
    document.head.appendChild(script);
  }).catch(error => {
    scriptPromise = null; // allow a retry on the next mount
    throw error;
  });
  return scriptPromise;
}

export type CaptchaHandle = { reset(): void };

type Props = { onToken(token: string | null): void };

/**
 * Cloudflare Turnstile widget. Renders nothing when CAPTCHA is not configured.
 * Tokens are single use, so callers reset it after every submit attempt.
 */
export const CaptchaField = forwardRef<CaptchaHandle, Props>(function CaptchaField({ onToken }, ref) {
  const container = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => { onTokenRef.current = onToken; }, [onToken]);

  useImperativeHandle(ref, () => ({
    reset() {
      onTokenRef.current(null);
      if (widgetId.current && window.turnstile) window.turnstile.reset(widgetId.current);
    },
  }), []);

  useEffect(() => {
    if (!CAPTCHA_ENABLED) return;
    let cancelled = false;
    loadTurnstile().then(api => {
      if (cancelled || !container.current) return;
      widgetId.current = api.render(container.current, {
        sitekey: SITE_KEY,
        language: "zh-tw",
        theme: "light",
        callback: (token: string) => onTokenRef.current(token),
        "expired-callback": () => onTokenRef.current(null),
        "error-callback": () => { onTokenRef.current(null); },
      });
    }).catch(() => { if (!cancelled) setLoadError(true); });
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = null;
    };
  }, []);

  if (!CAPTCHA_ENABLED) return null;
  return <div className="merchant-captcha">
    <div ref={container} />
    {loadError && <p className="merchant-login-error" role="alert">驗證元件載入失敗，請檢查網路後重新整理頁面。</p>}
  </div>;
});

export const CAPTCHA_REQUIRED_MESSAGE = "請先完成「確認你是真人」的驗證。";
export const CAPTCHA_FAILED_MESSAGE = "真人驗證沒有通過或已過期，請重新驗證後再送出。";
