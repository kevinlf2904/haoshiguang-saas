"use client";

import { useCallback, useEffect, useState } from "react";

type PushState =
  | "loading"
  | "unsupported"
  | "ios-needs-home-screen"
  | "not-configured"
  | "denied"
  | "off"
  | "on"
  | "error";

function base64UrlToUint8Array(value: string) {
  const padded = (value + "=".repeat((4 - (value.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  return Uint8Array.from(raw, character => character.charCodeAt(0));
}

function isIos() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function isStandalone() {
  return window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

async function saveSubscription(subscription: PushSubscription) {
  const json = subscription.toJSON();
  const response = await fetch("/api/merchant/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(result.error || "無法儲存推播設定。");
  }
}

/**
 * Lets a merchant turn on Web Push for this device, so new orders arrive even
 * when the order page is closed or the phone is locked.
 */
export default function PushSetup() {
  const [state, setState] = useState<PushState>("loading");
  const [publicKey, setPublicKey] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [opsAlerts, setOpsAlerts] = useState(false);

  const refresh = useCallback(async () => {
    const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    if (!supported) {
      setState(isIos() && !isStandalone() ? "ios-needs-home-screen" : "unsupported");
      return;
    }
    try {
      const response = await fetch("/api/merchant/push", { cache: "no-store" });
      const result = await response.json() as { configured?: boolean; publicKey?: string | null; receivesOpsAlerts?: boolean };
      if (!response.ok || !result.configured || !result.publicKey) { setState("not-configured"); return; }
      setPublicKey(result.publicKey);
      setOpsAlerts(Boolean(result.receivesOpsAlerts));
      if (Notification.permission === "denied") { setState("denied"); return; }
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription && Notification.permission === "granted") {
        // Re-save quietly so the server keeps this device even if its record was removed.
        await saveSubscription(subscription).catch(() => {});
        setState("on");
      } else {
        setState("off");
      }
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function enable() {
    setBusy(true);
    setMessage("");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") { setState(permission === "denied" ? "denied" : "off"); return; }
      const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      const subscription = existing || await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToUint8Array(publicKey),
      });
      await saveSubscription(subscription);
      setState("on");
      setMessage("已開啟。可以按「傳送測試通知」確認這台裝置收得到。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "開啟推播失敗，請再試一次。");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setMessage("");
    try {
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await fetch("/api/merchant/push", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }
      setState("off");
      setMessage("這台裝置已關閉推播。");
    } catch {
      setMessage("關閉推播失敗，請再試一次。");
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/merchant/push/test", { method: "POST" });
      const result = await response.json() as { sent?: number; error?: string };
      if (!response.ok) throw new Error(result.error || "測試通知送出失敗。");
      setMessage(result.sent ? "測試通知已送出，請看看裝置有沒有跳出通知。" : "沒有裝置收到測試通知，請關閉後重新開啟推播。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "測試通知送出失敗。");
    } finally {
      setBusy(false);
    }
  }

  const hint: Record<PushState, string> = {
    loading: "正在檢查手機推播…",
    unsupported: "這個瀏覽器不支援推播通知，請改用手機的 Chrome 或電腦的 Chrome／Edge。",
    "ios-needs-home-screen": "iPhone 要先用 Safari 開啟本頁，按「分享」→「加入主畫面」，再從主畫面的「好在有食光店家」開啟，才能開啟推播。",
    "not-configured": "手機推播還沒在伺服器設定，暫時只能用本頁的提示音。",
    denied: "這個瀏覽器已封鎖本網站的通知，請到瀏覽器或手機設定裡允許通知後再重新整理。",
    off: "開啟後，就算沒開著本頁或手機鎖定，也會收到新訂單通知。",
    on: opsAlerts ? "這台裝置會收到新訂單通知，以及系統錯誤通知。" : "這台裝置會收到新訂單通知。",
    error: "暫時無法檢查推播狀態，請重新整理再試。",
  };

  return (
    <section className="order-push-setup" aria-label="手機推播設定">
      <div className="order-push-text">
        <strong>手機推播</strong>
        <span>{hint[state]}</span>
        {message && <span className="order-push-message" role="status">{message}</span>}
      </div>
      <div className="order-toolbar-actions">
        {state === "off" && <button type="button" className="order-alert-toggle" disabled={busy} onClick={() => void enable()}>
          {busy ? "開啟中…" : "開啟手機推播"}
        </button>}
        {state === "on" && <>
          <button type="button" className="order-alert-toggle" disabled={busy} onClick={() => void sendTest()}>傳送測試通知</button>
          <button type="button" className="order-alert-toggle enabled" disabled={busy} onClick={() => void disable()}>關閉這台裝置的推播</button>
        </>}
      </div>
    </section>
  );
}
