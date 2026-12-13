"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { shouldPollDocument, STOREFRONT_POLL_INTERVAL_MS } from "@/lib/polling-policy.mjs";
import { LEGAL_PAGES_DRAFT } from "@/lib/legal";
import "./storefront.css";

type ModifierOption = { id: string; name: string; price_delta: number; sort_order: number };
type ModifierGroup = {
  id: string; name: string; selection_type: "single" | "multiple"; is_required: boolean;
  min_selections: number; max_selections: number; sort_order: number; options: ModifierOption[];
};
type MenuItem = { id: string; category_id: string; name: string; description: string; price: number; is_available: boolean; sort_order: number; modifierGroups: ModifierGroup[] };
type StoreCategory = { id: string; name: string; sort_order: number; is_active: boolean };
type StoreTenant = { id: string; name: string; slug: string; phone: string | null; address: string | null; area_label?: string | null; tagline?: string | null };
type CartSelection = { groupId: string; optionIds: string[] };
type CartLine = { key: string; item: MenuItem; quantity: number; selections: CartSelection[]; unitPrice: number; invalid?: boolean };
type StoreSettings = { is_accepting_orders: boolean; prep_time_minutes: number; weekly_hours: Record<string, { open: string; close: string }[]>; closed_dates: string[] };
type ConfirmedOrder = { order_number: number; total: number; tracking_token: string };

const money = (value: number) => "NT$" + Math.round(value).toLocaleString("zh-TW");
const deltaMoney = (value: number) => value > 0 ? "+" + money(value) : value < 0 ? "-" + money(Math.abs(value)) : "不加價";
const selectedIds = (selections: CartSelection[], groupId: string) => selections.find(item => item.groupId === groupId)?.optionIds || [];

function calculateConfiguredPrice(item: MenuItem, selections: CartSelection[]): number | null {
  let total = item.price;
  for (const selection of selections) {
    const group = item.modifierGroups.find(candidate => candidate.id === selection.groupId);
    if (!group) return null;
    const chosen = selection.optionIds.map(id => group.options.find(option => option.id === id));
    if (chosen.some(option => !option)) return null;
    total += chosen.reduce((sum, option) => sum + (option?.price_delta || 0), 0);
  }
  return total >= 0 ? total : null;
}

function selectionsAreValid(item: MenuItem, selections: CartSelection[]) {
  if (new Set(selections.map(selection => selection.groupId)).size !== selections.length) return false;
  for (const group of item.modifierGroups) {
    const ids = selectedIds(selections, group.id);
    if (new Set(ids).size !== ids.length || ids.some(id => !group.options.some(option => option.id === id))) return false;
    if (ids.length < (group.is_required ? group.min_selections : 0) || ids.length > group.max_selections) return false;
    if (group.selection_type === "single" && ids.length > 1) return false;
  }
  return selections.every(selection => item.modifierGroups.some(group => group.id === selection.groupId));
}

function selectionSummary(item: MenuItem, selections: CartSelection[]) {
  return selections.flatMap(selection => {
    const group = item.modifierGroups.find(candidate => candidate.id === selection.groupId);
    if (!group) return [];
    const names = selection.optionIds.map(id => group.options.find(option => option.id === id)?.name).filter(Boolean);
    return names.length ? [group.name + "：" + names.join("、")] : [];
  }).join(" · ");
}

export default function StorefrontPage() {
  const params = useParams<{ slug: string }>();
  const [categories, setCategories] = useState<StoreCategory[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [tenant, setTenant] = useState<StoreTenant | null>(null);
  const [activeCategory, setActiveCategory] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [fulfillment, setFulfillment] = useState<"takeaway" | "dine_in">("takeaway");
  const [tableLabel, setTableLabel] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [note, setNote] = useState("");
  const [showCart, setShowCart] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [checkoutError, setCheckoutError] = useState("");
  const [confirmedOrder, setConfirmedOrder] = useState<ConfirmedOrder | null>(null);
  const [storeSettings, setStoreSettings] = useState<StoreSettings | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsError, setSettingsError] = useState(false);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [selectedProduct, setSelectedProduct] = useState<MenuItem | null>(null);
  const [selectedOptions, setSelectedOptions] = useState<Record<string, string[]>>({});

  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const savedKey = window.sessionStorage.getItem("haoshiguang_checkout_idempotency:" + params.slug);
    if (savedKey) setIdempotencyKey(savedKey);
  }, [params.slug]);

  useEffect(() => {
    let active = true;
    let hasLoaded = false;
    const refreshStorefront = async () => {
      try {
        const response = await fetch("/api/store-settings?slug=" + encodeURIComponent(params.slug), { cache: "no-store" });
        const result = await response.json() as {
          tenant?: StoreTenant; settings?: StoreSettings; categories?: StoreCategory[]; products?: Omit<MenuItem, "modifierGroups">[];
          modifierGroupsByProduct?: Record<string, ModifierGroup[]>;
        };
        if (!response.ok || !result.settings || !result.tenant) throw new Error("storefront_unavailable");
        if (!active) return;
        const nextCategories = result.categories || [];
        const nextProducts: MenuItem[] = (result.products || []).map(product => ({
          ...product, modifierGroups: result.modifierGroupsByProduct?.[product.id] || [],
        }));
        setTenant(result.tenant);
        setStoreSettings(result.settings);
        setCategories(nextCategories);
        setMenuItems(nextProducts);
        setActiveCategory(current => nextCategories.some(category => category.id === current) ? current : nextCategories[0]?.id || "");
        setCart(current => current.flatMap(line => {
          const item = nextProducts.find(product => product.id === line.item.id);
          if (!item) return [];
          const price = calculateConfiguredPrice(item, line.selections);
          return [{ ...line, item, unitPrice: price ?? line.unitPrice, invalid: price === null || !selectionsAreValid(item, line.selections) }];
        }));
        setSettingsError(false);
      } catch {
        if (active && !hasLoaded) setSettingsError(true);
      } finally {
        if (active) { hasLoaded = true; setSettingsLoading(false); }
      }
    };
    const refreshWhenVisible = () => { if (shouldPollDocument(document.visibilityState)) void refreshStorefront(); };
    void refreshStorefront();
    const interval = window.setInterval(refreshWhenVisible, STOREFRONT_POLL_INTERVAL_MS);
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      active = false; window.clearInterval(interval);
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [params.slug]);

  const isOpenNow = useMemo(() => {
    if (!storeSettings || !storeSettings.is_accepting_orders) return false;
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(clockNow));
    const get = (type: string) => parts.find(part => part.type === type)?.value || "";
    const date = get("year") + "-" + get("month") + "-" + get("day");
    if (storeSettings.closed_dates.includes(date)) return false;
    if (!Object.keys(storeSettings.weekly_hours || {}).length) return true;
    const day = get("weekday").toLowerCase().slice(0, 3);
    const time = get("hour") + ":" + get("minute");
    return (storeSettings.weekly_hours[day] || []).some(slot => time >= slot.open && time < slot.close);
  }, [storeSettings, clockNow]);

  const visibleItems = menuItems.filter(item => item.category_id === activeCategory);
  const activeCategoryName = categories.find(category => category.id === activeCategory)?.name || "";
  const count = cart.reduce((sum, line) => sum + line.quantity, 0);
  const subtotal = useMemo(() => cart.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0), [cart]);
  const modalSelections: CartSelection[] = selectedProduct
    ? selectedProduct.modifierGroups.map(group => ({ groupId: group.id, optionIds: selectedOptions[group.id] || [] })).filter(selection => selection.optionIds.length > 0)
    : [];
  const modalPrice = selectedProduct ? calculateConfiguredPrice(selectedProduct, modalSelections) : null;
  const modalValid = Boolean(selectedProduct && selectionsAreValid(selectedProduct, modalSelections) && modalPrice !== null);

  function invalidateCheckoutAttempt() {
    if (!idempotencyKey) return;
    setIdempotencyKey("");
    window.sessionStorage.removeItem("haoshiguang_checkout_idempotency:" + params.slug);
  }

  function addConfigured(item: MenuItem, selections: CartSelection[]) {
    const unitPrice = calculateConfiguredPrice(item, selections);
    if (unitPrice === null || !selectionsAreValid(item, selections)) return;
    invalidateCheckoutAttempt();
    const normalized = selections.map(selection => ({ groupId: selection.groupId, optionIds: [...selection.optionIds].sort() }))
      .sort((a, b) => a.groupId.localeCompare(b.groupId));
    const key = item.id + ":" + JSON.stringify(normalized);
    setCart(current => {
      const found = current.find(line => line.key === key);
      if (found) return current.map(line => line.key === key ? { ...line, quantity: line.quantity + 1, unitPrice, invalid: false } : line);
      return [...current, { key, item, quantity: 1, selections: normalized, unitPrice }];
    });
  }

  function add(item: MenuItem) {
    if (item.modifierGroups.length) {
      setSelectedProduct(item);
      setSelectedOptions({});
      return;
    }
    addConfigured(item, []);
  }

  function toggleOption(group: ModifierGroup, optionId: string) {
    setSelectedOptions(current => {
      const chosen = current[group.id] || [];
      if (group.selection_type === "single") return { ...current, [group.id]: chosen[0] === optionId ? [] : [optionId] };
      if (chosen.includes(optionId)) return { ...current, [group.id]: chosen.filter(id => id !== optionId) };
      if (chosen.length >= group.max_selections) return current;
      return { ...current, [group.id]: [...chosen, optionId] };
    });
  }

  async function submitOrder() {
    setCheckoutError("");
    if (settingsLoading || settingsError || !isOpenNow) return setCheckoutError("店家目前未開放線上接單，請稍後再試。");
    if (cart.length === 0) return setCheckoutError("請先選擇餐點。");
    if (cart.some(line => line.invalid || !selectionsAreValid(line.item, line.selections))) return setCheckoutError("購物車中的商品規格已變更，請重新選擇。");
    if (!customerName.trim() || !customerPhone.trim()) return setCheckoutError("請填寫稱呼及聯絡電話。");
    if (fulfillment === "dine_in" && !tableLabel.trim()) return setCheckoutError("內用請填寫桌號。");
    setSubmitting(true);
    try {
      const requestKey = idempotencyKey || crypto.randomUUID();
      if (!idempotencyKey) setIdempotencyKey(requestKey);
      window.sessionStorage.setItem("haoshiguang_checkout_idempotency:" + params.slug, requestKey);
      const response = await fetch("/api/orders", {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": requestKey },
        body: JSON.stringify({
          storeSlug: params.slug, customerName, customerPhone, fulfillment, tableLabel, note,
          items: cart.map(line => ({
            productId: line.item.id, quantity: line.quantity,
            selections: line.selections.map(selection => ({ groupId: selection.groupId, optionIds: selection.optionIds })),
          })),
        }),
      });
      const result = await response.json() as { order?: ConfirmedOrder; error?: string };
      if (!response.ok || !result.order) throw new Error(result.error || "訂單建立失敗，請稍後再試。");
      const confirmedTotal = Number(result.order.total);
      if (!Number.isFinite(confirmedTotal) || confirmedTotal < 0) throw new Error("訂單已送出，但金額資料異常，請聯絡店家確認。");
      if (typeof result.order.tracking_token !== "string" || !/^[a-f0-9]{64}$/.test(result.order.tracking_token)) {
        throw new Error("訂單已送出，但查詢連結資料異常，請聯絡店家確認。");
      }
      setConfirmedOrder({ ...result.order, total: confirmedTotal });
      setCart([]); setIdempotencyKey("");
      window.sessionStorage.removeItem("haoshiguang_checkout_idempotency:" + params.slug);
    } catch (error) {
      setCheckoutError(error instanceof Error ? error.message : "網路連線異常，請稍後再試。");
    } finally { setSubmitting(false); }
  }

  function changeQuantity(key: string, delta: number) {
    invalidateCheckoutAttempt();
    setCart(current => current.map(line => line.key === key ? { ...line, quantity: line.quantity + delta } : line).filter(line => line.quantity > 0));
  }

  if (settingsError && !tenant) return <main className="order-shell"><section className="store-option-note"><strong>店家資訊暫時無法讀取</strong><span>請稍後重新整理頁面。</span></section></main>;

  return <main className="order-shell">
    <header className="store-header"><Link className="store-brand" href="/">好在有食光</Link><span className="store-header-note">線上點餐 · PICK UP SOMETHING GOOD</span><button className="cart-mobile" onClick={() => setShowCart(!showCart)} aria-label="開啟購物車">購物車 <b>{count}</b></button></header>
    <section className="store-hero"><div className="store-hero-copy"><span className="eyebrow">{tenant?.area_label?.trim() || "線上點餐 · 到店取餐"}</span><h1>{tenant?.name || "好在有食光店家"}</h1><p>{tenant?.tagline?.trim() || "線上選好餐點，送出後到店取餐、現場付款。"}</p><div className="store-meta"><span>⌖ {tenant?.address || "店家地址尚未設定"}</span>{tenant?.phone && <a href={"tel:" + tenant.phone}>☎ {tenant.phone}</a>}</div><div className={"store-order-status " + (settingsLoading ? "loading" : isOpenNow ? "open" : "closed")} role="status">{settingsLoading ? "正在確認營業狀態…" : settingsError ? "營業資訊暫時無法讀取" : isOpenNow ? "線上接單中 · 預計備餐 " + (storeSettings?.prep_time_minutes ?? 20) + " 分鐘" : "目前暫停線上接單"}</div></div><div className="hero-stamp"><span>好在有食光</span><b>GOOD<br/>FOOD<br/>GOOD DAY</b></div></section>
    <div className="store-layout">
      <section className="menu-section"><div className="section-heading"><div><span className="eyebrow">OUR MENU</span><h2>今天想吃點什麼？</h2></div><span className="menu-count">{menuItems.length} 道好味道</span></div>
        <nav className="category-tabs" aria-label="菜單分類">{categories.map(category=><button key={category.id} className={activeCategory===category.id?"active":""} onClick={()=>setActiveCategory(category.id)}>{category.name}</button>)}</nav>
        <div className="menu-grid">{visibleItems.map(item=><article className="menu-card" key={item.id}><div className="dish-art" aria-hidden="true"><span>{activeCategoryName==="小菜"?"🥢":activeCategoryName.includes("飯")?"🍚":"🍜"}</span></div><div className="dish-info"><div className="dish-title-row"><h3>{item.name}</h3><strong>{money(item.price)}</strong></div>{item.description?<p>{item.description}</p>:<p className="dish-subtle">店家每日新鮮製作</p>}{item.modifierGroups.length>0&&<small className="modifier-hint">{item.modifierGroups.length} 組規格可選</small>}<button className="add-button" onClick={()=>add(item)} disabled={!isOpenNow||settingsLoading} aria-label={"加入"+item.name}>＋ {item.modifierGroups.length?"選規格":"加入"}</button></div></article>)}</div>
      </section>
      <aside className={"cart-panel "+(showCart?"cart-open":"")}><div className="cart-heading"><div><span className="eyebrow">YOUR ORDER</span><h2>訂單明細</h2></div><span className="cart-count">{count} 件</span></div>
        {cart.length===0?<div className="empty-cart"><span>🥣</span><strong>購物車還是空的</strong><p>選幾道喜歡的餐點，開始今天的美味。</p></div>:<div className="cart-lines">{cart.map(line=><div className="cart-line" key={line.key}><div className="cart-line-main"><strong>{line.item.name}</strong><span>{money(line.unitPrice)} / 份</span>{selectionSummary(line.item,line.selections)&&<small>{selectionSummary(line.item,line.selections)}</small>}{line.invalid&&<small className="cart-invalid">規格已更新，請重新選擇</small>}</div><div className="quantity-control"><button onClick={()=>changeQuantity(line.key,-1)} aria-label={"減少"+line.item.name}>−</button><b>{line.quantity}</b><button onClick={()=>changeQuantity(line.key,1)} aria-label={"增加"+line.item.name}>＋</button></div></div>)}</div>}
        <div className="cart-form"><label className="field-label">取餐方式</label><div className="fulfillment-switch"><button className={fulfillment==="takeaway"?"selected":""} onClick={()=>{invalidateCheckoutAttempt();setFulfillment("takeaway");}}>外帶</button><button className={fulfillment==="dine_in"?"selected":""} onClick={()=>{invalidateCheckoutAttempt();setFulfillment("dine_in");}}>內用</button></div>
          {fulfillment==="dine_in"&&<label className="field-label">桌號<input value={tableLabel} onChange={e=>{invalidateCheckoutAttempt();setTableLabel(e.target.value);}} placeholder="請輸入桌號"/></label>}
          <label className="field-label">稱呼<input value={customerName} onChange={e=>{invalidateCheckoutAttempt();setCustomerName(e.target.value);}} placeholder="怎麼稱呼您？"/></label>
          <label className="field-label">聯絡電話<input value={customerPhone} onChange={e=>{invalidateCheckoutAttempt();setCustomerPhone(e.target.value);}} inputMode="tel" placeholder="方便店家聯絡"/></label>
          <label className="field-label">備註（選填）<textarea value={note} onChange={e=>{invalidateCheckoutAttempt();setNote(e.target.value);}} placeholder="例如：不要香菜、餐具不用..." rows={2}/></label>
        </div>
        <div className="cart-total"><span>商品小計</span><strong>{money(subtotal)}</strong></div>
        {confirmedOrder?<div className="checkout-result" role="status"><strong>訂單已建立</strong><b>訂單編號 #{confirmedOrder.order_number}</b><span>應付金額 {money(confirmedOrder.total)}</span><small>目前僅支援現場付款。請使用下方專屬連結查看訂單進度。</small><Link className="track-order-link" href={"/order/"+confirmedOrder.tracking_token}>查看訂單進度 →</Link><button onClick={()=>setConfirmedOrder(null)}>繼續點餐</button></div>:<><button className="checkout-button" onClick={submitOrder} disabled={submitting||settingsLoading||settingsError||!isOpenNow||cart.length===0||cart.some(line=>line.invalid)}>{submitting?"正在送出…":"送出訂單"} <span>→</span></button>{checkoutError&&<p className="checkout-error" role="alert">{checkoutError}</p>}{!LEGAL_PAGES_DRAFT&&<p className="checkout-consent">送出訂單即表示您同意<Link href="/terms">服務條款</Link>，並已閱讀<Link href="/privacy">隱私權政策</Link>。</p>}<p className="checkout-hint">{settingsLoading?"正在確認店家營業狀態…":settingsError?"暫時無法確認營業資訊，請稍後重試。":!isOpenNow?"店家目前未開放線上接單，您可以先瀏覽菜單。":"預計備餐時間約 "+(storeSettings?.prep_time_minutes??20)+" 分鐘。送出後會建立待確認訂單；目前僅支援現場付款。"}</p></>}
      </aside>
    </div>
    {selectedProduct&&<div className="modifier-modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSelectedProduct(null);}}><section className="modifier-modal" role="dialog" aria-modal="true" aria-labelledby="modifier-modal-title"><header><div><span className="eyebrow">CUSTOMIZE YOUR ORDER</span><h2 id="modifier-modal-title">{selectedProduct.name}</h2><p>基本價格 {money(selectedProduct.price)}</p></div><button type="button" aria-label="關閉規格選擇" onClick={()=>setSelectedProduct(null)}>×</button></header>
      <div className="modifier-modal-groups">{selectedProduct.modifierGroups.map(group=>{const chosen=selectedOptions[group.id]||[];return <fieldset key={group.id}><legend>{group.name}<small>{group.is_required?"必選":"選填"} · {group.selection_type==="single"?"單選":"最多 "+group.max_selections+" 項"}</small></legend>{group.selection_type==="single"&&!group.is_required&&<label><input type="radio" name={"modifier-"+group.id} checked={chosen.length===0} onChange={()=>setSelectedOptions(current=>({...current,[group.id]:[]}))}/><span>不選擇</span><strong>不加價</strong></label>}{group.options.map(option=><label key={option.id}><input type={group.selection_type==="single"?"radio":"checkbox"} name={"modifier-"+group.id} checked={chosen.includes(option.id)} onChange={()=>toggleOption(group,option.id)}/><span>{option.name}</span><strong>{deltaMoney(option.price_delta)}</strong></label>)}</fieldset>;})}</div>
      <footer><div><span>單份金額</span><strong>{modalPrice===null?"—":money(modalPrice)}</strong></div><button disabled={!modalValid||!isOpenNow} onClick={()=>{addConfigured(selectedProduct,modalSelections);setSelectedProduct(null);setShowCart(true);}}>加入購物車</button></footer>
    </section></div>}
    <footer className="store-footer"><strong>好在有食光</strong><span>讓每一餐，都剛剛好。</span><small>線上點餐，到店現場付款。</small><nav className="legal-links" aria-label="法律資訊"><Link href="/terms">服務條款</Link><Link href="/privacy">隱私權政策</Link></nav></footer>
  </main>;
}
