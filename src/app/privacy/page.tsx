import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL_CONTACT_EMAIL, LEGAL_LAST_UPDATED, LEGAL_OPERATOR_NAME, LEGAL_PAGES_DRAFT } from "@/lib/legal";
import { BrandName } from "@/app/_components/brand-name";

export const metadata: Metadata = { title: "隱私權政策｜好在有食光" };

export default function PrivacyPage() {
  return <main className="legal">
    <Link href="/" className="brand"><BrandName /></Link>
    <h1>隱私權政策</h1>
    <p className="legal-meta">最後更新：{LEGAL_LAST_UPDATED}</p>
    {LEGAL_PAGES_DRAFT && <p className="legal-draft" role="note">本頁為草稿，內容將於正式開放前確認。</p>}

    <p>好在有食光（以下稱「本平台」）由{LEGAL_OPERATOR_NAME}營運。本政策依個人資料保護法說明我們蒐集哪些資料、如何使用與保存，以及您的權利。</p>

    <h2>一、蒐集的資料</h2>
    <ul>
      <li><strong>顧客點餐：</strong>稱呼、聯絡電話、取餐方式、內用桌號、備註與訂購的餐點內容。</li>
      <li><strong>防止濫用：</strong>送單時的連線 IP 與電話號碼，會先經過單向加密（雜湊）再保存，用於限制短時間內大量送單。</li>
      <li><strong>店家帳號：</strong>店家登入用的 email、店家名稱、電話、地址等店家資料；若店家開啟新訂單通知，會保存瀏覽器提供的通知訂閱資訊。</li>
      <li><strong>瀏覽器儲存：</strong>點餐頁會在您的瀏覽器暫存送單識別碼，避免重複送單；店家後台使用登入所需的 Cookie。本平台目前沒有使用廣告或追蹤用的 Cookie。</li>
    </ul>

    <h2>二、使用目的</h2>
    <p>處理與完成訂單、讓店家聯絡您或通知取餐、提供訂單進度查詢、防止濫用與維護系統安全。我們不會出售您的個人資料，也不會用於行銷。</p>

    <h2>三、資料的提供對象</h2>
    <ul>
      <li>您下單的店家：可在店家後台看到您的稱呼、電話與訂單內容，用來處理訂單。</li>
      <li>系統服務供應商：本平台使用雲端主機（Netlify）與資料庫（Supabase）存放與處理資料，資料可能存放於中華民國境外的伺服器。【請確認資料庫所在地區】</li>
      <li>依法令或主管機關要求提供時。</li>
    </ul>

    <h2>四、保存期間</h2>
    <ul>
      <li>防止濫用的 IP 與電話雜湊：保存 24 小時後自動刪除。</li>
      <li>防止重複送單的紀錄：保存 7 天後自動刪除。</li>
      <li>訂單資料（含稱呼與電話）：目前保存供店家查帳與處理爭議。【請決定訂單資料的保存期限，例如 1 年或 2 年後刪除】</li>
    </ul>

    <h2>五、您的權利</h2>
    <p>依個人資料保護法第 3 條，您可以請求查詢、閱覽、製給複本、補充或更正、停止蒐集處理利用，或刪除您的個人資料。請聯絡您下單的店家，或來信 <a href={`mailto:${LEGAL_CONTACT_EMAIL}`}>{LEGAL_CONTACT_EMAIL}</a>。若您不提供稱呼與電話，將無法完成線上點餐。</p>

    <h2>六、資料安全</h2>
    <p>我們以存取權限控管、資料傳輸加密等方式保護資料。訂單查詢連結是專屬憑證，請勿轉傳給他人。</p>

    <h2>七、政策修改</h2>
    <p>本政策修改時會更新本頁的「最後更新」日期。</p>

    <nav className="legal-nav"><Link href="/terms">服務條款</Link><Link href="/">回首頁</Link></nav>
  </main>;
}
