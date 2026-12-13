// v1.2：區域、北北桃資料、長距離交通、預設地點、地圖圖磚、分享圖卡
import { describe, it, expect } from 'vitest';
import poisData from '../src/data/pois.json';
import eventsData from '../src/data/events.json';
import moreData from '../src/data/pois-newtaipei-taoyuan.json';
import { planDay, REGIONS, PRESET_GROUPS } from '../src/lib/planner.js';
import { isValidPlace } from '../src/lib/places.js';
import { estimateLeg } from '../src/lib/transport.js';
import { toQuery, fromQuery } from '../src/lib/state.js';
import { tileXY, tileUrl } from '../src/lib/livemap.js';
import { cardRows } from '../src/lib/sharecard.js';

const DATA = { pois: [...poisData.pois, ...moreData.pois], events: eventsData.events };
const base = { date: '2026-12-19', start: '09:00', end: '20:00', mode: 'metro' };

describe('資料庫規模與商家組成', () => {
  it('約 200 筆地點，百貨商場不超過 3 筆', () => {
    expect(DATA.pois.length).toBeGreaterThanOrEqual(190);
    const malls = DATA.pois.filter((p) => /百貨|商場|購物中心|Mall|outlet/i.test(p.name));
    expect(malls.length).toBeLessThanOrEqual(3);
  });
  it('老店（store）大多數有創立年份；有填就必須合理（無可靠來源的留空，交給 REVIEW 查核）', () => {
    const stores = DATA.pois.filter((p) => p.type === 'store');
    expect(stores.length).toBeGreaterThan(5);
    const dated = stores.filter((s) => s.since !== undefined);
    expect(dated.length / stores.length).toBeGreaterThanOrEqual(0.5);
    for (const s of dated) {
      expect(s.since, s.id).toBeGreaterThan(1700);
      expect(s.since, s.id).toBeLessThan(2026);
    }
  });
  it('每個區域都有足夠的景點與餐食可以排滿一天', () => {
    for (const r of Object.keys(REGIONS)) {
      const list = DATA.pois.filter((p) => p.region === r);
      const meals = list.filter((p) => ['food', 'night'].includes(p.type));
      expect(list.length, r).toBeGreaterThanOrEqual(8);
      expect(meals.length, r).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('想去的區域', () => {
  for (const r of ['north', 'ruifang', 'wulai', 'yingge', 'taoyuan']) {
    it(`選「${REGIONS[r]}」時，大部分景點落在該區`, () => {
      const plan = planDay(DATA, { ...base, regions: [r] });
      const acts = plan.stops.filter((s) => s.phase === 'activity');
      expect(acts.length).toBeGreaterThanOrEqual(2);
      const inside = acts.filter((s) => s.poi.region === r).length;
      expect(inside / acts.length, plan.stops.map((s) => s.poi.name).join('、')).toBeGreaterThanOrEqual(0.5);
    });
  }
  it('不選區域時以台北市區為主', () => {
    const plan = planDay(DATA, base);
    expect(plan.stops.every((s) => (s.poi.region ?? 'taipei') === 'taipei')).toBe(true);
  });
  it('區域寫進分享連結，非法值會被濾掉', () => {
    const o = fromQuery(`?${toQuery({ ...fromQuery(''), regions: ['ruifang', 'taoyuan'] })}`);
    expect(o.regions).toEqual(['ruifang', 'taoyuan']);
    expect(fromQuery('?r=ruifang,hacker,ruifang').regions).toEqual(['ruifang']);
  });
});

describe('長距離交通', () => {
  it('台北車站到九份搭大眾運輸超過 1 小時、計程車快於大眾運輸', () => {
    const a = { lat: 25.0478, lng: 121.517 };
    const b = DATA.pois.find((p) => p.id.includes('jiufen'));
    const metro = estimateLeg(a, b, { mode: 'metro' });
    const taxi = estimateLeg(a, b, { mode: 'taxi' });
    expect(metro.minutes).toBeGreaterThan(60);
    expect(taxi.minutes).toBeLessThan(metro.minutes);
  });
});

describe('預設地點', () => {
  it('台北、新北、桃園三組，每個地點都合法', () => {
    expect(PRESET_GROUPS.map((g) => g.name)).toEqual(['台北市', '新北市', '桃園市']);
    for (const g of PRESET_GROUPS) for (const p of g.places) expect(isValidPlace(p), p.name).toBe(true);
  });
});

describe('NLSC 圖磚', () => {
  it('台北車站在 z=12 的圖磚編號正確（與 OSM 演算法一致）', () => {
    expect(tileXY(25.0478, 121.517, 12)).toEqual({ x: 3430, y: 1753, z: 12 });
    expect(tileUrl(25.0478, 121.517, 12)).toBe('https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/12/1753/3430');
  });
});

describe('分享圖卡', () => {
  it('列出起點、每一站與終點，時間遞增', () => {
    const plan = planDay(DATA, { ...base, endPlace: { name: '台北車站', lat: 25.0478, lng: 121.517 } });
    const rows = cardRows(plan);
    expect(rows.length).toBe(plan.stops.length + 2);
    expect(rows[0].mark).toBe('起');
    expect(rows.at(-1).mark).toBe('終');
    const times = rows.map((r) => r.time);
    expect([...times].sort()).toEqual(times);
  });
});
