// 把使用者條件和網址參數互相轉換，讓行程可以用連結分享。
import { DEFAULT_OPTIONS, START_POINTS, REGIONS } from './planner.js';
import { MODES } from './transport.js';
import { isValidPlace } from './places.js';

const MEMBER_KEYS = { e: 'elder', k: 'kids', s: 'stroller', w: 'wheelchair' };
const TIME_RE = /^\d{2}:\d{2}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function todayISO(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function toQuery(o) {
  const q = new URLSearchParams();
  q.set('d', o.date);
  q.set('t', `${o.start}-${o.end}`);
  q.set('n', String(o.people));
  const m = Object.entries(MEMBER_KEYS).filter(([, k]) => o.members[k]).map(([c]) => c).join('');
  if (m) q.set('m', m);
  if (o.diet !== 'none') q.set('diet', o.diet);
  q.set('go', o.mode);
  if (o.pace !== 'relaxed') q.set('pace', o.pace);
  if (o.sights !== DEFAULT_OPTIONS.sights) q.set('s', String(o.sights));
  if (o.origins?.length) q.set('o', JSON.stringify(o.origins.map(packPlace)));
  if (o.endPlace) q.set('end', JSON.stringify(packPlace(o.endPlace)));
  if (o.waypoints?.length) q.set('w', JSON.stringify(o.waypoints.map((w) => [...packPlace(w), w.dur, w.at || ''])));
  if (o.regions?.length) q.set('r', o.regions.join(','));
  if (o.interests.length) q.set('i', o.interests.join(','));
  q.set('f', o.from);
  if (o.rain) q.set('rain', '1');
  if (o.must.length) q.set('must', o.must.join(','));
  if (o.exclude.length) q.set('x', o.exclude.join(','));
  if (o.seed !== 1) q.set('seed', String(o.seed));
  return q.toString();
}

/** 解析網址參數；任何不合法的值都退回預設，避免壞掉的連結讓頁面出錯 */
export function fromQuery(search, today = todayISO()) {
  const q = new URLSearchParams(search);
  const o = structuredClone({ ...DEFAULT_OPTIONS, date: today });
  const d = q.get('d');
  if (d && DATE_RE.test(d)) o.date = d;
  const [s, e] = (q.get('t') || '').split('-');
  if (TIME_RE.test(s || '') && TIME_RE.test(e || '') && s < e) { o.start = s; o.end = e; }
  const n = Number(q.get('n'));
  if (Number.isInteger(n) && n >= 1 && n <= 20) o.people = n;
  for (const c of q.get('m') || '') if (MEMBER_KEYS[c]) o.members[MEMBER_KEYS[c]] = true;
  if (['lacto', 'vegan'].includes(q.get('diet'))) o.diet = q.get('diet');
  if (MODES[q.get('go')]) o.mode = q.get('go');
  if (['normal', 'packed'].includes(q.get('pace'))) o.pace = q.get('pace');
  const sights = Number(q.get('s'));
  if (Number.isInteger(sights) && sights >= 1 && sights <= 8) o.sights = sights;
  o.origins = parseJSON(q.get('o'), []).map(unpackPlace).filter(isValidPlace).slice(0, 6);
  o.endPlace = [unpackPlace(parseJSON(q.get('end'), null))].find(isValidPlace) ?? null;
  o.waypoints = parseJSON(q.get('w'), [])
    .map((a) => {
      const p = unpackPlace(a);
      if (!p) return null;
      const dur = Number(a[3]);
      return { ...p, dur: Number.isInteger(dur) && dur >= 10 && dur <= 240 ? dur : 30, at: TIME_RE.test(a[4] || '') ? a[4] : '' };
    })
    .filter(isValidPlace)
    .slice(0, 5);
  if (q.get('r')) o.regions = [...new Set(q.get('r').split(',').filter((k) => REGIONS[k]))];
  if (q.get('i')) o.interests = q.get('i').split(',').filter(Boolean).slice(0, 8);
  if (START_POINTS[q.get('f')]) o.from = q.get('f');
  o.rain = q.get('rain') === '1';
  if (q.get('must')) o.must = q.get('must').split(',').filter(Boolean).slice(0, 10);
  if (q.get('x')) o.exclude = q.get('x').split(',').filter(Boolean).slice(0, 30);
  const seed = Number(q.get('seed'));
  if (Number.isInteger(seed) && seed > 0) o.seed = seed;
  return o;
}

const packPlace = (p) => [p.name, p.lat, p.lng];

function unpackPlace(a) {
  if (!Array.isArray(a)) return null;
  return { name: String(a[0] ?? '').slice(0, 60), lat: Number(a[1]), lng: Number(a[2]) };
}

function parseJSON(text, fallback) {
  if (!text) return fallback;
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? v : fallback;
  } catch {
    return fallback;
  }
}
