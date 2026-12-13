import { describe, it, expect } from 'vitest';
import poisData from '../src/data/pois.json';
import eventsData from '../src/data/events.json';
import moreData from '../src/data/pois-newtaipei-taoyuan.json';
import { planDay, openingOn, findMeetingPoint, MEETING_HUBS } from '../src/lib/planner.js';
import { isValidPlace } from '../src/lib/places.js';
import { estimateLeg, metroFare, taxiFare } from '../src/lib/transport.js';
import { isActiveOn } from '../src/lib/events.js';
import { toMin, fmt, weekdayOf } from '../src/lib/util.js';
import { toQuery, fromQuery } from '../src/lib/state.js';

const DATA = { pois: [...poisData.pois, ...moreData.pois], events: eventsData.events };
const byId = Object.fromEntries(DATA.pois.map((p) => [p.id, p]));

describe('資料完整性', () => {
  it('每個地點都有必要欄位，座標落在北北桃範圍內', () => {
    const ids = new Set();
    for (const p of DATA.pois) {
      expect(ids.has(p.id), `重複 id: ${p.id}`).toBe(false);
      ids.add(p.id);
      expect(p.lat, p.id).toBeGreaterThan(24.75);
      expect(p.lat, p.id).toBeLessThan(25.3);
      expect(p.lng, p.id).toBeGreaterThan(120.95);
      expect(p.lng, p.id).toBeLessThan(121.9);
      expect(['taipei', 'north', 'ruifang', 'wulai', 'yingge', 'taoyuan'], p.id).toContain(p.region);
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
    const a = planDay(DATA, { ...base, sights: 6, pace: 'normal' }).stops.map((s) => s.poi.id);
    const b = planDay(DATA, { ...base, sights: 6, pace: 'normal', exclude: [a[3]] }).stops.map((s) => s.poi.id);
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

describe('景點數量與節奏', () => {
  const base = { date: '2026-12-19', start: '09:30', end: '21:00' };
  const sightsOf = (plan) => plan.stops.filter((s) => s.phase === 'activity').length;

  it('預設是 3 個景點、悠閒節奏', () => {
    const plan = planDay(DATA, base);
    expect(sightsOf(plan)).toBe(3);
    expect(plan.options.pace).toBe('relaxed');
  });

  it('景點數量上限 1～8 都會遵守', () => {
    for (let n = 1; n <= 8; n++) expect(sightsOf(planDay(DATA, { ...base, sights: n }))).toBeLessThanOrEqual(n);
  });

  it('悠閒節奏下，每站之間至少留 30 分鐘（扣掉交通）', () => {
    const { stops } = planDay(DATA, base);
    for (let k = 1; k < stops.length; k++) {
      expect(stops[k].start - stops[k - 1].end - stops[k].leg.minutes).toBeGreaterThanOrEqual(30);
    }
  });

  it('景點少時會拉長停留時間', () => {
    const few = planDay(DATA, { ...base, sights: 2 });
    expect(few.stretch).toBeGreaterThan(1);
    const s = few.stops.find((x) => x.phase === 'activity');
    expect(s.end - s.start).toBeGreaterThan(s.poi.dur);
  });
});

describe('起點、會合、必經與終點', () => {
  const base = { date: '2026-12-19', start: '09:30', end: '21:00' };
  const banqiao = { name: '板橋', lat: 25.0136, lng: 121.4625 };
  const neihu = { name: '內湖', lat: 25.0795, lng: 121.5755 };

  it('單一自訂出發地：從那裡出發，不算會合', () => {
    const plan = planDay(DATA, { ...base, origins: [neihu] });
    expect(plan.meetup).toBeNull();
    expect(plan.start.name).toBe('內湖');
  });

  it('多個出發地：會合站讓最久的人等最少', () => {
    const m = findMeetingPoint([banqiao, neihu], { mode: 'metro' });
    expect(MEETING_HUBS).toContain(m.hub);
    // 不會選到其中一人的家門口（那樣另一人要跑很遠）
    expect(m.hub.name).not.toBe('板橋站');
    const plan = planDay(DATA, { ...base, origins: [banqiao, neihu] });
    expect(plan.meetup.legs).toHaveLength(2);
    for (const l of plan.meetup.legs) expect(l.departAt).toBeLessThan(toMin('09:30'));
  });

  it('終點：抵達時間不超過結束時間', () => {
    for (const end of ['17:00', '19:00', '21:00']) {
      const plan = planDay(DATA, { ...base, end, endPlace: { name: '台北車站', lat: 25.0478, lng: 121.517 }, sights: 6, pace: 'normal' });
      expect(plan.finale.arrive).toBeLessThanOrEqual(toMin(end));
    }
  });

  it('指定時間的必經點準時抵達，而且不會因此少掉午餐', () => {
    const plan = planDay(DATA, { ...base, waypoints: [{ name: '飯店', lat: 25.0446, lng: 121.5235, dur: 60, at: '14:00' }] });
    const wp = plan.stops.find((s) => s.phase === 'waypoint');
    expect(wp.start).toBe(toMin('14:00'));
    expect(plan.stops.some((s) => s.phase === 'lunch')).toBe(true);
  });

  it('沒指定時間的必經點一定會排進去', () => {
    const plan = planDay(DATA, { ...base, waypoints: [{ name: '朋友家', lat: 25.0601, lng: 121.5432, dur: 40, at: '' }] });
    expect(plan.stops.some((s) => s.poi.name === '朋友家')).toBe(true);
  });

  it('座標檢查：台灣以外或缺名稱的地點會被擋掉', () => {
    expect(isValidPlace({ name: '台北', lat: 25.04, lng: 121.5 })).toBe(true);
    expect(isValidPlace({ name: '東京', lat: 35.68, lng: 139.76 })).toBe(false);
    expect(isValidPlace({ name: '', lat: 25.04, lng: 121.5 })).toBe(false);
  });

  it('地點會寫進分享連結並正確讀回', () => {
    const o = fromQuery('', '2026-12-19');
    const custom = { ...o, sights: 5, origins: [banqiao, neihu], endPlace: { name: '台北車站', lat: 25.0478, lng: 121.517 }, waypoints: [{ name: '飯店', lat: 25.0446, lng: 121.5235, dur: 60, at: '14:00' }] };
    expect(fromQuery(toQuery(custom), '2026-12-19')).toEqual(custom);
  });

  it('連結裡的壞地點資料會被忽略', () => {
    const o = fromQuery('?o=not-json&end=[1,2]&w=[["x",99,99,30,""]]', '2026-12-19');
    expect(o.origins).toEqual([]);
    expect(o.endPlace).toBeNull();
    expect(o.waypoints).toEqual([]);
  });
});
