"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { turnstileSiteKey } from "@/lib/captcha-config.mjs";

// Inlined at build time; empty string means CAPTCHA is off.
const RAW_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
const SITE_KEY = turnstileSiteKey(RAW_SITE_KEY);
export const CAPTCHA_ENABLED = SITE_KEY !== "";

if (typeof window !== "undefined" && !CAPTCHA_ENABLED && String(RAW_SITE_KEY ?? "").trim() !== "") {
  // next.config.ts also fails the build for this; keep a runtime trace just in case.
  console.error("NEXT_PUBLIC_TURNSTILE_SITE_KEY is set but malformed; CAPTCHA is off.");
}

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
    script.onerror = () => { script.remove(); reject(new Error("turnstile_load_failed")); };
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
  const [problem, setProblem] = useState("");
  // Bumped to reload the Turnstile script after it failed to load.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => { onTokenRef.current = onToken; }, [onToken]);

  useImperativeHandle(ref, () => ({
    reset() {
      onTokenRef.current(null);
      setProblem("");
      if (widgetId.current && window.turnstile) window.turnstile.reset(widgetId.current);
    },
  }), []);

  function retry() {
    setProblem("");
    onTokenRef.current(null);
    if (widgetId.current && window.turnstile) window.turnstile.reset(widgetId.current);
    else setAttempt(value => value + 1);
  }

  useEffect(() => {
    if (!CAPTCHA_ENABLED) return;
    let cancelled = false;
    loadTurnstile().then(api => {
      if (cancelled || !container.current) return;
      widgetId.current = api.render(container.current, {
        sitekey: SITE_KEY,
        // The 300px widget overflows the login card on narrow phones.
        size: container.current.clientWidth < 300 ? "compact" : "normal",
        language: "zh-tw",
        theme: "light",
        callback: (token: string) => { setProblem(""); onTokenRef.current(token); },
        "expired-callback": () => onTokenRef.current(null),
        "timeout-callback": () => onTokenRef.current(null),
        "error-callback": (code: string) => {
          onTokenRef.current(null);
          setProblem(`驗證元件發生錯誤（代碼 ${String(code).slice(0, 12)}），請按「重新驗證」或重新整理頁面；一直出現請聯絡平台。`);
          return true;
        },
      });
    }).catch(() => { if (!cancelled) setProblem("驗證元件載入失敗，請檢查網路後按「重新驗證」或重新整理頁面。"); });
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [attempt]);

  if (!CAPTCHA_ENABLED) return null;
  return <div className="merchant-captcha">
    <div ref={container} />
    {problem && <p className="merchant-login-error" role="alert">{problem} <button type="button" className="merchant-captcha-retry" onClick={retry}>重新驗證</button></p>}
  </div>;
});

export const CAPTCHA_REQUIRED_MESSAGE = "請先完成「確認你是真人」的驗證。";
const CAPTCHA_FAILED_MESSAGE = "真人驗證沒有通過或已過期，請重新驗證後再送出。";
// Supabase asked for a CAPTCHA token but this build shows no widget, e.g. CAPTCHA was
// enabled in Supabase before the site key was deployed.
const CAPTCHA_MISCONFIGURED_MESSAGE = "系統的真人驗證設定有問題，暫時無法送出，請聯絡平台。";

/** Message for a CAPTCHA error returned by Supabase Auth. */
export function captchaFailureMessage(): string {
  return CAPTCHA_ENABLED ? CAPTCHA_FAILED_MESSAGE : CAPTCHA_MISCONFIGURED_MESSAGE;
}
