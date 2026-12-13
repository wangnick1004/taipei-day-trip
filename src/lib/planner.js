// 一日行程排程器：規則過濾 ＋ 評分 ＋ 貪婪排程。
//
// 流程（詳見 docs/ALGORITHM.md）：
//   1. 依同行條件過濾地點（無障礙、飲食、當天是否營業）。
//   2. 從出發點開始，每一步依「現在是什麼時段」決定要找景點、午餐、下午茶、晚餐或夜間行程。
//   3. 對每個候選地點計算分數（興趣、交通時間、當天活動、天氣、節奏），選分數最高的。
//   4. 重複直到時間用完。同一個 seed 必定產生同一份行程，方便分享與除錯。
import { toMin, weekdayOf, haversineKm, hashUnit } from './util.js';
import { estimateLeg } from './transport.js';
import { eventsForDate, eventAsPoi, nextSlotWithin } from './events.js';

export const START_POINTS = {
  taipeimain: { name: '台北車站', lat: 25.0478, lng: 121.517, area: '中正' },
  ximen: { name: '西門站', lat: 25.0421, lng: 121.5082, area: '萬華' },
  zhongshan: { name: '中山站', lat: 25.0527, lng: 121.5203, area: '中山' },
  zhongxiao: { name: '忠孝復興站', lat: 25.0416, lng: 121.5437, area: '大安' },
  cityhall: { name: '市政府站', lat: 25.0411, lng: 121.5652, area: '信義' },
  songshan: { name: '松山站', lat: 25.0496, lng: 121.5776, area: '松山' },
  shilin: { name: '士林站', lat: 25.0935, lng: 121.5262, area: '士林' },
  beitou: { name: '北投站', lat: 25.1321, lng: 121.4986, area: '北投' },
};

const PACE = {
  relaxed: { stay: 1.15, buffer: 15, label: '悠閒' },
  normal: { stay: 1.0, buffer: 10, label: '標準' },
  packed: { stay: 0.85, buffer: 5, label: '緊湊' },
};

const ACTIVITY = new Set(['sight', 'museum', 'nature', 'shop', 'event']);
const MEAL = new Set(['food']);
const DINNER = new Set(['food', 'night']);

export const DEFAULT_OPTIONS = {
  date: '2026-12-19',
  start: '09:30',
  end: '21:00',
  people: 2,
  members: { elder: false, kids: false, wheelchair: false, stroller: false },
  diet: 'none', // none | lacto | vegan
  mode: 'metro',
  pace: 'normal',
  interests: [],
  from: 'taipeimain',
  rain: false,
  must: [],
  exclude: [],
  seed: 1,
};

/** 當天的營業時段（分鐘），休館日回傳 null */
export function openingOn(poi, weekday) {
  if (poi.window) return [poi.window];
  if (poi.h === '24h') return [[0, 24 * 60]];
  if (poi.closed?.includes(weekday)) return null;
  const ranges = poi.hx?.[weekday] ?? poi.h;
  return ranges.map(([a, b]) => [toMin(a), toMin(b)]);
}

/** 在 arrive 抵達，能不能待滿 stay 分鐘？可以的話回傳實際開始時間（可能要等開門） */
function fitVisit(poi, weekday, arrive, stay) {
  const ranges = openingOn(poi, weekday);
  if (!ranges) return null;
  for (const [open, close] of ranges) {
    const begin = Math.max(arrive, open);
    if (begin - arrive > 25) continue; // 不要乾等超過 25 分鐘
    if (begin + stay <= close) return begin;
  }
  return null;
}

function accRequired(members) {
  if (members.wheelchair) return 2;
  if (members.stroller || members.elder) return 1;
  return 0;
}

function vegRequired(diet) {
  return diet === 'vegan' ? 2 : diet === 'lacto' ? 1 : 0;
}

/** 依時段決定這一步要找哪一類地點 */
function phaseAt(t, state, endT) {
  if (!state.lunch && t >= toMin('11:15') && t <= toMin('13:30')) return 'lunch';
  if (state.lunch && !state.tea && state.wantTea && t >= toMin('14:30') && t <= toMin('16:30') && state.sinceMeal >= 1)
    return 'tea';
  if (!state.dinner && t >= toMin('17:15') && t <= toMin('19:45') && endT - t >= 60) return 'dinner';
  return 'activity';
}

/**
 * 主程式：排出一天的行程。
 * @param {object} data  { pois, events }
 * @param {object} input 使用者條件，欄位見 DEFAULT_OPTIONS
 */
export function planDay(data, input) {
  const opt = { ...DEFAULT_OPTIONS, ...input, members: { ...DEFAULT_OPTIONS.members, ...(input.members || {}) } };
  const weekday = weekdayOf(opt.date);
  // 隨機擾動由「seed＋地點 id」決定，而不是依序取亂數：
  // 這樣排除某個地點時，其他地點的分數不會跟著改變，換掉一站不會影響前面的行程。
  const rand = (id) => hashUnit(`${opt.seed}:${id}`);
  const pace = PACE[opt.pace] ?? PACE.normal;
  const needAcc = accRequired(opt.members);
  const needVeg = vegRequired(opt.diet);
  const startT = toMin(opt.start);
  const endT = toMin(opt.end);
  const origin = START_POINTS[opt.from] ?? START_POINTS.taipeimain;

  const poisById = Object.fromEntries(data.pois.map((p) => [p.id, p]));
  const dayEvents = eventsForDate(data.events, poisById, opt.date);
  const eventsByPoi = {};
  for (const ev of dayEvents) if (ev.poi) (eventsByPoi[ev.poi] ||= []).push(ev);

  const standaloneEvents = dayEvents.filter((e) => !e.poi).map(eventAsPoi);
  const must = new Set(opt.must);
  // 使用者指定要參加的活動，如果掛在某個地點上，就把那個地點設為必去
  for (const ev of dayEvents) if (ev.poi && must.has(ev.id)) must.add(ev.poi);
  const exclude = new Set(opt.exclude);

  const skipped = []; // 被條件排除的地點，用來向使用者解釋
  const pool = [...data.pois, ...standaloneEvents].filter((p) => {
    if (exclude.has(p.id)) return false;
    if (p.acc < needAcc) {
      if (must.has(p.id)) skipped.push({ id: p.id, name: p.name, reason: '無障礙條件不符' });
      return false;
    }
    if ((p.type === 'food' || p.type === 'night' || p.type === 'cafe') && (p.veg ?? 0) < needVeg) return false;
    if (!openingOn(p, weekday)) {
      if (must.has(p.id)) skipped.push({ id: p.id, name: p.name, reason: '當天休館' });
      return false;
    }
    return true;
  });

  const state = {
    lunch: startT > toMin('13:30'),
    dinner: endT < toMin('18:30'),
    tea: false,
    wantTea: opt.pace !== 'packed' && endT - startT >= 6 * 60,
    sinceMeal: 0,
  };

  const stops = [];
  const used = new Set();
  let here = { ...origin, id: '__origin' };
  let t = startT;
  let guard = 0;

  while (t < endT - 20 && guard++ < 20) {
    const phase = phaseAt(t, state, endT);
    const allowed = phase === 'lunch' ? MEAL : phase === 'dinner' ? DINNER : phase === 'tea' ? new Set(['cafe']) : ACTIVITY;

    // 「還要留時間吃飯」的截止時間：景點必須在這之前結束
    let deadline = endT;
    if (phase === 'activity') {
      if (!state.lunch && t < toMin('13:30')) deadline = toMin('13:30');
      else if (!state.dinner && t < toMin('19:30')) deadline = toMin('19:30');
    }

    let best = null;
    for (const p of pool) {
      if (used.has(p.id) || !allowed.has(p.type)) continue;
      const leg = estimateLeg(here, p, opt);
      const arrive = t + (stops.length ? pace.buffer : 0) + leg.minutes;
      const stay = Math.round(p.dur * pace.stay);
      const begin = fitVisit(p, weekday, arrive, stay);
      if (begin == null || begin + stay > deadline) continue;
      if (begin + stay > endT) continue;
      if (phase === 'tea' && begin > toMin('16:45')) continue;

      const { score, reasons } = scoreCandidate(p, { opt, leg, begin, stay, eventsByPoi, must, rand, prev: stops.at(-1)?.poi, earlier: stops.slice(0, -1).map((s) => s.poi), phase });
      if (!best || score > best.score) best = { p, leg, arrive, begin, stay, score, reasons };
    }

    if (!best) {
      // 這個時段找不到合適的點：如果是用餐時段就先跳過用餐，避免整天卡住
      if (phase === 'lunch') { state.lunch = true; continue; }
      if (phase === 'dinner') { state.dinner = true; continue; }
      if (phase === 'tea') { state.tea = true; continue; }
      // 景點找不到：可能是太早或卡在用餐前的空檔，往後跳 20 分鐘再試
      t += 20;
      if (!state.lunch && t > toMin('13:30')) state.lunch = true;
      continue;
    }

    const { p, leg, arrive, begin, stay } = best;
    const evs = (eventsByPoi[p.id] ?? []).map((ev) => {
      const slot = nextSlotWithin(ev, begin, begin + stay);
      return { id: ev.id, name: ev.name, kind: ev.kind, desc: ev.desc, at: slot ?? Math.max(begin, ev.start) };
    }).filter((ev) => ev.at <= begin + stay);

    stops.push({
      poi: p,
      phase,
      leg,
      arrive,
      depart: arrive - leg.minutes,
      start: begin,
      end: begin + stay,
      reasons: best.reasons,
      events: evs,
      warnings: warningsFor(p, opt),
    });
    used.add(p.id);
    here = p;
    t = begin + stay;

    if (phase === 'lunch') { state.lunch = true; state.sinceMeal = 0; }
    else if (phase === 'dinner') { state.dinner = true; state.sinceMeal = 0; }
    else if (phase === 'tea') { state.tea = true; }
    else state.sinceMeal++;
  }

  // 必去但沒排進去的點
  const stopIds = new Set(stops.map((s) => s.poi.id));
  for (const id of must) {
    if (stopIds.has(id) || skipped.some((s) => s.id === id)) continue;
    const name = poisById[id]?.name ?? dayEvents.find((e) => e.id === id)?.name;
    if (name && !dayEvents.some((e) => e.id === id && e.poi && stopIds.has(e.poi))) {
      skipped.push({ id, name, reason: '時間或營業時段排不進去' });
    }
  }

  return {
    options: opt,
    weekday,
    stops,
    summary: summarize(stops, opt),
    dayEvents: dayEvents.map((ev) => ({
      ...ev,
      included: stopIds.has(ev.id) || (ev.poi && stopIds.has(ev.poi)),
    })),
    skipped,
  };
}

function scoreCandidate(p, { opt, leg, begin, stay, eventsByPoi, must, rand, prev, earlier, phase }) {
  let score = 10;
  const reasons = [];

  if (must.has(p.id)) { score += 200; reasons.push('你指定要去'); }

  const hits = p.tags.filter((tag) => opt.interests.includes(tag));
  if (hits.length) { score += Math.min(12, hits.length * 6); reasons.push(`符合興趣：${hits.join('、')}`); }

  // 交通時間越長扣越多；超過 25 分鐘的長途移動額外加重扣分，避免一天在城市兩端來回跑
  score -= leg.minutes * 0.4 + Math.max(0, leg.minutes - 25) * 0.35;
  if (leg.mode === 'walk') reasons.push('走路就到');

  const evs = (eventsByPoi[p.id] ?? []).filter((ev) => ev.start <= begin + stay && ev.end >= begin);
  if (evs.length || p.isEvent) {
    score += 7;
  }

  if (opt.members.kids && p.tags.includes('親子')) { score += 7; reasons.push('適合孩子'); }
  if (opt.members.wheelchair && p.acc === 2) reasons.push('輪椅可全程');
  if ((opt.members.elder || opt.members.stroller) && p.acc === 2) score += 2;

  if (opt.rain) {
    if (p.indoor) { score += 7; reasons.push('室內，不怕下雨'); }
    else score -= p.type === 'night' ? 2 : 7;
  }

  // 夜景類地點在傍晚以後加分，清晨扣分
  if (p.tags.includes('夜景')) {
    if (begin >= toMin('16:30')) { score += 7; if (begin >= toMin('17:00')) reasons.push('傍晚到，剛好看夜景'); }
    else if (p.type === 'nature') score -= 4;
  }

  if (phase === 'dinner' && p.type === 'night') score += 3;
  if (opt.people >= 6 && (p.type === 'food') && p.acc === 2) { score += 4; reasons.push('座位多，適合團體'); }
  if (opt.diet !== 'none' && p.veg === 2) { score += 4; reasons.push(opt.diet === 'vegan' ? '有全素選擇' : '素食選擇多'); }
  if (opt.diet === 'lacto' && p.veg === 1) reasons.push('有蛋奶素選擇');

  if (prev) {
    if (prev.type === p.type) score -= 3;
    if (prev.area === p.area) score += 2;
  }
  // 走回頭路：離「更早之前」去過的點不到 400 公尺，代表繞了一圈又回來
  if (earlier.some((q) => haversineKm(q, p) < 0.4)) score -= 10;

  score += rand(p.id) * (opt.seed > 1 ? 9 : 3); // 「換一組」時加大隨機性
  return { score, reasons: reasons.slice(0, 3) };
}

function warningsFor(p, opt) {
  const w = [];
  if (opt.members.wheelchair && p.acc === 2 && /階梯|門檻/.test(p.tip || '')) w.push(p.tip);
  if ((opt.members.elder || opt.members.stroller) && p.acc === 1) w.push('部分路段有階梯或較窄，請放慢腳步');
  if (opt.rain && !p.indoor && p.type !== 'night') w.push('戶外地點，下雨時可考慮換掉');
  return w;
}

function summarize(stops, opt) {
  let travel = 0;
  let transport = 0;
  let tickets = 0;
  let walkKm = 0;
  for (const s of stops) {
    travel += s.leg.minutes;
    transport += s.leg.costPerPerson;
    tickets += s.poi.cost ?? 0;
    if (s.leg.mode === 'walk') walkKm += s.leg.km;
  }
  const first = stops[0];
  const last = stops.at(-1);
  return {
    count: stops.length,
    travelMinutes: travel,
    transportPerPerson: transport,
    spendPerPerson: tickets,
    totalPerPerson: transport + tickets,
    walkKm: Math.round(walkKm * 10) / 10,
    begin: first ? first.depart : toMin(opt.start),
    finish: last ? last.end : toMin(opt.start),
  };
}
