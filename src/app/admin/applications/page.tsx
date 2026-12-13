"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import "./applications.css";

type Application = {
  tenant_id: string; name: string; slug: string; phone: string | null; address: string | null;
  status: string; submitted_at: string | null; reviewed_at: string | null; review_note: string | null;
  owner_email: string | null; product_count: number;
};
const tabs = [
  { status: "pending_review", label: "待審核" },
  { status: "active", label: "已通過" },
  { status: "rejected", label: "已退回" },
] as const;
const when = (value: string | null) => value ? new Date(value).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false }) : "—";

export default function AdminApplicationsPage() {
  const router = useRouter();
  const [status, setStatus] = useState<typeof tabs[number]["status"]>("pending_review");
  const [items, setItems] = useState<Application[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const loadRequest = useRef(0);

  const load = useCallback(async (nextStatus: string) => {
    // Switching tabs quickly must not let an older list overwrite the newer one.
    const requestId = ++loadRequest.current;
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/admin/applications?status=" + nextStatus, { cache: "no-store" });
      if (response.status === 401) { router.replace("/merchant/login"); return; }
      const result = await response.json() as { applications?: Application[]; error?: string };
      if (requestId !== loadRequest.current) return;
      if (!response.ok) throw new Error(result.error || "讀取失敗。");
      setItems(result.applications || []);
    } catch (cause) {
      if (requestId !== loadRequest.current) return;
      setItems([]);
      setError(cause instanceof Error ? cause.message : "讀取失敗。");
    } finally {
      if (requestId === loadRequest.current) setLoading(false);
    }
  }, [router]);

  useEffect(() => { void load(status); }, [load, status]);

  async function review(item: Application, decision: "approve" | "reject") {
    const note = (notes[item.tenant_id] || "").trim();
    if (decision === "reject" && !note) { setError("退回時請寫原因，店家會看到這段文字。"); return; }
    const question = decision === "approve"
      ? `確定通過「${item.name}」？通過後顧客就能看到 /store/${item.slug}。`
      : `確定退回「${item.name}」？`;
    if (!window.confirm(question)) return;
    setBusyId(item.tenant_id); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId: item.tenant_id, decision, note: note || null }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "審核失敗。");
      setNotice(decision === "approve" ? `已通過「${item.name}」。` : `已退回「${item.name}」。`);
      await load(status);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "審核失敗。");
    } finally {
      setBusyId("");
    }
  }

  return <main className="admin-apps-shell">
    <header className="admin-apps-header">
      <div><Link href="/" className="admin-apps-brand">好在有食光</Link><span>平台管理 · 店家申請</span></div>
      <Link href="/merchant/orders">回到店家後台</Link>
    </header>
    <nav className="admin-apps-tabs">
      {tabs.map(tab => <button key={tab.status} className={tab.status === status ? "is-current" : ""} onClick={() => setStatus(tab.status)}>{tab.label}</button>)}
    </nav>
    {error && <p className="admin-apps-error" role="alert">{error}</p>}
    {notice && <p className="admin-apps-notice" role="status">{notice}</p>}
    {loading ? <p className="admin-apps-empty">讀取中…</p> : items.length === 0 ? <p className="admin-apps-empty">目前沒有資料。</p> :
      <ul className="admin-apps-list">
        {items.map(item => <li key={item.tenant_id}>
          <div className="admin-apps-main">
            <strong>{item.name}</strong>
            <span>/store/{item.slug}</span>
            <span>申請人：{item.owner_email || "—"}</span>
            <span>電話：{item.phone || "—"}　地址：{item.address || "—"}</span>
            <span>送出：{when(item.submitted_at)}　菜單品項：{item.product_count}</span>
            {item.reviewed_at && <span>審核：{when(item.reviewed_at)}{item.review_note ? `　備註：${item.review_note}` : ""}</span>}
          </div>
          {item.status === "pending_review" && <div className="admin-apps-actions">
            <textarea maxLength={500} placeholder="備註（退回時必填，店家會看到）" value={notes[item.tenant_id] || ""} onChange={event => setNotes({ ...notes, [item.tenant_id]: event.target.value })} />
            <div>
              <button className="is-reject" disabled={busyId === item.tenant_id} onClick={() => void review(item, "reject")}>退回</button>
              <button className="is-approve" disabled={busyId === item.tenant_id} onClick={() => void review(item, "approve")}>通過並上架</button>
            </div>
          </div>}
        </li>)}
      </ul>}
  </main>;
}
