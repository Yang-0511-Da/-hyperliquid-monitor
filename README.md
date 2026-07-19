# Hyperliquid 作戰中心

可部署至 Vercel 的 Hyperliquid 營運與個人部位風控儀表板。

## 已完成

- HYPE 即時價格、24h 成交量、OI、資金費率
- Hyperliquid 全平台 24h 永續成交量與總 OI
- DefiLlama TVL
- HYPE / BTC 30、90、180、365 日相對走勢
- 透明規則式健康分數與警報
- 主要永續市場排行
- 個人網格、現貨、預備金與強平風控面板
- 後端 API 代理，避免 iPad / Safari CORS 問題

## GitHub 上傳

1. 下載並解壓縮 ZIP。
2. 在空白 GitHub repository 點「uploading an existing file」。
3. 一次選取專案內全部檔案與資料夾上傳。
4. Commit changes。

> GitHub 網頁上傳資料夾若不方便，可用電腦拖曳整個解壓縮資料夾內容；不要只上傳 ZIP。

## Vercel 部署

1. 前往 Vercel，用 GitHub 登入。
2. 點 Add New → Project。
3. 匯入 GitHub 的 repository。
4. Framework 會自動辨識為 Next.js，不需要環境變數。
5. 點 Deploy。

部署後會得到 `https://你的專案名稱.vercel.app`。

## 資料來源

- Hyperliquid 官方 Info API
- DefiLlama protocol API

本網站不連接錢包、不會下單，也不儲存伺服器端個人部位資料。部位設定只存在瀏覽器 localStorage。
