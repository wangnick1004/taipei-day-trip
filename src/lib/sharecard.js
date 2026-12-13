// 分享圖卡：用 Canvas 畫出 1080×1350（IG／Threads 4:5 貼文）的行程摘要。
// 純前端、不呼叫任何外部服務；字型沿用頁面已載入的 Noto Serif TC，載不到就用系統襯線字。
import { fmt, WEEKDAY_ZH, weekdayOf } from './util.js';

export const CARD_W = 1080;
export const CARD_H = 1350;

const C = {
  paper: '#f3efe6', card: '#faf8f3', ink: '#1d1c1a', ink2: '#4f4b44', muted: '#7d776c',
  line: '#d6cebd', accent: '#b5412a', transit: '#2b5a5e',
};
const SERIF = '"Noto Serif TC", "Songti TC", "PMingLiU", serif';
const SANS = '"Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif';
const PHASE = { lunch: '午餐', dinner: '晚餐', tea: '下午茶', waypoint: '必經' };

/** 寬度超過時從尾端截斷並加上刪節號 */
export function fitText(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > maxW) s = s.slice(0, -1);
  return `${s}…`;
}

/** 圖卡要列出的每一行：起點、各站、終點 */
export function cardRows(plan) {
  const rows = [{ time: fmt(plan.summary.begin), name: plan.start.name, kind: plan.meetup ? '會合' : '出發', mark: plan.meetup ? '合' : '起' }];
  plan.stops.forEach((s, i) =>
    rows.push({ time: fmt(s.start), name: s.poi.name, kind: PHASE[s.phase] ?? s.poi.area ?? '', mark: String(i + 1), meal: s.phase !== 'activity' && s.phase !== 'waypoint' })
  );
  if (plan.finale) rows.push({ time: fmt(plan.finale.arrive), name: plan.finale.place.name, kind: '終點', mark: '終' });
  return rows;
}

async function ensureFonts() {
  if (!document.fonts?.load) return;
  try {
    await Promise.race([
      Promise.all([document.fonts.load(`900 80px ${SERIF}`, '台北一日'), document.fonts.load(`600 40px ${SERIF}`, '台北一日')]),
      new Promise((r) => setTimeout(r, 2500)),
    ]);
  } catch { /* 用系統字 */ }
}

function sketch(ctx, plan, box) {
  const pts = [plan.start, ...plan.stops.map((s) => s.poi), ...(plan.finale ? [plan.finale.place] : [])];
  const k = Math.cos((25 * Math.PI) / 180);
  let minX = Math.min(...pts.map((p) => p.lng * k)), maxX = Math.max(...pts.map((p) => p.lng * k));
  let minY = Math.min(...pts.map((p) => p.lat)), maxY = Math.max(...pts.map((p) => p.lat));
  const span = Math.max(maxX - minX, (maxY - minY) * (box.w / box.h), 0.01);
  const spanY = span * (box.h / box.w);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const pad = 48;
  const X = (p) => box.x + pad + ((p.lng * k - (cx - span / 2)) / span) * (box.w - pad * 2);
  const Y = (p) => box.y + pad + (((cy + spanY / 2) - p.lat) / spanY) * (box.h - pad * 2);

  ctx.fillStyle = C.card;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 2;
  ctx.strokeRect(box.x + 1, box.y + 1, box.w - 2, box.h - 2);

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 1; i < pts.length; i++) {
    const leg = i <= plan.stops.length ? plan.stops[i - 1].leg : plan.finale.leg;
    ctx.strokeStyle = leg.mode === 'walk' ? C.ink2 : C.transit;
    ctx.lineWidth = leg.mode === 'walk' ? 4 : 6;
    ctx.setLineDash(leg.mode === 'walk' ? [3, 12] : []);
    ctx.beginPath();
    ctx.moveTo(X(pts[i - 1]), Y(pts[i - 1]));
    ctx.lineTo(X(pts[i]), Y(pts[i]));
    ctx.stroke();
  }
  ctx.setLineDash([]);

  const dot = (p, label, color, square) => {
    const x = X(p), y = Y(p);
    ctx.fillStyle = color;
    ctx.strokeStyle = C.card;
    ctx.lineWidth = 4;
    ctx.beginPath();
    if (square) ctx.rect(x - 20, y - 20, 40, 40);
    else ctx.arc(x, y, 21, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = `700 22px ${SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x, y + 1);
  };
  dot(plan.start, plan.meetup ? '合' : '起', C.transit, true);
  if (plan.finale) dot(plan.finale.place, '終', C.ink, true);
  plan.stops.forEach((s, i) => dot(s.poi, String(i + 1), s.phase === 'activity' ? C.ink : s.phase === 'waypoint' ? C.transit : C.accent));
}

/**
 * @param {object} plan  planDay 的結果
 * @param {{ url: string, title?: string, subtitle?: string }} meta
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function drawCard(plan, meta) {
  await ensureFonts();
  const cv = document.createElement('canvas');
  cv.width = CARD_W;
  cv.height = CARD_H;
  const ctx = cv.getContext('2d');
  const L = 80, R = CARD_W - 80, W = R - L;

  ctx.fillStyle = C.paper;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  ctx.fillStyle = C.accent;
  ctx.fillRect(0, 0, CARD_W, 14);

  // 刊頭
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = C.accent;
  ctx.font = `600 26px ${SERIF}`;
  ctx.fillText('台北一日', L, 96);
  ctx.textAlign = 'right';
  ctx.fillStyle = C.muted;
  ctx.font = `500 24px ${SANS}`;
  ctx.fillText('TAIPEI · ONE DAY', R, 96);
  ctx.fillStyle = C.ink;
  ctx.fillRect(L, 116, W, 3);

  // 標題
  const [, m, d] = plan.options.date.split('-').map(Number);
  ctx.textAlign = 'left';
  ctx.fillStyle = C.ink;
  ctx.font = `900 76px ${SERIF}`;
  ctx.fillText(fitText(ctx, meta.title ?? `${m} 月 ${d} 日（${WEEKDAY_ZH[weekdayOf(plan.options.date)]}）`, W), L, 210);
  ctx.fillStyle = C.ink2;
  ctx.font = `500 30px ${SANS}`;
  ctx.fillText(fitText(ctx, meta.subtitle ?? '', W), L, 262);

  // 路線示意
  const box = { x: L, y: 300, w: W, h: 380 };
  sketch(ctx, plan, box);

  // 行程列表
  const rows = cardRows(plan);
  const top = 730, bottom = 1200;
  const rowH = Math.min(68, (bottom - top) / rows.length);
  const nameSize = Math.round(Math.min(38, rowH * 0.56));
  rows.forEach((r, i) => {
    const y = top + rowH * i + rowH * 0.68;
    ctx.textAlign = 'left';
    ctx.fillStyle = C.muted;
    ctx.font = `600 ${Math.round(nameSize * 0.8)}px ${SANS}`;
    ctx.fillText(r.time, L, y);
    ctx.fillStyle = r.meal ? C.accent : r.mark === '起' || r.mark === '合' || r.mark === '終' ? C.transit : C.ink;
    ctx.font = `700 ${Math.round(nameSize * 0.62)}px ${SANS}`;
    ctx.fillText(r.mark, L + 118, y - 2);
    ctx.fillStyle = C.ink;
    ctx.font = `600 ${nameSize}px ${SERIF}`;
    const kindW = 170;
    ctx.fillText(fitText(ctx, r.name, W - 160 - kindW), L + 160, y);
    ctx.textAlign = 'right';
    ctx.fillStyle = r.meal ? C.accent : C.muted;
    ctx.font = `500 ${Math.round(nameSize * 0.68)}px ${SANS}`;
    ctx.fillText(fitText(ctx, r.kind, kindW), R, y);
    if (i < rows.length - 1) {
      ctx.fillStyle = C.line;
      ctx.fillRect(L, top + rowH * (i + 1), W, 1);
    }
  });

  // 頁尾
  ctx.fillStyle = C.ink;
  ctx.fillRect(L, 1226, W, 3);
  ctx.textAlign = 'left';
  ctx.fillStyle = C.ink2;
  ctx.font = `500 26px ${SANS}`;
  ctx.fillText('排一個你自己的版本 →', L, 1278);
  ctx.textAlign = 'right';
  ctx.fillStyle = C.transit;
  ctx.font = `600 26px ${SANS}`;
  ctx.fillText(fitText(ctx, meta.url.replace(/^https?:\/\//, '').replace(/\/$/, ''), W - 320), R, 1278);
  return cv;
}

export const canvasToBlob = (cv) => new Promise((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error('無法產生圖片'))), 'image/png'));
