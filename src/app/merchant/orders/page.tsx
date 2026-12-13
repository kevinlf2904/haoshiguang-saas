"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { signOutMerchant } from "@/lib/merchant-sign-out";
import {
  MERCHANT_ORDERS_POLL_INTERVAL_MS,
  shouldPollDocument,
  type MerchantOrdersScope,
} from "@/lib/polling-policy.mjs";
import PushSetup from "./push-setup";
import "./orders.css";
import { StoreReviewNotice } from "../store-review-notice";

type OrderStatus = "pending" | "accepted" | "preparing" | "ready" | "completed" | "cancelled";
type OrderItem = { id: string; product_name: string; unit_price: number; quantity: number; line_total: number; order_item_options?: { group_name: string; option_name: string; price_delta: number }[] };
type MerchantOrder = {
  id: string; order_number: number; customer_name: string; customer_phone: string;
  fulfillment: "takeaway" | "dine_in"; table_label: string | null; note: string;
  status: OrderStatus; payment_status: string; total: number; created_at: string;
  order_items: OrderItem[];
};

const labels: Record<OrderStatus, string> = {
  pending: "待接單", accepted: "已接單", preparing: "製作中",
  ready: "可取餐", completed: "已完成", cancelled: "已取消",
};
// Mirrors the API and database transition guard: cancelling is allowed until the food is ready.
const cancellableStatuses: OrderStatus[] = ["pending", "accepted", "preparing"];
const nextAction: Partial<Record<OrderStatus, { status: OrderStatus; label: string }>> = {
  pending: { status: "accepted", label: "接受訂單" },
  accepted: { status: "preparing", label: "開始製作" },
  preparing: { status: "ready", label: "通知取餐" },
  ready: { status: "completed", label: "完成訂單" },
};

function money(value: number) {
  return new Intl.NumberFormat("zh-TW", { style: "currency", currency: "TWD", maximumFractionDigits: 0 }).format(value);
}

export default function MerchantOrdersPage() {
  const router = useRouter();
  const [orders, setOrders] = useState<MerchantOrder[]>([]);
  const [scope, setScope] = useState<MerchantOrdersScope>("active");
  const [activeOrdersTruncated, setActiveOrdersTruncated] = useState(false);
  const [activeOrdersLimit, setActiveOrdersLimit] = useState(500);
  const [filter, setFilter] = useState<"all" | OrderStatus>("all");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [alertsEnabled, setAlertsEnabled] = useState(false);
  const [newOrderIds, setNewOrderIds] = useState<string[]>([]);
  const seenOrderIds = useRef<Set<string> | null>(null);
  const scopeRef = useRef<MerchantOrdersScope>("active");
  const alertsEnabledRef = useRef(false);
  const audioContext = useRef<AudioContext | null>(null);
  const loadInFlight = useRef(false);
  const refreshQueued = useRef(false);
  const loadOrdersRef = useRef<() => void>(() => {});

  const loadOrders = useCallback(async (requestedScope?: MerchantOrdersScope) => {
    const targetScope = requestedScope ?? scopeRef.current;
    if (loadInFlight.current) {
      refreshQueued.current = true;
      return;
    }
    loadInFlight.current = true;
    setError("");
    try {
      const response = await fetch(`/api/merchant/orders?scope=${encodeURIComponent(targetScope)}`, { cache: "no-store" });
      if (response.status === 401) { router.replace("/merchant/login"); return; }
      const result = await response.json() as {
        orders?: MerchantOrder[];
        activeOrdersTruncated?: boolean;
        activeOrdersLimit?: number;
        error?: string;
      };
      if (!response.ok) throw new Error(result.error || "無法載入訂單。");
      setActiveOrdersTruncated(Boolean(result.activeOrdersTruncated));
      if (typeof result.activeOrdersLimit === "number" && result.activeOrdersLimit > 0) {
        setActiveOrdersLimit(result.activeOrdersLimit);
      }
      const nextOrders = result.orders || [];
      const previousIds = seenOrderIds.current;
      if (previousIds) {
        const arrivals = nextOrders.filter(order => order.status === "pending" && !previousIds.has(order.id));
        if (arrivals.length > 0) {
          setNewOrderIds(current => Array.from(new Set([...arrivals.map(order => order.id), ...current])));
          if (alertsEnabledRef.current) {
            try {
              if (audioContext.current) {
                const context = audioContext.current;
                if (context.state === "suspended") void context.resume();
                const oscillator = context.createOscillator();
                const gain = context.createGain();
                oscillator.type = "sine";
                oscillator.frequency.setValueAtTime(880, context.currentTime);
                gain.gain.setValueAtTime(0.0001, context.currentTime);
                gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + 0.025);
                gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.32);
                oscillator.connect(gain);
                gain.connect(context.destination);
                oscillator.start();
                oscillator.stop(context.currentTime + 0.34);
              }
            } catch {
              // Audio is optional; the visual new-order alert remains available.
            }
            try {
              if ("Notification" in window && Notification.permission === "granted") {
                for (const order of arrivals) {
                  new Notification("好在有食光｜收到新訂單", {
                    body: `訂單 #${order.order_number} · NT${Number(order.total).toLocaleString("zh-TW")}`,
                    tag: `haoshiguang-order-${order.id}`,
                  });
                }
              }
            } catch {
              // Notifications are optional; they must not block refreshing order data.
            }
          }
        }
      }
      seenOrderIds.current = new Set(nextOrders.map(order => order.id));
      setOrders(nextOrders);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "載入訂單時發生錯誤。");
    } finally {
      setLoading(false);
      loadInFlight.current = false;
      if (refreshQueued.current) {
        refreshQueued.current = false;
        loadOrdersRef.current();
      }
    }
  }, [router]);

  loadOrdersRef.current = () => { void loadOrders(); };

  useEffect(() => {
    const refreshWhenVisible = () => {
      if (shouldPollDocument(document.visibilityState)) void loadOrders();
    };
    void loadOrders();
    const interval = window.setInterval(refreshWhenVisible, MERCHANT_ORDERS_POLL_INTERVAL_MS);
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      if (audioContext.current) {
        void audioContext.current.close();
        audioContext.current = null;
      }
    };
  }, [loadOrders]);

  function toggleScope() {
    const nextScope: MerchantOrdersScope = scope === "active" ? "all" : "active";
    scopeRef.current = nextScope;
    setScope(nextScope);
    void loadOrders(nextScope);
  }

  async function enableAlerts() {
    alertsEnabledRef.current = true;
    setAlertsEnabled(true);
    // Start the permission request directly in the click gesture before awaiting audio.
    let permissionRequest: Promise<unknown> = Promise.resolve("unsupported");
    try {
      if ("Notification" in window) {
        permissionRequest = Notification.permission === "default"
          ? Notification.requestPermission()
          : Promise.resolve(Notification.permission);
      }
    } catch {
      // Some browser shells expose Notification but throw when permission is queried.
    }
    try {
      const AudioContextConstructor = window.AudioContext;
      if (AudioContextConstructor && !audioContext.current) {
        audioContext.current = new AudioContextConstructor();
        await audioContext.current.resume();
      }
    } catch {
      // Browser notification can still work if audio is unavailable.
    }
    try { await permissionRequest; } catch { /* Permission is optional. */ }
  }

  function disableAlerts() {
    alertsEnabledRef.current = false;
    setAlertsEnabled(false);
    if (audioContext.current) void audioContext.current.suspend();
  }

  async function patchOrder(order: MerchantOrder, change: { status: OrderStatus } | { paymentStatus: "paid" | "unpaid" }, fallbackError: string) {
    setBusyId(order.id);
    setError("");
    try {
      const response = await fetch("/api/merchant/orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: order.id, ...change }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || fallbackError);
      await loadOrders();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : fallbackError);
    } finally {
      setBusyId("");
    }
  }

  function updateStatus(order: MerchantOrder, status: OrderStatus) {
    return patchOrder(order, { status }, "訂單狀態更新失敗。");
  }

  function cancelOrder(order: MerchantOrder) {
    const message = order.status === "pending"
      ? `確定要拒絕訂單 #${order.order_number} 嗎？拒絕後無法復原。`
      : `確定要取消訂單 #${order.order_number} 嗎？取消後無法復原，請記得通知顧客。`;
    if (!window.confirm(message)) return;
    void updateStatus(order, "cancelled");
  }

  function updatePayment(order: MerchantOrder, paymentStatus: "paid" | "unpaid") {
    if (paymentStatus === "unpaid" && !window.confirm(`確定要把訂單 #${order.order_number} 改回未付款嗎？`)) return;
    void patchOrder(order, { paymentStatus }, "付款狀態更新失敗。");
  }

  async function signOut() {
    await signOutMerchant();
    router.replace("/merchant/login");
    router.refresh();
  }

  const visibleOrders = filter === "all" ? orders : orders.filter(order => order.status === filter);
  const pendingCount = orders.filter(order => order.status === "pending").length;

  return <main className="merchant-orders-shell">
    <header className="merchant-orders-header">
      <Link href="/" className="merchant-orders-brand">好在有食光 <span>店家管理</span></Link>
      <div><Link className="refresh-button" href="/merchant/products">商品管理</Link><Link className="refresh-button" href="/merchant/modifiers">規格與加購</Link><Link className="refresh-button" href="/merchant/settings">營業設定</Link><Link className="refresh-button" href="/merchant/profile">店家資料</Link><Link className="refresh-button" href="/merchant/members">會員管理</Link><button className="signout-button" onClick={signOut}>登出</button></div>
    </header>
    <StoreReviewNotice />
    <section className="merchant-orders-intro">
      <div><span className="merchant-orders-kicker">ORDER MANAGEMENT</span><h1>訂單管理</h1><p>即時查看顧客訂單，並更新備餐進度。</p></div>
      <div className="pending-counter"><strong>{pendingCount}</strong><span>筆待接單</span></div>
    </section>
    <section className="order-alert-toolbar" aria-label="新訂單提醒設定">
      <div className="order-refresh-status"><span className="order-live-dot" />每 30 秒自動更新 · 僅於此頁可見時檢查（{scope === "active" ? "進行中與近 24 小時" : "近 100 筆歷史訂單"}）</div>
      <div className="order-toolbar-actions">
        <button type="button" className="order-alert-toggle" onClick={toggleScope}>
          {scope === "active" ? "顯示歷史訂單" : "僅看進行中／近 24 小時"}
        </button>
        <button type="button" className={alertsEnabled ? "order-alert-toggle enabled" : "order-alert-toggle"} onClick={() => alertsEnabled ? disableAlerts() : void enableAlerts()}>
          {alertsEnabled ? "已開啟新單提示" : "開啟新單提示音／通知"}
        </button>
      </div>
    </section>
    <PushSetup />
    {newOrderIds.length > 0 && <div className="new-order-banner" role="status">
      <strong>收到 {newOrderIds.length} 筆新訂單</strong>
      <span>請查看下方待接單項目</span>
      <button type="button" onClick={() => setNewOrderIds([])}>知道了</button>
    </div>}
    <nav className="order-filters" aria-label="訂單狀態篩選">
      {(["all","pending","accepted","preparing","ready","completed","cancelled"] as const).map(value =>
        <button key={value} className={filter === value ? "active" : ""} onClick={() => setFilter(value)}>
          {value === "all" ? "全部訂單" : labels[value]}
        </button>
      )}
    </nav>
    {activeOrdersTruncated && <p className="merchant-orders-error" role="alert">目前進行中訂單已超過 {activeOrdersLimit} 筆安全上限，畫面僅顯示最新 {activeOrdersLimit} 筆進行中訂單；請優先消化既有訂單或聯繫系統管理員。</p>}
    {error && <p className="merchant-orders-error" role="alert">{error}</p>}
    {loading ? <div className="orders-empty">正在載入訂單…</div> : visibleOrders.length === 0 ?
      <div className="orders-empty"><strong>目前沒有符合條件的訂單</strong><span>新訂單送達後會顯示在這裡。</span></div> :
      <section className="merchant-order-list">
        {visibleOrders.map(order => {
          const action = nextAction[order.status];
          return <article className={"merchant-order-card" + (newOrderIds.includes(order.id) ? " is-new-order" : "")} key={order.id}>
            <div className="merchant-order-top">
              <div><span className="merchant-order-number">訂單 #{order.order_number}</span><span className={"order-status status-" + order.status}>{labels[order.status]}</span></div>
              <time dateTime={order.created_at}>{new Date(order.created_at).toLocaleString("zh-TW", { month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", hour12:false })}</time>
            </div>
            <div className="merchant-order-customer"><strong>{order.customer_name}</strong><a href={"tel:" + order.customer_phone}>{order.customer_phone}</a><span>{order.fulfillment === "dine_in" ? "內用 · " + (order.table_label || "未填桌號") : "外帶"}</span></div>
            <ul className="merchant-order-items">{order.order_items.map(item => <li key={item.id}><span>{item.product_name} × {item.quantity}{item.order_item_options?.length ? <small className="order-item-options">{item.order_item_options.map(option => option.group_name + "：" + option.option_name).join(" · ")}</small> : null}</span><strong>{money(item.line_total)}</strong></li>)}</ul>
            {order.note && <p className="merchant-order-note">備註：{order.note}</p>}
            <div className="merchant-order-bottom"><div><span className={"payment-badge " + (order.payment_status === "paid" ? "is-paid" : "is-unpaid")}>{order.payment_status === "paid" ? "已付款" : "未付款"}</span><strong>{money(order.total)}</strong></div>
              <div className="merchant-order-actions">
                {order.status !== "cancelled" && order.payment_status === "unpaid" && <button className="mark-paid" disabled={busyId === order.id} onClick={() => updatePayment(order, "paid")}>標記已付款</button>}
                {order.payment_status === "paid" && <button className="undo-paid" disabled={busyId === order.id} onClick={() => updatePayment(order, "unpaid")}>改回未付款</button>}
                {cancellableStatuses.includes(order.status) && <button className="reject-order" disabled={busyId === order.id} onClick={() => cancelOrder(order)}>{order.status === "pending" ? "拒絕" : "取消訂單"}</button>}
                {action && <button className="advance-order" disabled={busyId === order.id} onClick={() => void updateStatus(order, action.status)}>{busyId === order.id ? "更新中…" : action.label}</button>}
              </div>
            </div>
          </article>;
        })}
      </section>}
    <p className="merchant-orders-footnote">訂單資料依登入帳號的店家成員權限讀取；本頁不提供跨店查詢。付款狀態僅供店內記帳，不會向顧客收款或退款。</p>
  </main>;
}
