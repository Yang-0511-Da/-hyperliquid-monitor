# Hyperliquid 作戰中心 V1.1

V1.1 重點：

- 修正健康分數：改用多項指標加權，缺少資料時自動重新正規化。
- 新增營運趨勢：平台永續成交量、Fees、Revenue、TVL 的 7 日／30 日變化。
- OI／成交量只作壓力提示，不再單獨大幅拉低健康分數。
- 相對強弱改成「HYPE 近 30 日相對 BTC 相差幾個百分點」。
- 新增資料來源狀態，第三方 API 暫時不可用時不會拖垮整個頁面。
- 我的部位預設網格區間改為 40–80，並加入恢復預設按鈕。

## 更新部署

把這個資料夾中的 `app` 資料夾上傳到現有 GitHub repository，覆蓋原本的 `app`。Vercel 會在 GitHub commit 後自動重新部署。

資料來源：Hyperliquid 官方 Info API、DefiLlama 公開 API。


## V1.2

新增 OI／Funding 異動掃描器，利用瀏覽器本機快照比較 15m、1h、4h 市場變化。
