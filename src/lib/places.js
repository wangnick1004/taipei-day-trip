// 地點來源：衛星定位、地址搜尋（OpenStreetMap Nominatim）、常用地點（存在使用者自己的瀏覽器）。

// 台灣本島與離島的大致範圍，用來擋掉錯誤座標
const BOUNDS = { minLat: 21.8, maxLat: 25.4, minLng: 119.3, maxLng: 122.1 };

export function isValidPlace(p) {
  return (
    p &&
    typeof p.name === 'string' &&
    p.name.length > 0 &&
    p.name.length <= 60 &&
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    p.lat >= BOUNDS.minLat &&
    p.lat <= BOUNDS.maxLat &&
    p.lng >= BOUNDS.minLng &&
    p.lng <= BOUNDS.maxLng
  );
}

export function roundCoord(x) {
  return Math.round(x * 1e5) / 1e5; // 約 1 公尺
}

/** 用瀏覽器的定位功能取得目前位置 */
export function locate() {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('這個瀏覽器不支援定位'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const place = {
          name: '目前位置',
          lat: roundCoord(pos.coords.latitude),
          lng: roundCoord(pos.coords.longitude),
        };
        if (!isValidPlace(place)) reject(new Error('目前位置不在台灣，請改用地址搜尋'));
        else resolve(place);
      },
      (err) => {
        const msg = {
          1: '沒有取得定位權限，請在瀏覽器設定中允許，或改用地址搜尋',
          2: '暫時無法取得位置，請到收訊較好的地方再試',
          3: '定位逾時，請再試一次',
        }[err.code];
        reject(new Error(msg || '無法取得位置'));
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
    );
  });
}

// Nominatim 使用規範：每秒最多 1 次、需標示 © OpenStreetMap 貢獻者
let lastSearch = 0;

/** 地址或地標搜尋，優先找大台北範圍 */
export async function searchAddress(query) {
  const q = query.trim();
  if (q.length < 2) throw new Error('請輸入至少兩個字');
  const wait = 1100 - (Date.now() - lastSearch);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastSearch = Date.now();

  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.search = new URLSearchParams({
    q,
    format: 'jsonv2',
    limit: '6',
    countrycodes: 'tw',
    'accept-language': 'zh-TW',
    viewbox: '121.40,25.22,121.70,24.93', // 大台北，優先但不限制
  }).toString();

  let res;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' } });
  } catch {
    throw new Error('目前無法連線到地址搜尋服務，可以改用定位或下方的捷運站');
  }
  if (!res.ok) throw new Error('地址搜尋暫時無法使用，請稍後再試');
  const list = await res.json();
  return list
    .map((r) => ({
      name: shortName(r, q),
      detail: String(r.display_name || ''),
      lat: roundCoord(Number(r.lat)),
      lng: roundCoord(Number(r.lon)),
    }))
    .filter(isValidPlace);
}

function shortName(r, q) {
  const name = String(r.name || '').trim();
  if (name) return name.slice(0, 40);
  const first = String(r.display_name || q).split(',')[0].trim();
  return first.slice(0, 40) || q.slice(0, 40);
}

/* ---------- 常用地點：只存在這台裝置的瀏覽器 ---------- */

const KEY = 'taipei-one-day:places:v1';

export function loadSaved() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list.filter(isValidPlace).slice(0, 12) : [];
  } catch {
    return [];
  }
}

export function savePlace(place) {
  const list = loadSaved().filter((p) => p.name !== place.name);
  list.unshift({ name: place.name, lat: place.lat, lng: place.lng });
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, 12)));
    return true;
  } catch {
    return false;
  }
}

export function removeSaved(name) {
  const list = loadSaved().filter((p) => p.name !== name);
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* 無法儲存時忽略 */
  }
}
