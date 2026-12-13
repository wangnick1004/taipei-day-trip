// 產生 docs/REVIEW.md：把資料庫每一筆列成審稿清單，附 Google 地圖連結，方便逐筆查核。
// 用法：npm run review   （資料有改動就重跑一次，清單會跟著更新）
import { readFileSync, writeFileSync } from 'node:fs';

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const pois = [...read('src/data/pois.json').pois, ...read('src/data/pois-newtaipei-taoyuan.json').pois];
const events = read('src/data/events.json').events;
const byId = Object.fromEntries(pois.map((p) => [p.id, p]));

const REGION = { taipei: '台北市區', north: '淡水・北海岸', ruifang: '九份・平溪', wulai: '新店・烏來・深坑', yingge: '板橋・鶯歌・三峽', taoyuan: '桃園・大溪・石門' };
const TYPE = { sight: '景點', museum: '館舍', nature: '戶外', shop: '街區', food: '餐廳', night: '夜市', cafe: '茶館咖啡', store: '老店' };
const DAY = ['日', '一', '二', '三', '四', '五', '六'];
const gmap = (lat, lng) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
const cell = (s) => String(s ?? '').replace(/\|/g, '／').replace(/\n/g, ' ');
const ranges = (h) => (h === '24h' ? '全天開放' : h.map((r) => r.join('–')).join('、'));
const hours = (p) =>
  ranges(p.h) +
  Object.entries(p.hx ?? {}).map(([d, h]) => `；週${DAY[d]} ${ranges(h)}`).join('') +
  (p.closed?.length ? `；休 ${p.closed.map((d) => `週${DAY[d]}`).join('')}` : '');
const diet = (p) => (p.veg === undefined ? '' : ['素食選擇少', '有蛋奶素', '有全素'][p.veg] ?? '');

let md = `# 資料審稿清單

> 自動產生，請勿手動修改這份檔案：改 \`src/data/*.json\` 之後執行 \`npm run review\`。

共 **${pois.length}** 個地點、**${events.length}** 個活動。所有資料目前都是 **待查核**：
營業時間、公休日、價格、座標與店家是否還在營業，都需要親自確認後再把方框打勾（☐ 改成 ☑）。

查核方式建議：
1. 點「地圖」連結，確認標記落在正確的店門口或入口（誤差 100 公尺內即可）。
2. 用店家官網、官方粉專或 Google 商家資訊確認營業時間與公休日。
3. 老店（類型「老店」）額外確認創立年份與是否搬遷。
4. 有問題就直接改 JSON，重跑 \`npm test\` 確保資料格式沒壞，再跑 \`npm run review\` 更新本清單。

`;

for (const [rk, rname] of Object.entries(REGION)) {
  const list = pois
    .filter((p) => (p.region ?? 'taipei') === rk)
    .sort((a, b) => a.type.localeCompare(b.type) || a.area.localeCompare(b.area, 'zh-Hant'));
  if (!list.length) continue;
  md += `\n## ${rname}（${list.length}）\n\n| 查核 | 名稱 | 類型 | 區域 | 營業時間 | 價格 | 其他 | 地圖 |\n|---|---|---|---|---|---|---|---|\n`;
  for (const p of list) {
    const extra = [p.since ? `創立 ${p.since}` : '', diet(p), `無障礙 ${p.acc}/3`].filter(Boolean).join('；');
    md += `| ☐ 待查核 | **${cell(p.name)}**<br><sub>\`${p.id}\`</sub> | ${TYPE[p.type] ?? p.type} | ${cell(p.area)} | ${cell(hours(p))} | ${p.cost ? `NT$${p.cost}` : '免費'} | ${cell(extra)} | [地圖](${gmap(p.lat, p.lng)}) |\n`;
  }
}

md += `\n## 活動（${events.length}）\n\n日期每年變動的活動標記「約略」，請以主辦單位當年公告為準。\n\n| 查核 | 活動 | 頻率 | 時間 | 地點 | 地圖 |\n|---|---|---|---|---|---|\n`;
for (const e of events) {
  const host = e.poi ? byId[e.poi] : e;
  let freq = `${e.from} 至 ${e.to}${e.approx ? '（約略）' : ''}`;
  if (e.repeat === 'daily') freq = '每天';
  if (e.repeat === 'weekly') freq = `每週${(e.days ?? []).map((d) => DAY[d]).join('、')}`;
  const time = e.slots ? `${e.slots[0]}–${e.slots.at(-1)} 整點` : (e.time ?? []).join('–');
  md += `| ☐ 待查核 | **${cell(e.name)}**<br><sub>\`${e.id}\`</sub> | ${cell(freq)} | ${cell(time)} | ${cell(host?.name ?? e.area ?? '')} | ${host?.lat ? `[地圖](${gmap(host.lat, host.lng)})` : ''} |\n`;
}

writeFileSync(new URL('../docs/REVIEW.md', import.meta.url), md);
console.log(`docs/REVIEW.md：${pois.length} 個地點、${events.length} 個活動`);
