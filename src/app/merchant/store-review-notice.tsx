"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type Store = { tenant_id: string; name: string; status: string };

// Shows a short notice on merchant pages while one of the user's stores is
// still waiting for platform review, so owners know why customers cannot order.
export function StoreReviewNotice() {
  const [pending, setPending] = useState<Store[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/merchant/onboarding", { cache: "no-store" })
      .then(response => response.ok ? response.json() as Promise<{ stores?: Store[] }> : { stores: [] })
      .then(result => { if (!cancelled) setPending((result.stores || []).filter(store => store.status === "pending_review")); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  if (pending.length === 0) return null;
  return <div role="status" style={{ margin: "0 0 16px", padding: "12px 16px", borderRadius: 8, background: "#fbf6e8", border: "1px solid #eadcb4", fontSize: 13, lineHeight: 1.7 }}>
    「{pending.map(store => store.name).join("」、「")}」還在等平台審核，通過前顧客看不到店、也不能下單。你可以先建立菜單和營業時間。<Link href="/merchant/onboarding" style={{ color: "#194b3d", marginLeft: 6 }}>查看申請狀態</Link>
  </div>;
}
