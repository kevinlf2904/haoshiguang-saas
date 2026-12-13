"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import "../login/login.css";

export default function MerchantResetPasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [hasSession, setHasSession] = useState<boolean | null>(null);

  useEffect(() => {
    createSupabaseBrowserClient().auth.getUser()
      .then(({ data }) => setHasSession(Boolean(data.user)))
      .catch(() => setHasSession(false));
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (password.length < 8) { setError("密碼至少需要 8 個字元。"); return; }
    if (password !== confirm) { setError("兩次輸入的密碼不一致。"); return; }
    setBusy(true);
    try {
      const { error: authError } = await createSupabaseBrowserClient().auth.updateUser({ password });
      if (authError) throw authError;
      router.replace("/merchant/orders");
      router.refresh();
    } catch {
      setError("更新密碼失敗，連結可能已過期，請重新申請。");
    } finally {
      setBusy(false);
    }
  }

  return <main className="merchant-login-shell">
    <section className="merchant-login-card">
      <Link className="merchant-login-brand" href="/">好食光</Link>
      <span className="merchant-login-kicker">NEW PASSWORD</span>
      <h1>設定新密碼</h1>
      {hasSession === false
        ? <p>重設連結已失效或已使用過。請 <Link href="/merchant/forgot-password">重新寄送重設密碼信</Link>。</p>
        : <form onSubmit={submit}>
          <label>新密碼（至少 8 個字元）<input type="password" autoComplete="new-password" required minLength={8} value={password} onChange={event => setPassword(event.target.value)} /></label>
          <label>再輸入一次新密碼<input type="password" autoComplete="new-password" required minLength={8} value={confirm} onChange={event => setConfirm(event.target.value)} /></label>
          {error && <p className="merchant-login-error" role="alert">{error}</p>}
          <button type="submit" disabled={busy || hasSession === null}>{busy ? "更新中…" : "更新密碼"}</button>
        </form>}
    </section>
  </main>;
}
