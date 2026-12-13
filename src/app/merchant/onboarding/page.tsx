"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { isValidStoreSlug, normalizeStoreSlug } from "@/lib/auth-redirect.mjs";
import "../login/login.css";
import "./onboarding.css";

type Store = {
  tenant_id: string; name: string; slug: string;
  status: "pending_review" | "active" | "rejected" | "suspended";
  submitted_at: string | null; reviewed_at: string | null; review_note: string | null; role: string;
};
type Availability = "available" | "invalid" | "reserved" | "taken";

const availabilityText: Record<Availability, string> = {
  available: "這個網址可以使用。",
  invalid: "只能用小寫英文、數字和連字號，長度 3 到 50 字，不能以連字號開頭或結尾。",
  reserved: "這個網址是系統保留字，請換一個。",
  taken: "這個網址已經有店家使用，請換一個。",
};

export default function MerchantOnboardingPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const slugRequest = useRef(0);
  const [email, setEmail] = useState("");
  const [emailConfirmed, setEmailConfirmed] = useState(false);
  const [stores, setStores] = useState<Store[]>([]);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const response = await fetch("/api/merchant/onboarding", { cache: "no-store" });
      if (response.status === 401) { router.replace("/merchant/login"); return; }
      const result = await response.json() as { email?: string; emailConfirmed?: boolean; stores?: Store[]; error?: string };
      if (!response.ok) throw new Error(result.error || "讀取失敗。");
      setEmail(result.email || "");
      setEmailConfirmed(Boolean(result.emailConfirmed));
      setStores(result.stores || []);
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "讀取失敗。");
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => { void load(); }, [load]);

  async function checkSlug() {
    const normalized = normalizeStoreSlug(slug);
    setSlug(normalized);
    if (!normalized) { setAvailability(null); return; }
    if (!isValidStoreSlug(normalized)) { setAvailability("invalid"); return; }
    // Ignore answers to older checks that arrive after a newer one.
    const requestId = ++slugRequest.current;
    try {
      const response = await fetch("/api/merchant/onboarding?slug=" + encodeURIComponent(normalized), { cache: "no-store" });
      const result = await response.json() as { availability?: Availability };
      if (requestId === slugRequest.current) setAvailability(result.availability || null);
    } catch {
      if (requestId === slugRequest.current) setAvailability(null);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!isValidStoreSlug(slug)) { setAvailability("invalid"); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/merchant/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, slug: normalizeStoreSlug(slug), phone, address }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "送出申請失敗。");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "送出申請失敗。");
    } finally {
      setBusy(false);
    }
  }

  // Only stores this account owns count here; being staff at another store
  // does not stop someone from opening their own.
  const owned = stores.filter(store => store.role === "owner");
  const current = owned.find(store => store.status !== "rejected");
  const lastRejected = owned.find(store => store.status === "rejected");

  return <main className="merchant-login-shell">
    <section className="merchant-login-card onboarding-card">
      <Link className="merchant-login-brand" href="/">好在有食光</Link>
      <span className="merchant-login-kicker">OPEN YOUR STORE</span>
      <h1>建立你的店家</h1>
      {loading ? <p>讀取中…</p> : loadError ? <>
        <p className="merchant-login-error" role="alert">{loadError}</p>
        <button type="button" className="onboarding-retry" onClick={() => { setLoading(true); void load(); }}>重新讀取</button>
      </> : !emailConfirmed ? <>
        <p>你的信箱 {email} 還沒驗證。請打開註冊時收到的驗證信，點連結後再回來。</p>
      </> : current ? <StoreStatus store={current} /> : <>
        {lastRejected && <div className="onboarding-notice is-rejected" role="status">
          <strong>「{lastRejected.name}」的申請沒有通過。</strong>
          {lastRejected.review_note && <span>原因：{lastRejected.review_note}</span>}
          <span>你可以修正資料後用新的網址重新申請。</span>
        </div>}
        <p>送出後平台會審核。審核通過前顧客看不到你的店，但你可以先建立菜單。</p>
        <form onSubmit={submit}>
          <label>店名<input required maxLength={60} value={name} onChange={event => setName(event.target.value)} placeholder="例如：老張麵店" /></label>
          <label>店家網址
            <span className="onboarding-slug"><span>/store/</span><input required maxLength={50} value={slug} onChange={event => { slugRequest.current += 1; setSlug(event.target.value); setAvailability(null); }} onBlur={() => void checkSlug()} placeholder="laozhang" autoCapitalize="off" autoCorrect="off" spellCheck={false} /></span>
            {availability && <span className={"onboarding-hint " + (availability === "available" ? "is-ok" : "is-bad")}>{availabilityText[availability]}</span>}
          </label>
          <label>聯絡電話<input required type="tel" maxLength={20} value={phone} onChange={event => setPhone(event.target.value)} placeholder="02-2345-6789" /></label>
          <label>店家地址<input required maxLength={200} value={address} onChange={event => setAddress(event.target.value)} /></label>
          {error && <p className="merchant-login-error" role="alert">{error}</p>}
          <button type="submit" disabled={busy || availability === "invalid" || availability === "reserved" || availability === "taken"}>{busy ? "送出中…" : "送出審核"}</button>
        </form>
      </>}
      <small><Link href="/merchant/login">回到登入</Link></small>
    </section>
  </main>;
}

function StoreStatus({ store }: { store: Store }) {
  if (store.status === "active") {
    return <>
      <div className="onboarding-notice is-active" role="status"><strong>「{store.name}」已經開通。</strong><span>記得到營業設定打開「接受訂單」，顧客才能下單。</span></div>
      <div className="onboarding-links"><Link href="/merchant/orders">前往接單頁</Link><Link href="/merchant/settings">營業設定</Link></div>
    </>;
  }
  if (store.status === "suspended") {
    return <div className="onboarding-notice is-rejected" role="status"><strong>「{store.name}」目前已暫停。</strong><span>如有疑問請聯絡平台。</span></div>;
  }
  return <>
    <div className="onboarding-notice" role="status">
      <strong>「{store.name}」審核中</strong>
      <span>店家網址：/store/{store.slug}</span>
      <span>審核通過前顧客看不到你的店，也無法下單。你可以先建立菜單和營業時間。</span>
    </div>
    <div className="onboarding-links"><Link href="/merchant/products">建立菜單</Link><Link href="/merchant/settings">營業時間</Link><Link href="/merchant/profile">店家資料</Link></div>
  </>;
}
