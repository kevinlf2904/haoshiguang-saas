# 新訂單推播與錯誤通知

## 做了什麼
- 店家在「訂單管理」頁按「開啟手機推播」，這台裝置之後就算沒開著頁面、手機鎖定，也會收到新訂單通知（Web Push，不需要額外付費帳號）。
- 通知只寫店名、訂單編號和金額，不含顧客姓名或電話（會顯示在鎖定畫面上）。
- 同一張訂單只推播一次（顧客重送同一筆不會重複通知）。
- 下單失敗（伺服器端錯誤，不含顧客填錯資料）或每日清理排程失敗時，會通知營運者。

## 上線前要設定（Netlify 環境變數）
1. 在自己電腦執行 `npx web-push generate-vapid-keys`，得到一組公鑰與私鑰。
2. Netlify → Site configuration → Environment variables 新增：
   - `VAPID_PUBLIC_KEY`：公鑰
   - `VAPID_PRIVATE_KEY`：私鑰（機密，不要貼到別處）
   - `VAPID_SUBJECT`：`mailto:` 加上你的聯絡 email
   - `OPS_ALERT_EMAILS`：要收系統錯誤通知的店家登入 email（可多個，用逗號分隔）
   - `ALERT_WEBHOOK_URL`（選填）：例如 `https://ntfy.sh/一個難猜的主題名稱`，手機裝 ntfy App 訂閱同一個主題即可，不用註冊；資料庫停擺時也收得到。
3. 在正式資料庫套用 `supabase/migrations/20261216000200_push_notifications.sql`。
4. 重新部署後，到「訂單管理」頁開啟推播，按「傳送測試通知」確認。

## 手機注意事項
- Android：用 Chrome 開後台即可開啟。
- iPhone（iOS 16.4 以上）：要先用 Safari 開後台 →「分享」→「加入主畫面」，從主畫面的「好食光店家」開啟後才能開啟推播。
- 每台裝置要各自開啟一次。

## 限制
- 錯誤通知的節流是「每台伺服器實例、同一類錯誤 10 分鐘一次」，大量錯誤時仍可能收到幾則。
- 用推播收錯誤通知依賴資料庫裡的裝置紀錄；Supabase 暫停或掛掉時只有 `ALERT_WEBHOOK_URL` 收得到。
