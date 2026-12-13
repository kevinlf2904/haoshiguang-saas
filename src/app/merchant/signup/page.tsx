"use client";

import Link from "next/link";
import { FormEvent, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { isCaptchaError } from "@/lib/captcha-config.mjs";
import { CAPTCHA_ENABLED, CAPTCHA_FAILED_MESSAGE, CAPTCHA_REQUIRED_MESSAGE, CaptchaField, type CaptchaHandle } from "../captcha-field";
import "../login/login.css";

export default function MerchantSignupPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const captcha = useRef<CaptchaHandle>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (password.length < 8) { setError("密碼至少需要 8 個字元。"); return; }
    if (password !== confirm) { setError("兩次輸入的密碼不一致。"); return; }
    if (CAPTCHA_ENABLED && !captchaToken) { setError(CAPTCHA_REQUIRED_MESSAGE); return; }
    setBusy(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error: authError } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          emailRedirectTo: window.location.origin + "/auth/confirm?next=/merchant/onboarding",
          ...(captchaToken ? { captchaToken } : {}),
        },
      });
      if (authError) throw authError;
      // When email confirmation is off (local development) Supabase signs the
      // user in straight away and sends no email, so go to store setup.
      if (data.session) {
        router.replace("/merchant/onboarding");
        return;
      }
      // Same message whether or not the email already has an account, so the form
      // cannot be used to find out who is registered.
      setSent(true);
    } catch (caught) {
      setError(isCaptchaError(caught) ? CAPTCHA_FAILED_MESSAGE : "目前無法建立帳號，請稍後再試。");
    } finally {
      // Turnstile tokens are single use.
      captcha.current?.reset();
      setBusy(false);
    }
  }

  return <main className="merchant-login-shell">
    <section className="merchant-login-card">
      <Link className="merchant-login-brand" href="/">好食光</Link>
      <span className="merchant-login-kicker">MERCHANT SIGN UP</span>
      <h1>店家註冊</h1>
      {sent ? <>
        <p>驗證信已寄到 <strong>{email.trim()}</strong>。請打開信中的連結完成驗證，接著填寫店家資料送出審核。</p>
        <p>沒收到信？請檢查垃圾郵件匣。如果這個信箱已經註冊過，請直接 <Link href="/merchant/login">登入</Link> 或 <Link href="/merchant/forgot-password">重設密碼</Link>。</p>
      </> : <>
        <p>建立帳號並驗證信箱後，即可填寫店家資料。平台審核通過前，你可以先建立菜單，但顧客還看不到你的店。</p>
        <form onSubmit={submit}>
          <label>電子郵件<input type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} /></label>
          <label>密碼（至少 8 個字元）<input type="password" autoComplete="new-password" required minLength={8} value={password} onChange={event => setPassword(event.target.value)} /></label>
          <label>再輸入一次密碼<input type="password" autoComplete="new-password" required minLength={8} value={confirm} onChange={event => setConfirm(event.target.value)} /></label>
          <CaptchaField ref={captcha} onToken={setCaptchaToken} />
          {error && <p className="merchant-login-error" role="alert">{error}</p>}
          <button type="submit" disabled={busy || (CAPTCHA_ENABLED && !captchaToken)}>{busy ? "建立中…" : "建立帳號"}</button>
        </form>
      </>}
      <small>已經有帳號？<Link href="/merchant/login">登入管理後台</Link></small>
    </section>
  </main>;
}
