import { describe, it, expect } from 'vitest';
import poisData from '../src/data/pois.json';
import eventsData from '../src/data/events.json';
import { planDay, openingOn } from '../src/lib/planner.js';
import { estimateLeg, metroFare, taxiFare } from '../src/lib/transport.js';
import { isActiveOn } from '../src/lib/events.js';
import { toMin, fmt, weekdayOf } from '../src/lib/util.js';
import { toQuery, fromQuery } from '../src/lib/state.js';

const DATA = { pois: poisData.pois, events: eventsData.events };
const byId = Object.fromEntries(DATA.pois.map((p) => [p.id, p]));

describe('資料完整性', () => {
  it('每個地點都有必要欄位，座標落在台北範圍內', () => {
    const ids = new Set();
    for (const p of DATA.pois) {
      expect(ids.has(p.id), `重複 id: ${p.id}`).toBe(false);
      ids.add(p.id);
      expect(p.lat).toBeGreaterThan(24.95);
      expect(p.lat).toBeLessThan(25.2);
      expect(p.lng).toBeGreaterThan(121.44);
      expect(p.lng).toBeLessThan(121.62);
      expect([0, 1, 2]).toContain(p.acc);
      expect(p.dur).toBeGreaterThan(0);
      if (['food', 'night', 'cafe'].includes(p.type)) expect([0, 1, 2]).toContain(p.veg);
    }
  });
  it('活動指到的地點都存在', () => {
    for (const e of DATA.events) if (e.poi) expect(byId[e.poi], e.id).toBeTruthy();
  });
});

describe('工具函式', () => {
  it('時間轉換', () => {
    expect(toMin('09:30')).toBe(570);
    expect(fmt(570)).toBe('09:30');
  });
  it('星期判斷不受時區影響', () => {
    expect(weekdayOf('2026-12-13')).toBe(0);
    expect(weekdayOf('2026-12-19')).toBe(6);
  });
  it('票價', () => {
    expect(metroFare(3)).toBe(20);
    expect(metroFare(9)).toBe(30);
    expect(metroFare(80)).toBe(65);
    expect(taxiFare(1)).toBe(85);
    expect(taxiFare(2.25)).toBe(110);
  });
});

describe('交通估算', () => {
  const a = { lat: 25.0478, lng: 121.517 };
  it('近距離改走路', () => {
    expect(estimateLeg(a, { lat: 25.05, lng: 121.518 }).mode).toBe('walk');
  });
  it('有輪椅時 YouBike 自動改搭捷運', () => {
    const leg = estimateLeg(a, byId.taipei101, { mode: 'bike', members: { wheelchair: true } });
    expect(leg.mode).toBe('metro');
    expect(leg.note).toMatch(/捷運/);
  });
  it('計程車費用依人數分車攤提', () => {
    const one = estimateLeg(a, byId.taipei101, { mode: 'taxi', people: 4 });
    const two = estimateLeg(a, byId.taipei101, { mode: 'taxi', people: 5 });
    expect(two.note).toMatch(/2 台/);
    expect(two.costPerPerson).toBeGreaterThan(one.costPerPerson);
  });
});

describe('活動日期', () => {
  const flower = DATA.events.find((e) => e.id === 'e-jianguo-flower');
  const beitou = DATA.events.find((e) => e.id === 'e-beitou-spring');
  it('週末市集只在週末出現', () => {
    expect(isActiveOn(flower, '2026-12-19')).toBe(true);
    expect(isActiveOn(flower, '2026-12-16')).toBe(false);
  });
  it('跨年的季節活動', () => {
    expect(isActiveOn(beitou, '2027-01-10')).toBe(true);
    expect(isActiveOn(beitou, '2026-07-10')).toBe(false);
  });
});

describe('排程器', () => {
  const base = { date: '2026-12-19', start: '09:30', end: '21:00' };

  it('時間依序不重疊，且都在營業時間內', () => {
    const plan = planDay(DATA, base);
    expect(plan.stops.length).toBeGreaterThan(4);
    let t = toMin('09:30');
    for (const s of plan.stops) {
      expect(s.start).toBeGreaterThanOrEqual(t);
      const ranges = openingOn(s.poi, plan.weekday);
      expect(ranges.some(([o, c]) => s.start >= o && s.end <= c), s.poi.name).toBe(true);
      t = s.end;
    }
    expect(t).toBeLessThanOrEqual(toMin('21:00'));
  });

  it('有午餐和晚餐', () => {
    const phases = planDay(DATA, base).stops.map((s) => s.phase);
    expect(phases).toContain('lunch');
    expect(phases).toContain('dinner');
  });

  it('輪椅同行：所有地點都是全程可通行', () => {
    const plan = planDay(DATA, { ...base, members: { wheelchair: true } });
    for (const s of plan.stops) expect(s.poi.acc, s.poi.name).toBe(2);
  });

  it('全素：所有餐飲地點都有全素選擇', () => {
    const plan = planDay(DATA, { ...base, diet: 'vegan' });
    for (const s of plan.stops) if (s.phase !== 'activity') expect(s.poi.veg, s.poi.name).toBe(2);
  });

  it('週一不排休館的地點', () => {
    const plan = planDay(DATA, { ...base, date: '2026-12-14' });
    for (const s of plan.stops) expect(s.poi.closed ?? []).not.toContain(1);
  });

  it('同一組條件結果相同；換 seed 會變', () => {
    const a = planDay(DATA, base).stops.map((s) => s.poi.id);
    const b = planDay(DATA, base).stops.map((s) => s.poi.id);
    const c = planDay(DATA, { ...base, seed: 5 }).stops.map((s) => s.poi.id);
    expect(a).toEqual(b);
    expect(c).not.toEqual(a);
  });

  it('換掉某一站，它之前的行程不變', () => {
    const a = planDay(DATA, base).stops.map((s) => s.poi.id);
    const b = planDay(DATA, { ...base, exclude: [a[3]] }).stops.map((s) => s.poi.id);
    expect(b.slice(0, 3)).toEqual(a.slice(0, 3));
    expect(b).not.toContain(a[3]);
  });

  it('指定要參加的活動會被排進去', () => {
    const plan = planDay(DATA, { ...base, must: ['e-tfam-night'] });
    expect(plan.stops.map((s) => s.poi.id)).toContain('tfam');
  });

  it('無障礙條件不符的必去地點會說明原因', () => {
    const plan = planDay(DATA, { ...base, must: ['xiangshan'], members: { wheelchair: true } });
    expect(plan.skipped[0]?.reason).toMatch(/無障礙/);
  });

  it('大量隨機條件都不會出錯', () => {
    const modes = ['metro', 'bus', 'taxi', 'bike', 'car'];
    for (let i = 0; i < 200; i++) {
      const d = `2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}`;
      const plan = planDay(DATA, {
        date: d,
        start: ['07:00', '09:30', '13:00', '16:00'][i % 4],
        end: ['12:00', '18:00', '21:00', '23:00'][(i >> 2) % 4],
        people: (i % 9) + 1,
        members: { elder: i % 2 === 0, kids: i % 3 === 0, wheelchair: i % 5 === 0, stroller: i % 7 === 0 },
        diet: ['none', 'lacto', 'vegan'][i % 3],
        mode: modes[i % 5],
        pace: ['relaxed', 'normal', 'packed'][i % 3],
        rain: i % 4 === 0,
        seed: (i % 6) + 1,
      });
      for (let k = 1; k < plan.stops.length; k++) expect(plan.stops[k].start).toBeGreaterThanOrEqual(plan.stops[k - 1].end);
    }
  });
});

describe('分享連結', () => {
  it('條件可以來回轉換', () => {
    const o = fromQuery('', '2026-12-19');
    const custom = { ...o, people: 4, members: { ...o.members, kids: true }, diet: 'vegan', interests: ['夜景'], must: ['e-tfam-night'], seed: 3 };
    expect(fromQuery(toQuery(custom), '2026-12-19')).toEqual(custom);
  });
  it('壞掉的參數退回預設值', () => {
    const o = fromQuery('?n=999&go=rocket&t=25:00-xx&d=hello', '2026-12-19');
    expect(o.people).toBe(2);
    expect(o.mode).toBe('metro');
    expect(o.date).toBe('2026-12-19');
  });
});
