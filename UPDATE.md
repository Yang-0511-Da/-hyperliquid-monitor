# V1.3.1 更新步驟

1. 先建立 Supabase 專案。
2. 在 Supabase SQL Editor 執行 `supabase-setup.sql`。
3. 在 Vercel Project Settings → Environment Variables 加入三個變數。
4. 將本 ZIP 的 `app` 資料夾上傳 GitHub，覆蓋原本 `app`。
5. Vercel 部署完成後，在 Supabase Cron 建立每 15 分鐘 HTTP Job。
6. 先手動執行一次 Job，確認回傳 `ok: true`。
7. 回網站按「更新雲端歷史」。

注意：Vercel Hobby 的 Cron 只能每天執行一次，因此本版使用 Supabase Cron 負責 15 分鐘排程。
