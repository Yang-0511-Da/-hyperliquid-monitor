# Hyperliquid 作戰中心 V1.3.1

V1.3 將 OI／Funding 掃描器從瀏覽器本機快照改成 Supabase 雲端快照。

## 核心改動

- 關閉網站、電腦休眠後仍可持續累積市場資料。
- 雲端每 15 分鐘保存一次 Hyperliquid 全永續市場快照。
- 15m、1h、4h 使用各自對應的歷史快照，不再共用錯誤基準。
- 顯示實際比較時間、最新快照時間與資料不足狀態。
- 快照只保存市場公開資料，不保存錢包或個人部位。
- 自動刪除 7 天前的快照。

## 需要設定

1. Supabase 專案與 `market_snapshots` 資料表。
2. Vercel 環境變數：
   - `SUPABASE_URL`
   - `SUPABASE_SECRET_KEY`（建議使用 `sb_secret_...`）
   - `CRON_SECRET`
3. Supabase Cron 每 15 分鐘呼叫：
   - `https://你的網址.vercel.app/api/cron/snapshot`
   - Header：`x-cron-secret: 你的 CRON_SECRET`

詳細 SQL 請見 `supabase-setup.sql`。
