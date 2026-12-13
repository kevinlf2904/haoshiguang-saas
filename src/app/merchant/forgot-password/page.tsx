"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import "../login/login.css";

export default function MerchantForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: authError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: window.location.origin + "/auth/confirm?next=/merchant/reset-password",
      });
      if (authError) throw authError;
      setSent(true);
    } catch {
      setError("目前無法寄出重設信，請稍後再試。");
    } finally {
      setBusy(false);
    }
  }

  return <main className="merchant-login-shell">
    <section className="merchant-login-card">
      <Link className="merchant-login-brand" href="/">好在有食光</Link>
      <span className="merchant-login-kicker">RESET PASSWORD</span>
      <h1>忘記密碼</h1>
      {sent
        ? <p>如果 <strong>{email.trim()}</strong> 有註冊帳號，重設密碼的信已經寄出。請打開信中的連結設定新密碼。</p>
        : <form onSubmit={submit}>
          <label>註冊時使用的電子郵件<input type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} /></label>
          {error && <p className="merchant-login-error" role="alert">{error}</p>}
          <button type="submit" disabled={busy}>{busy ? "寄送中…" : "寄送重設密碼信"}</button>
        </form>}
      <small><Link href="/merchant/login">回到登入</Link></small>
    </section>
  </main>;
}
