import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL_CONTACT_EMAIL, LEGAL_LAST_UPDATED, LEGAL_OPERATOR_NAME, LEGAL_PAGES_DRAFT } from "@/lib/legal";
import { BrandName } from "@/app/_components/brand-name";

export const metadata: Metadata = { title: "服務條款｜好在有食光" };

export default function TermsPage() {
  return <main className="legal">
    <Link href="/" className="brand"><BrandName /></Link>
    <h1>服務條款</h1>
    <p className="legal-meta">最後更新：{LEGAL_LAST_UPDATED}</p>
    {LEGAL_PAGES_DRAFT && <p className="legal-draft" role="note">本頁為草稿，內容將於正式開放前確認。</p>}

    <h2>一、服務說明</h2>
    <p>好在有食光（以下稱「本平台」）由{LEGAL_OPERATOR_NAME}營運，提供餐飲店家線上點餐網頁與訂單管理工具。顧客透過各店家的點餐頁送出訂單後，由該店家確認、製作並提供餐點。本平台不是餐點的販售者，餐點內容、價格、份量與品質由各店家負責。</p>

    <h2>二、顧客點餐</h2>
    <ul>
      <li>送出訂單時，請提供正確的稱呼與聯絡電話，方便店家確認訂單或通知取餐。</li>
      <li>訂單送出後會先成為「等待店家確認」的訂單；店家接單後才算成立。店家可能因備料不足、休息或其他原因拒絕或取消訂單，並會盡量與您聯絡。</li>
      <li>目前僅支援到店現場付款。網頁上的金額以店家當時的價格計算；如與現場有出入，以店家說明為準。</li>
      <li>如需更改或取消訂單，請直接聯絡店家。</li>
      <li>點餐頁的營業時間、備餐時間由店家設定，僅供參考。</li>
    </ul>

    <h2>三、訂單查詢連結</h2>
    <p>送出訂單後會產生專屬的訂單進度查詢連結。持有連結的人都能看到該訂單的進度與明細，請勿轉傳給他人。</p>

    <h2>四、店家使用</h2>
    <ul>
      <li>店家應確保菜單、價格、營業時間、店家資料正確，並自行處理與顧客之間的交易、發票、退款與消費糾紛。</li>
      <li>店家帳號限店家本人及其授權人員使用，請妥善保管密碼。</li>
      <li>店家應依個人資料保護法妥善使用顧客資料，只用於處理訂單與聯絡顧客，不得作其他用途。</li>
    </ul>

    <h2>五、禁止行為</h2>
    <p>請勿以不實資料大量送單、干擾店家營運、嘗試入侵或濫用系統。本平台設有送單頻率限制，必要時可暫停相關使用。</p>

    <h2>六、服務變更與中斷</h2>
    <p>本平台目前為試營運階段，可能因維護、系統異常或外部服務（例如主機或資料庫供應商）中斷而暫時無法使用。本平台會盡力維持服務，但不保證服務不中斷或完全沒有錯誤。</p>

    <h2>七、責任限制</h2>
    <p>在法律允許的範圍內，本平台對因使用或無法使用本服務所生的間接損失不負賠償責任。餐點相關爭議請與店家聯絡。【責任範圍請自行確認，必要時諮詢專業人士】</p>

    <h2>八、條款修改</h2>
    <p>本平台可能修改本條款，修改後會更新本頁的「最後更新」日期。修改後繼續使用，視為同意修改後的條款。</p>

    <h2>九、準據法與聯絡方式</h2>
    <p>本條款以中華民國法律為準據法。如有疑問，請來信 <a href={`mailto:${LEGAL_CONTACT_EMAIL}`}>{LEGAL_CONTACT_EMAIL}</a>。</p>

    <nav className="legal-nav"><Link href="/privacy">隱私權政策</Link><Link href="/">回首頁</Link></nav>
  </main>;
}
