import Link from "next/link";
import { createClient } from "@supabase/supabase-js";

// Regenerated at most once a minute, so newly opened stores appear without a
// redeploy and the homepage does not query the database on every visit.
export const revalidate = 60;

type PublicStore = { slug: string; name: string; address: string | null };

async function loadPublicStores(): Promise<PublicStore[] | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  try {
    const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    // Anonymous reads only see active stores (tenants RLS: is_active).
    const { data, error } = await supabase.from("tenants")
      .select("slug,name,address").eq("is_active", true).order("name").limit(50);
    if (error) return null;
    return data || [];
  } catch {
    return null;
  }
}

export default async function HomePage() {
  const stores = await loadPublicStores();
  return <main className="shell">
    <div className="brand"><span className="brand-zh">好在有食光</span> <span className="brand-en">· HAOZAIYOU SHIGUANG</span></div>
    <section className="hero">
      <h1>讓每一餐，都剛剛好。</h1>
      <p>給台灣餐飲店家的線上點餐服務。<br/>每家店有自己的點餐網址，顧客線上點餐、到店取餐，店家在後台接單與管理菜單。</p>
      <span className="tag">試營運中</span><span className="tag">到店現場付款</span><span className="tag">繁體中文 · TWD</span>
    </section>
    <section className="panel">
      <h2>線上點餐店家</h2>
      {stores === null ? <p className="muted">店家清單暫時無法讀取，請稍後再試。</p>
        : stores.length === 0 ? <p className="muted">目前還沒有開放點餐的店家。</p>
        : <ul className="store-list">{stores.map(store => <li key={store.slug}>
            <Link href={"/store/" + store.slug}>{store.name} →</Link>
            {store.address && <span className="muted">{store.address}</span>}
          </li>)}</ul>}
    </section>
    <section className="panel">
      <h2>店家專區</h2>
      <p className="muted">已加入的店家可登入後台接單、更新菜單與營業時間。</p>
      <p><Link href="/merchant/login">店家登入 →</Link></p>
    </section>
    <footer className="home-footer"><span>好在有食光 · 讓每一餐，都剛剛好。</span><nav className="legal-links" aria-label="法律資訊"><Link href="/terms">服務條款</Link><Link href="/privacy">隱私權政策</Link></nav></footer>
  </main>;
}
