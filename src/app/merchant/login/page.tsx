"use client";

import Link from "next/link";
import { FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { isCaptchaError } from "@/lib/captcha-config.mjs";
import { CAPTCHA_ENABLED, CAPTCHA_REQUIRED_MESSAGE, CaptchaField, captchaFailureMessage, type CaptchaHandle } from "../captcha-field";
import { merchantLandingPath } from "@/lib/merchant-landing";
import "./login.css";

export default function MerchantLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const captcha = useRef<CaptchaHandle>(null);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("error") === "link") {
      setError("驗證或重設連結已失效，請重新申請。");
    }
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (CAPTCHA_ENABLED && !captchaToken) { setError(CAPTCHA_REQUIRED_MESSAGE); return; }
    setBusy(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: authError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
        ...(captchaToken ? { options: { captchaToken } } : {}),
      });
      if (authError) throw authError;
      // New owners without a live store go to store setup instead of an empty order page.
      router.replace(await merchantLandingPath(supabase));
      router.refresh();
    } catch (caught) {
      setError(isCaptchaError(caught) ? captchaFailureMessage() : "登入失敗，請確認帳號、密碼及 Supabase Auth 設定。");
      // A token is single-use; get a fresh one for the next try. On success we navigate away.
      captcha.current?.reset();
    } finally {
      setBusy(false);
    }
  }

  return <main className="merchant-login-shell">
    <section className="merchant-login-card">
      <Link className="merchant-login-brand" href="/">好在有食光</Link>
      <span className="merchant-login-kicker">MERCHANT PORTAL</span>
      <h1>店家管理登入</h1>
      <p>登入後即可查看所屬店家的訂單。店員帳號由店家負責人邀請。</p>
      <form onSubmit={submit}>
        <label>電子郵件<input type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} /></label>
        <label>密碼<input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} /></label>
        <CaptchaField ref={captcha} onToken={setCaptchaToken} />
        {error && <p className="merchant-login-error" role="alert">{error}</p>}
        <button type="submit" disabled={busy}>{busy ? "登入中…" : "登入管理後台"}</button>
      </form>
      <div className="merchant-login-links"><Link href="/merchant/forgot-password">忘記密碼</Link><Link href="/merchant/signup">想開店？註冊店家帳號</Link></div>
      <small>新註冊的店家需經平台審核，通過後顧客才看得到。</small>
    </section>
  </main>;
}
