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
- 只有已上架的店可以邀請會員，每間店 24 小時最多 10 位（API 先擋，資料庫觸發器再擋一次）。
- 審核中的店不能把「接受訂單」打開，通過後由店家自己打開。

## 上線前要做（需要負責人同意，正式環境）

1. 在正式 Supabase 套用 migration `20261215000100_merchant_self_signup.sql`。
2. 新增平台管理員：`insert into public.platform_admins(user_id) values ('<管理員的 auth user id>');`
3. Supabase Auth 設定：
   - 開啟 Email signup，開啟 Confirm email。
   - 設定自訂 SMTP（Supabase 內建寄信只寄給組織成員，正式使用一定要換）。
   - Site URL 設為正式網址。Redirect URLs 加入 `<正式網址>/auth/confirm**`，並視需要加入 Preview 網域（例如 `https://deploy-preview-*--haoshiguang.netlify.app/auth/confirm**`）。結尾的 `**` 讓帶 `?next=...` 的網址也能符合。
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

## 已知限制（之後再做）

- 被退回的店會一直佔用原本的網址，重新申請要換一個。
- `suspended`（停權）狀態目前沒有進出的操作頁面。
- 平台審核清單沒有分頁。
- 審核中的店仍可在店家資料頁把電話或地址清空、店名改到 80 字（審核時管理員會看到目前內容）。

## 本機

`supabase/config.toml` 已開啟本機 signup；本機 `enable_confirmations = false`，註冊後不需收信即視為已驗證。資料庫測試：`supabase/tests/009_merchant_self_signup.sql`（由 `scripts/test-merchant-db.sh` 執行）。
