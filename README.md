# 台北一日 Taipei, one day

輸入人數、同行者（長輩、孩童、嬰兒車、輪椅）、飲食（蛋奶素／全素）、交通方式與想去幾個景點，排出一天走得完、不趕的台北行程，並列出當天各地的活動，可以一鍵加入行程。

出發地可以用衛星定位、地址搜尋或捷運站設定；多人從不同地方出發時會自動算出會合站，也能加入中途必經地點（可指定時間）和終點。

- 純前端靜態網站（Vite），不需要伺服器、不呼叫任何 AI 或付費 API
- 規則過濾 ＋ 評分 ＋ 貪婪排程，結果可重現、可解釋
- 行程條件會寫進網址，複製連結即可分享

## 快速開始

```bash
npm install
npm run dev      # 本機開發 http://localhost:5173
npm test         # 34 項單元測試
npm run build    # 輸出到 dist/
```

## 專案結構

```
src/
  data/pois.json                     台北市 134 個景點、老店、小吃、茶館
  data/pois-newtaipei-taoyuan.json   新北、桃園 63 個地點
  data/events.json                   26 項每日／每週／季節性活動
  lib/planner.js     排程器（核心）
  lib/transport.js   交通時間與費用估算
  lib/events.js      活動日期判斷
  lib/map.js         SVG 示意地圖（離線、被擋時的備案）
  lib/livemap.js     國土測繪中心電子地圖（Leaflet + NLSC WMTS）
  lib/sharecard.js   1080×1350 分享圖卡（Canvas）
  lib/places.js      衛星定位、地址搜尋、常用地點
  lib/state.js       條件 ⇄ 網址參數
  main.js            畫面與互動
tests/               單元測試（Vitest，48 項）
scripts/make-review.mjs  產生資料審稿清單 docs/REVIEW.md
docs/                需求、設計系統、演算法、資料維護、開發紀錄
```

## 文件

| 文件 | 內容 |
|---|---|
| [docs/PROJECT.md](docs/PROJECT.md) | 目標、範圍、風險評估、決策紀錄 |
| [docs/DESIGN.md](docs/DESIGN.md) | 設計系統：色彩、字體、元件、避免「AI 感」的原則與參考 |
| [docs/ALGORITHM.md](docs/ALGORITHM.md) | 排程演算法與交通模型，含參數來源 |
| [docs/DATA.md](docs/DATA.md) | 資料欄位定義與維護方式 |
| [docs/DEVLOG.md](docs/DEVLOG.md) | 開發過程：做了什麼、測了什麼、遇到什麼問題 |
| [docs/REVIEW.md](docs/REVIEW.md) | 197 個地點、26 個活動的逐筆審稿清單（待查核） |

## 部署

推到 `main` 後，GitHub Actions 會跑測試、建置並發布到 GitHub Pages（Settings → Pages → Source 選 GitHub Actions）。`dist/` 也可以直接丟到 Netlify、Cloudflare Pages 等任何靜態主機。

## 資料聲明

地圖底圖來自內政部國土測繪中心「臺灣通用電子地圖」（政府資料開放授權）；地址搜尋使用 OpenStreetMap Nominatim。

營業時間、票價與活動為 2026 年 12 月整理的常態資訊，**尚未逐筆查核**（見 docs/REVIEW.md），國定假日、颱風或整修期間可能異動，出發前請以各單位公告為準。
