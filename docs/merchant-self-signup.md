# 店家自助註冊與平台審核

店家可以自己註冊帳號、驗證信箱、填寫店家資料送出申請。平台管理員審核通過前，店家不會出現在顧客端，也無法接單。

## 流程

1. `/merchant/signup`：店家以 email 與密碼註冊（Supabase Auth `signUp`）。
2. 驗證信連結回到 `/auth/confirm?next=/merchant/onboarding`，完成驗證並登入。
3. `/merchant/onboarding`：填寫店名、店家網址（slug）、電話、地址，呼叫資料庫函式 `create_tenant_application`。
   - 店家建立為 `status = 'pending_review'`、`is_active = false`，營業設定 `is_accepting_orders = false`。
   - 申請人自動成為 owner，可以先建立菜單、營業時間與店家資料。
4. 平台管理員在 `/admin/applications` 審核：
   - 通過：`status = 'active'`、`is_active = true`，顧客即可看到店家頁。店家需自行到營業設定打開「接受訂單」。
   - 退回：必須填寫原因（店家看得到）。店家可用新的網址重新申請。
5. `/merchant/forgot-password` → 重設信 → `/auth/confirm?next=/merchant/reset-password` → 設定新密碼。

## 資料庫（migration `20261215000100_merchant_self_signup.sql`）

- `tenants` 新增 `status`、`created_by`、`submitted_at`、`reviewed_at`、`reviewed_by`、`review_note`。既有店家（老張麵店）預設為 `active`，不受影響。
- 約束：`is_active` 只有在 `status = 'active'` 時才能為 true。
- `reserved_tenant_slugs`：保留字（admin、api、merchant、store 等）。
- `platform_admins`：平台管理員名單，只能用 SQL（service role）新增，瀏覽器無法讀寫。
- 函式：`check_tenant_slug`、`create_tenant_application`（需已驗證 email、每帳號一間店、24 小時最多 3 次申請）、`list_my_tenant_applications`、`list_tenant_applications`、`review_tenant_application`。
- `tenants` 的公開讀取改為欄位授權：顧客端只讀得到店名、網址、電話、地址等欄位；申請人與審核紀錄不公開。
- `has_tenant_role` 改為只在店家狀態是審核中或已上架時成立：被退回或停權的店，負責人與管理者不能再修改菜單、設定或資料。
- 只有已上架的店可以邀請會員。每間店 24 小時最多寄出 10 封邀請信：API 在寄信前呼叫 `reserve_tenant_invite_email` 預留名額（只給 service role，資料庫以每店一把鎖排隊，同時送出的請求也不會超過；預留紀錄保留 7 天）。邀請紀錄的觸發器用同一把鎖再確認店家已上架，但不再計數，避免信已寄出卻記不進去。
- 審核中的店不能把「接受訂單」打開，通過後由店家自己打開。營業設定被刪掉再新增、或用 upsert 打開時，會回 `tenant_not_active`（API 顯示「店家通過平台審核後才能開始接單」）；建店時自動建立的那筆設定一律先關閉接單。瀏覽器端也沒有刪除營業設定的權限。

## 上線前要做（需要負責人同意，正式環境）

1. 在正式 Supabase 套用 migration `20261215000100_merchant_self_signup.sql`。
2. 新增平台管理員：`insert into public.platform_admins(user_id) values ('<管理員的 auth user id>');`
3. Supabase Auth 設定：
   - 開啟 Email signup，開啟 Confirm email。
   - 設定自訂 SMTP（Supabase 內建寄信只寄給組織成員，正式使用一定要換）。
   - Site URL 設為正式網址。Redirect URLs 只加入 `<正式網址>/auth/confirm**`，結尾的 `**` 讓帶 `?next=...` 的網址也能符合。
   - **不要把 Preview 網域加進正式專案。** Preview 部署跑的是各 PR 的程式碼，應連到獨立的 Supabase Preview 專案；Preview 網域（例如 `https://deploy-preview-*--haozai-shiguang.netlify.app/auth/confirm**`）只加在 Preview 專案。
   - 設定 Auth 的 Rate Limits（寄信數、註冊數），並開啟 CAPTCHA（Cloudflare Turnstile 或 hCaptcha）。註冊與忘記密碼由瀏覽器直接呼叫 Supabase Auth，任何人都能讓平台寄信到任意信箱，這兩項是寄信濫用的主要防線。註冊、登入、忘記密碼頁已接好 Cloudflare Turnstile，開啟步驟見下方「開啟 CAPTCHA」。
   - **必做：把「Confirm signup」與「Reset password」信件範本改成 token_hash 連結。** 預設範本走 PKCE（`code`），只能在同一個瀏覽器打開；在電腦註冊、用手機開信會失敗。改成下面這樣，任何裝置都能打開：

     Confirm signup：
     ```html
     <a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=/merchant/onboarding">驗證信箱並開始建立店家</a>
     ```

     Reset password：
     ```html
     <a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/merchant/reset-password">設定新密碼</a>
     ```
4. 在 Preview 環境走一次：註冊 → 收信驗證 → 建店 → 建菜單 → 管理員通過 → 顧客端看得到。

## 開啟 CAPTCHA（Cloudflare Turnstile，免費）

Supabase Auth 開啟 CAPTCHA 後，**註冊、登入、忘記密碼**三個動作都必須帶驗證 token，所以一定要照這個順序，否則店家會登入不了：

1. 在 Cloudflare 建立 Turnstile widget（免費方案即可），模式選 Managed。網域要加入**所有**提供 `/merchant/*` 的正式網域，例如 `haozai-shiguang.netlify.app`，以及之後綁的自訂網域。若改回 Vercel 部署，Vercel 的網域與環境變數也要一起設。取得 site key 與 secret key。
2. 在 Netlify 的 production 環境設定 `NEXT_PUBLIC_TURNSTILE_SITE_KEY` 為 site key（範圍只選 Production；Deploy Previews 不要設，或設成測試 key `1x00000000000000000000AA`，否則預覽站的店家登入會一直卡在驗證），用「Clear cache and deploy site」重新部署（這個值在建置時打包進前端，只改環境變數不重新建置不會生效；同一個 commit 重新部署也會建置，確認部署日誌不是 Canceled）。值格式錯誤時建置會直接失敗。
3. 部署完成後，打開 `/merchant/login`，確認**畫面上看得到驗證元件**，並用既有帳號登入成功。
4. 到 Supabase 專案的 Authentication → Attack Protection（Bot and Abuse Protection）開啟 CAPTCHA，provider 選 Turnstile，貼上 secret key。
5. 再登入一次、試一次忘記密碼、註冊一個測試帳號，確認都正常。

開啟後不受影響的流程：信件裡的驗證與重設連結、設定新密碼、負責人邀請員工、已登入店家的登入狀態續期。

要關閉時反過來：先在 Supabase 關閉 CAPTCHA，再移除 Netlify 的 site key。

- 沒設 `NEXT_PUBLIC_TURNSTILE_SITE_KEY` 時，三個頁面和以前一樣，不顯示驗證元件。
- Preview 部署不在正式 widget 的網域內，元件會報錯。Preview 環境請不要設這個值，或改用 Cloudflare 的測試 site key `1x00000000000000000000AA`（一律通過），並且 Preview 的 Supabase 專案不要開 CAPTCHA，或用對應的測試 secret。
- 驗證 token 只能用一次，每次送出後元件會自動重置。
- 元件發生錯誤（例如網域不符）時，頁面會顯示錯誤代碼和「重新驗證」按鈕。

## 已知限制（之後再做）

- 被退回的店會一直佔用原本的網址，重新申請要換一個。
- `suspended`（停權）狀態目前沒有進出的操作頁面。
- 平台審核清單沒有分頁。
- 審核中的店仍可在店家資料頁把電話或地址清空、店名改到 80 字（審核時管理員會看到目前內容）。
- 員工邀請只能邀請還沒有帳號的 email。開放註冊後，已自己註冊過的人（包含別人先用他的 email 註冊但未驗證）會邀請失敗，需要另做「把既有帳號加入店家」的流程。查詢既有邀請帳號是分頁掃描 Auth 使用者，帳號數很多時會變慢，之後改成資料庫查詢。
- 已退回的店，負責人看不到自己原本的分類與商品（讀取權限跟著店家狀態收掉），重新申請要重建菜單。
- 已退回的店，負責人仍可移除既有成員（不影響資料安全）。

## 本機

`supabase/config.toml` 已開啟本機 signup；本機 `enable_confirmations = false`，註冊後不需收信即視為已驗證。資料庫測試：`supabase/tests/009_merchant_self_signup.sql`（由 `scripts/test-merchant-db.sh` 執行）。
