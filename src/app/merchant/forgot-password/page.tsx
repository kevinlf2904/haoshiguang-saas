"use client";

import Link from "next/link";
import { FormEvent, useRef, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { isCaptchaError } from "@/lib/captcha-config.mjs";
import { CAPTCHA_ENABLED, CAPTCHA_FAILED_MESSAGE, CAPTCHA_REQUIRED_MESSAGE, CaptchaField, type CaptchaHandle } from "../captcha-field";
import "../login/login.css";

export default function MerchantForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const captcha = useRef<CaptchaHandle>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (CAPTCHA_ENABLED && !captchaToken) { setError(CAPTCHA_REQUIRED_MESSAGE); return; }
    setBusy(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: authError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: window.location.origin + "/auth/confirm?next=/merchant/reset-password",
        ...(captchaToken ? { captchaToken } : {}),
      });
      if (authError) throw authError;
      setSent(true);
    } catch (caught) {
      setError(isCaptchaError(caught) ? CAPTCHA_FAILED_MESSAGE : "目前無法寄出重設信，請稍後再試。");
    } finally {
      captcha.current?.reset();
      setBusy(false);
    }
  }

  return <main className="merchant-login-shell">
    <section className="merchant-login-card">
      <Link className="merchant-login-brand" href="/">好食光</Link>
      <span className="merchant-login-kicker">RESET PASSWORD</span>
      <h1>忘記密碼</h1>
      {sent
        ? <p>如果 <strong>{email.trim()}</strong> 有註冊帳號，重設密碼的信已經寄出。請打開信中的連結設定新密碼。</p>
        : <form onSubmit={submit}>
          <label>註冊時使用的電子郵件<input type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} /></label>
          <CaptchaField ref={captcha} onToken={setCaptchaToken} />
          {error && <p className="merchant-login-error" role="alert">{error}</p>}
          <button type="submit" disabled={busy || (CAPTCHA_ENABLED && !captchaToken)}>{busy ? "寄送中…" : "寄送重設密碼信"}</button>
        </form>}
      <small><Link href="/merchant/login">回到登入</Link></small>
    </section>
  </main>;
}
