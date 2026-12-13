// 示意地圖：不依賴任何圖磚服務，用 SVG 畫出河流、行程點與移動路線。
// 河道座標為手動取樣的近似值，只為了讓使用者有方向感。

const RIVERS = [
  // 新店溪 → 淡水河
  [[24.985, 121.545], [24.998, 121.533], [25.009, 121.521], [25.018, 121.508], [25.027, 121.497], [25.040, 121.496], [25.055, 121.506], [25.070, 121.509], [25.085, 121.505], [25.100, 121.490], [25.115, 121.470], [25.130, 121.455]],
  // 基隆河
  [[25.060, 121.620], [25.057, 121.595], [25.063, 121.577], [25.078, 121.566], [25.086, 121.548], [25.081, 121.533], [25.085, 121.521], [25.094, 121.512], [25.101, 121.498], [25.112, 121.478]],
];

const PLACE_LABELS = [
  { name: '西門', lat: 25.0421, lng: 121.5082 },
  { name: '台北車站', lat: 25.0478, lng: 121.517 },
  { name: '信義', lat: 25.0365, lng: 121.5665 },
  { name: '中山', lat: 25.0527, lng: 121.5203 },
  { name: '大安', lat: 25.031, lng: 121.540 },
  { name: '士林', lat: 25.0935, lng: 121.5262 },
  { name: '北投', lat: 25.1321, lng: 121.4986 },
  { name: '松山', lat: 25.0496, lng: 121.5776 },
  { name: '文山', lat: 24.998, lng: 121.570 },
];

const W = 640;
const H = 400;

export function renderMap(origin, stops) {
  const pts = [origin, ...stops.map((s) => s.poi)];
  let minLat = Math.min(...pts.map((p) => p.lat));
  let maxLat = Math.max(...pts.map((p) => p.lat));
  let minLng = Math.min(...pts.map((p) => p.lng));
  let maxLng = Math.max(...pts.map((p) => p.lng));

  // 最小視窗約 3 公里，避免點都擠在一起時放得太大
  const k = Math.cos((25.05 * Math.PI) / 180);
  const padLat = Math.max(0.012, (maxLat - minLat) * 0.18);
  const padLng = Math.max(0.012, (maxLng - minLng) * 0.18);
  minLat -= padLat; maxLat += padLat; minLng -= padLng; maxLng += padLng;

  // 等比例：依畫布比例擴張較窄的一邊
  let spanX = (maxLng - minLng) * k;
  let spanY = maxLat - minLat;
  const ratio = W / H;
  if (spanX / spanY < ratio) {
    const extra = (spanY * ratio - spanX) / k / 2;
    minLng -= extra; maxLng += extra; spanX = spanY * ratio;
  } else {
    const extra = (spanX / ratio - spanY) / 2;
    minLat -= extra; maxLat += extra; spanY = spanX / ratio;
  }

  const x = (lng) => (((lng - minLng) * k) / spanX) * W;
  const y = (lat) => ((maxLat - lat) / spanY) * H;
  const inView = (p) => p.lat > minLat && p.lat < maxLat && p.lng > minLng && p.lng < maxLng;

  const rivers = RIVERS.map(
    (r) => `<polyline class="map__river" points="${r.map(([la, ln]) => `${x(ln).toFixed(1)},${y(la).toFixed(1)}`).join(' ')}" />`
  ).join('');

  const labels = PLACE_LABELS.filter(inView)
    .map((l) => `<text class="map__place" x="${x(l.lng).toFixed(1)}" y="${y(l.lat).toFixed(1)}">${l.name}</text>`)
    .join('');

  const legs = stops
    .map((s, i) => {
      const a = i === 0 ? origin : stops[i - 1].poi;
      const b = s.poi;
      const cls = s.leg.mode === 'walk' ? 'map__leg map__leg--walk' : 'map__leg';
      return `<line class="${cls}" x1="${x(a.lng).toFixed(1)}" y1="${y(a.lat).toFixed(1)}" x2="${x(b.lng).toFixed(1)}" y2="${y(b.lat).toFixed(1)}" />`;
    })
    .join('');

  // 太近的點稍微錯開，避免數字重疊
  const placed = [];
  const markers = stops
    .map((s, i) => {
      let cx = x(s.poi.lng);
      let cy = y(s.poi.lat);
      for (const q of placed) {
        if (Math.hypot(q[0] - cx, q[1] - cy) < 22) { cx += 16; cy -= 10; }
      }
      placed.push([cx, cy]);
      const meal = s.phase === 'lunch' || s.phase === 'dinner' || s.phase === 'tea';
      return `<g class="map__stop${meal ? ' map__stop--meal' : ''}" transform="translate(${cx.toFixed(1)} ${cy.toFixed(1)})">
        <circle r="11" /><text dy="4">${i + 1}</text><title>${i + 1}. ${s.poi.name}</title></g>`;
    })
    .join('');

  const ox = x(origin.lng);
  const oy = y(origin.lat);

  return `<svg class="map" viewBox="0 0 ${W} ${H}" role="img" aria-label="行程示意地圖，共 ${stops.length} 站">
    <rect class="map__bg" width="${W}" height="${H}" />
    ${rivers}${labels}${legs}
    <g class="map__origin" transform="translate(${ox.toFixed(1)} ${oy.toFixed(1)})"><rect x="-9" y="-9" width="18" height="18" /><text dy="4">起</text><title>出發：${origin.name}</title></g>
    ${markers}
  </svg>`;
}
