// 真實地圖：Leaflet + 內政部國土測繪中心（NLSC）臺灣通用電子地圖 WMTS 圖磚。
// 策略：先畫 SVG 示意圖（永遠可用、零網路），背景再「探測」一張圖磚；
// 載得到才切換成真實地圖，載不到（被 CSP 擋、離線、服務中斷）就一直維持示意圖。
import { renderMap } from './map.js';

export const NLSC_URL = 'https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}';
export const NLSC_ATTR = '底圖 © <a href="https://maps.nlsc.gov.tw/" target="_blank" rel="noopener">內政部國土測繪中心</a>';
const PROBE_TIMEOUT = 6000;

/** 經緯度 → Web Mercator 圖磚編號（與 Google / OSM 相同的 XYZ 規則） */
export function tileXY(lat, lng, z) {
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const r = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return { x, y, z };
}

export function tileUrl(lat, lng, z) {
  const t = tileXY(lat, lng, z);
  return NLSC_URL.replace('{z}', t.z).replace('{y}', t.y).replace('{x}', t.x);
}

const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * @param {HTMLElement} el      放地圖的容器
 * @param {(live:boolean)=>void} onMode 切換模式時通知（用來改圖說）
 */
export function createMapView(el, onMode = () => {}) {
  let state = 'idle'; // idle → probing → live | failed
  let L = null;
  let map = null;
  let layer = null;
  let plan = null;

  function drawSvg() {
    el.classList.remove('is-live');
    el.innerHTML = renderMap(plan);
  }

  function drawLive() {
    if (!map) {
      el.innerHTML = '';
      el.classList.add('is-live');
      map = L.map(el, {
        scrollWheelZoom: false, // 不搶頁面捲動
        dragging: !L.Browser.mobile, // 手機單指仍用來捲頁面，雙指縮放
        tap: false,
        zoomSnap: 0.5,
      });
      L.tileLayer(NLSC_URL, { maxZoom: 19, minZoom: 7, attribution: NLSC_ATTR, crossOrigin: true }).addTo(map);
      map.attributionControl.setPrefix(false);
      layer = L.layerGroup().addTo(map);
    }
    layer.clearLayers();
    const { start, meetup, stops, finale } = plan;
    const pts = [];
    const pin = (p, html, cls, title) => {
      pts.push([p.lat, p.lng]);
      return L.marker([p.lat, p.lng], {
        icon: L.divIcon({ className: '', html: `<span class="pin ${cls}">${html}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] }),
        title,
        keyboard: false,
      }).bindTooltip(esc(title), { direction: 'top', offset: [0, -12] });
    };
    const line = (a, b, mode) =>
      L.polyline([[a.lat, a.lng], [b.lat, b.lng]], {
        color: mode === 'meet' ? '#7d776c' : mode === 'walk' ? '#4f4b44' : '#2b5a5e',
        weight: mode === 'walk' || mode === 'meet' ? 3 : 4,
        dashArray: mode === 'walk' ? '2 8' : mode === 'meet' ? '6 8' : null,
        lineCap: 'round',
        opacity: 0.9,
      });

    if (meetup) for (const l of meetup.legs) {
      layer.addLayer(line(l.origin, start, 'meet'));
      layer.addLayer(pin(l.origin, '起', 'pin--sq pin--small', `出發：${l.origin.name}`));
    }
    stops.forEach((s, i) => layer.addLayer(line(i ? stops[i - 1].poi : start, s.poi, s.leg.mode)));
    if (finale) layer.addLayer(line(stops.length ? stops.at(-1).poi : start, finale.place, finale.leg.mode));
    layer.addLayer(pin(start, meetup ? '合' : '起', 'pin--sq', `${meetup ? '會合' : '出發'}：${start.name}`));
    stops.forEach((s, i) => {
      const cls = s.phase === 'waypoint' ? 'pin--wp' : s.phase === 'activity' ? '' : 'pin--meal';
      layer.addLayer(pin(s.poi, i + 1, cls, `${i + 1}. ${s.poi.name}`));
    });
    if (finale) layer.addLayer(pin(finale.place, '終', 'pin--sq pin--end', `終點：${finale.place.name}`));
    map.invalidateSize();
    map.fitBounds(pts, { padding: [36, 36], maxZoom: 16 });
  }

  async function probe() {
    state = 'probing';
    try {
      const [mod] = await Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]);
      L = mod.default ?? mod;
    } catch {
      state = 'failed';
      return;
    }
    const ok = await new Promise((resolve) => {
      const img = new Image();
      const timer = setTimeout(() => resolve(false), PROBE_TIMEOUT);
      img.onload = () => { clearTimeout(timer); resolve(img.naturalWidth > 0); };
      img.onerror = () => { clearTimeout(timer); resolve(false); };
      const c = plan?.start ?? { lat: 25.0478, lng: 121.517 };
      img.src = tileUrl(c.lat, c.lng, 12);
    });
    state = ok ? 'live' : 'failed';
    if (ok && plan) {
      try {
        drawLive();
        onMode(true);
      } catch {
        state = 'failed';
        map = null;
        drawSvg();
      }
    }
  }

  return {
    show(next) {
      plan = next;
      if (state === 'live') drawLive();
      else drawSvg();
      if (state === 'idle') probe();
    },
    get mode() { return state; },
  };
}
