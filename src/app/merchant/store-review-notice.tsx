"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type Store = { tenant_id: string; name: string; status: string; role: string; review_note: string | null };

const noticeStyle = { margin: "0 0 16px", padding: "12px 16px", borderRadius: 8, fontSize: 13, lineHeight: 1.7 } as const;

// Tells an owner on the merchant pages when their store is still waiting for
// platform review, or when their application was rejected and can be resent.
export function StoreReviewNotice() {
  const [stores, setStores] = useState<Store[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/merchant/onboarding", { cache: "no-store" })
      .then(response => response.ok ? response.json() as Promise<{ stores?: Store[] }> : { stores: [] })
      .then(result => { if (!cancelled) setStores((result.stores || []).filter(store => store.role === "owner")); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  const pending = stores.filter(store => store.status === "pending_review");
  const hasLiveStore = stores.some(store => store.status === "active" || store.status === "pending_review");
  const rejected = hasLiveStore ? undefined : stores.find(store => store.status === "rejected");

  if (pending.length > 0) {
    return <div role="status" style={{ ...noticeStyle, background: "#fbf6e8", border: "1px solid #eadcb4" }}>
      「{pending.map(store => store.name).join("」、「")}」還在等平台審核，通過前顧客看不到店、也不能下單。你可以先建立菜單和營業時間。<Link href="/merchant/onboarding" style={{ color: "#194b3d", marginLeft: 6 }}>查看申請狀態</Link>
    </div>;
  }
  if (rejected) {
    return <div role="status" style={{ ...noticeStyle, background: "#fbefed", border: "1px solid #ecc9c4" }}>
      「{rejected.name}」的申請沒有通過{rejected.review_note ? `，原因：${rejected.review_note}` : ""}。<Link href="/merchant/onboarding" style={{ color: "#194b3d", marginLeft: 6 }}>修正後重新申請</Link>
    </div>;
  }
  return null;
}
