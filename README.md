# 好在有食光｜SaaS 訂餐系統

好在有食光是面向台灣餐飲店家的多租戶 SaaS 訂餐平台。第一家 Pilot 店家為「老張麵店」。

## 產品設定
- 店家模式：SaaS，多租戶
- 上線策略：Pilot
- 店家網址：Subdomain（例如 `laozhang.haoshiguang.tw`）
- 語系／幣別：繁體中文／TWD
- 技術：Next.js App Router、TypeScript、Supabase PostgreSQL + Auth、Vercel

## 開發狀態
目前已完成第一階段 Pilot 功能：顧客菜單與購物車、伺服器端價格重算及訂單建立、店家登入與訂單狀態管理、商品／分類管理、營業時間／公休／暫停接單、店家資料管理、訂單追蹤與店家新訂單提醒。第一位店家負責人初始化及會員邀請 API 已合併，但 Hosted Supabase Auth 邀請郵件與正式環境流程仍待隔離 Preview 驗收。

資料庫 migrations、RLS、結帳併發與目前 E2E 均以 disposable local PostgreSQL／Supabase 驗證。GitHub CI 通過不代表 hosted Supabase、Vercel Cron、DNS 或正式顧客流程已驗證。

**目前尚未正式上線。** 正式環境仍需設定 hosted Supabase、正式環境密鑰、Vercel Cron、trusted ingress、subdomain/DNS，並完成 hosted Preview 的顧客與店家端到端驗收。請勿將目前系統視為可接收真實訂單的正式服務。

## 本機啟動

1. 安裝 Node.js 20+。
2. 安裝相容版本的 Supabase CLI（目前 repository 的 `supabase/config.toml` 以 CLI v2 為驗證基準）。
3. 安裝依賴：`npm ci`。
4. 複製 `.env.example` 為 `.env.local`，填入本機 Supabase URL、anon key、service-role key，以及專用的 tracking HMAC key ring。不要在本機設定或使用 hosted Pilot 的 bootstrap secret。
5. 啟動本機 Supabase：`supabase start`。
6. 套用所有 timestamped migrations：`supabase db reset`。此命令會重設**本機 Supabase**資料庫；不可對 hosted／正式專案執行。
7. 執行 `supabase status -o env` 取得本機連線資訊，將其中的 `DB_URL` 設定到目前 shell（不要把包含金鑰的完整輸出貼到公開位置），再執行 `psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/seed/001_laozhang_pilot.sql`。
8. 啟動 Next.js：`npm run dev`。

若只執行 `npm run test:db`，該腳本使用 disposable localhost PostgreSQL，僅驗證基礎 migration 與 seed idempotency；完整 migrations、RLS、排程 SQL 與瀏覽器流程由 `.github/workflows/storefront-isolated-e2e.yml` 在隔離 Supabase 執行。

## 店家帳號初始化與會員邀請

第一位 Pilot 負責人只能透過 server-only bootstrap endpoint 初始化。必須在可信任伺服器環境設定 `PILOT_OWNER_BOOTSTRAP_TENANT_ID`（精確的 Pilot tenant UUID）及獨立高熵 `PILOT_OWNER_BOOTSTRAP_SECRET`（至少 32 bytes），再以 HTTPS 呼叫 `POST /api/merchant/bootstrap`，並在 `x-pilot-bootstrap-secret` header 提供該 secret、JSON body 提供負責人 email。資料庫會先以 singleton reservation 保留一次性初始化權，再建立 Auth 邀請；相同 email 的重試會沿用同一 reservation 並核對 Auth metadata，完成後才建立 owner membership。遇到網路結果不明時不會刪除 Auth user 或解除 reservation，避免誤刪已成功建立的負責人；應以相同 email 重試或由管理員核對狀態。成功後立即移除兩個 bootstrap 環境變數。不要把 secret 放入 URL、前端程式、工單或日誌。

登入後，店家負責人可透過 `/api/merchant/members` 管理會員 API：owner 可邀請 manager/staff；manager 僅可邀請 staff。兩者可查看會員；owner 可移除 manager/staff，manager 僅可移除 staff。邀請紀錄以店家與 email 唯一化，重試會檢查並補齊既有會員權限，不重複建立邀請。一般邀請不允許授予 owner。負責人移轉目前不支援，必須另行設計安全的移轉流程。目前已提供店家後台會員管理頁面與 API。

新店家可自行註冊（`/merchant/signup`），驗證 email 後送出開店申請，經平台管理員在 `/admin/applications` 審核通過才會對顧客公開。流程、資料庫設計與正式環境上線步驟見 [docs/merchant-self-signup.md](docs/merchant-self-signup.md)。

## 環境變數

| 變數 | 用途 | 是否公開 |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase 專案 URL | 是 |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon/publishable key | 是 |
| `SUPABASE_SERVICE_ROLE_KEY` | 伺服器端受限資料操作 | **否，僅可信任伺服器** |
| `PILOT_OWNER_BOOTSTRAP_TENANT_ID` | 一次性初始化指定 Pilot tenant | **否，server-only 設定** |
| `PILOT_OWNER_BOOTSTRAP_SECRET` | 一次性店主初始化授權 | **否，server-only** |
| `ORDER_TRACKING_HMAC_KEYS` | 訂單追蹤 token 的版本化 HMAC key ring | **否** |
| `ORDER_TRACKING_HMAC_ACTIVE_KEY_VERSION` | 新追蹤連結使用的 key version | **否** |
| `CRON_SECRET` | `/api/cron/order-retention` 排程端點驗證（Vercel Cron／受控手動呼叫） | **否** |
| `TRUSTED_CLIENT_IP_PROVIDER` | 結帳限流可信來源 IP 平台設定（`netlify` 或 `vercel`） | **否，server-only** |
| `NEXT_PUBLIC_APP_DOMAIN` | 公開應用程式網域設定 | 是 |

HMAC key 至少 32 bytes，且不得重用 Supabase service-role key、bootstrap secret 或 CRON secret。產生獨立隨機值可使用 `openssl rand -base64 48`。正式環境不得使用 `.env.example` 中的 placeholder。bootstrap 成功後必須立即移除 `PILOT_OWNER_BOOTSTRAP_TENANT_ID` 與 `PILOT_OWNER_BOOTSTRAP_SECRET`。

## 資料庫與 migration

Migration 位於 `supabase/migrations/`，依檔名時間順序執行。新增 schema 變更時請新增 migration，不要修改已部署環境可能已套用的舊 migration。正式執行前必須先在獨立測試 Supabase 專案驗證 migration、RLS、權限及回復策略。

`supabase/config.toml` 的 project id 是隔離本機測試設定，不代表已建立 hosted Supabase 專案。Repository 目前沒有 hosted migration 執行證據。

## 資料保留排程

- **Netlify（Pilot NT$0 方案）**：`netlify/functions/order-retention.mjs` 設定為 Netlify Scheduled Function，於每日 03:17 UTC（台灣時間 11:17）執行共用清理邏輯（僅於 Production published deploy 自動觸發）。
- **Vercel（保留回復方案）**：`vercel.json` 維持每日 03:17 UTC 呼叫 `GET /api/cron/order-retention`。

部署環境必須設定獨立的 server-only `CRON_SECRET`（HTTP 排程端點使用）、Supabase URL 與 service-role key。排程只清理過期的 rate-limit hashes 與 checkout idempotency records，不刪除訂單、餐點明細、顧客姓名、電話、備註或追蹤連結。

程式碼與隔離 SQL／單元測試已完成，不代表 Netlify Scheduled Function 或 Vercel Cron 已部署或曾在 hosted Supabase 成功執行。部署後仍須驗證授權拒絕、成功執行、失敗監控與租戶清理統計。

## 安全原則

- 不提交任何 API key、service-role key、HMAC secret、Cron secret、bootstrap secret、密碼或真實客戶資料。
- 前端只使用 Supabase anon/publishable key；service-role key 僅限可信任伺服器環境。
- 所有店家資料表以 tenant_id 隔離並啟用 RLS；資料庫權限是最終授權界線。
- RLS 用的 SECURITY DEFINER 輔助函式（`is_tenant_member`、`has_tenant_role`、`is_modifier_group_publicly_assigned`）放在不對外開放的 `private` schema，不能透過 `/rest/v1/rpc` 直接呼叫；新增這類函式也請放在 `private`，不要放 `public`，建立後要 `revoke all ... from public`，再明確 `grant execute` 給 anon、authenticated（API 角色沒有 `private` 的 USAGE，只能透過 RLS 規則間接呼叫）。修改既有輔助函式請用 `create or replace function private.<名稱>`；寫成 `public.` 會另外建立一個對外開放、但規則不會用到的新函式。
- 訂單金額必須由伺服器／資料庫依商品現價計算，不信任瀏覽器傳入價格。
- 訂單追蹤只保存 HMAC token hash，不保存原始 bearer token；追蹤連結應視同敏感憑證。
- 不要將正式 Supabase URL 放入 `TEST_DATABASE_URL`，也不要對正式資料庫執行本機測試腳本或 `supabase db reset`。
