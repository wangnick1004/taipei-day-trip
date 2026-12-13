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

export const REGIONS = {
  taipei: '台北市區',
  north: '淡水・北海岸',
  ruifang: '九份・平溪',
  wulai: '新店・烏來・深坑',
  yingge: '板橋・鶯歌・三峽',
  taoyuan: '桃園・大溪・石門',
};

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

// 地點選擇視窗裡的快速選項，依地區分組
export const PRESET_GROUPS = [
  { name: '台北市', places: Object.values(START_POINTS).concat([
    { name: '南港站', lat: 25.0521, lng: 121.6068 },
    { name: '松山機場', lat: 25.0632, lng: 121.552 },
    { name: '動物園站', lat: 24.9983, lng: 121.5794 },
  ]) },
  { name: '新北市', places: [
    { name: '板橋站', lat: 25.0136, lng: 121.4625 },
    { name: '淡水站', lat: 25.1678, lng: 121.4455 },
    { name: '新店站', lat: 24.9578, lng: 121.5375 },
    { name: '三重站', lat: 25.0557, lng: 121.4847 },
    { name: '新莊站', lat: 25.0362, lng: 121.4523 },
    { name: '永安市場站', lat: 25.0028, lng: 121.5112 },
    { name: '瑞芳火車站', lat: 25.1088, lng: 121.8060 },
  ] },
  { name: '桃園市', places: [
    { name: '桃園火車站', lat: 24.989, lng: 121.3135 },
    { name: '中壢火車站', lat: 24.9536, lng: 121.2256 },
    { name: '高鐵桃園站', lat: 25.0129, lng: 121.215 },
    { name: '桃園機場第一航廈', lat: 25.0805, lng: 121.231 },
    { name: '桃園機場第二航廈', lat: 25.0767, lng: 121.2337 },
  ] },
];

// 會合點候選：主要捷運轉乘站（含新北常見出發點），多人從不同地方出發時從這裡挑
export const MEETING_HUBS = [
  ...Object.values(START_POINTS),
  { name: '古亭站', lat: 25.0263, lng: 121.5228, area: '中正' },
  { name: '大安站', lat: 25.033, lng: 121.5435, area: '大安' },
  { name: '南京復興站', lat: 25.052, lng: 121.544, area: '松山' },
  { name: '民權西路站', lat: 25.0626, lng: 121.5193, area: '大同' },
  { name: '東門站', lat: 25.0339, lng: 121.5288, area: '大安' },
  { name: '南港站', lat: 25.0521, lng: 121.6068, area: '南港' },
  { name: '板橋站', lat: 25.0136, lng: 121.4625, area: '板橋' },
  { name: '大坪林站', lat: 24.9828, lng: 121.5413, area: '新店' },
  { name: '三重站', lat: 25.0557, lng: 121.4847, area: '三重' },
  { name: '淡水站', lat: 25.1678, lng: 121.4455, area: '淡水' },
  { name: '桃園火車站', lat: 24.989, lng: 121.3135, area: '桃園' },
  { name: '高鐵桃園站', lat: 25.0129, lng: 121.215, area: '中壢' },
];

// 節奏：stay＝停留時間倍率，buffer＝每站之間留給休息、拍照、臨時逛小店的分鐘數
export const PACE = {
  relaxed: { stay: 1.15, buffer: 30, label: '悠閒' },
  normal: { stay: 1.0, buffer: 20, label: '標準' },
  packed: { stay: 0.9, buffer: 10, label: '緊湊' },
};

const ACTIVITY = new Set(['sight', 'museum', 'nature', 'shop', 'store', 'event']);
const MEAL = new Set(['food']);
const DINNER = new Set(['food', 'night']);
const STRETCH_STEPS = [1.9, 1.6, 1.35, 1.15];

export const DEFAULT_OPTIONS = {
  date: '2026-12-19',
  start: '09:30',
  end: '21:00',
  people: 2,
  members: { elder: false, kids: false, wheelchair: false, stroller: false },
  diet: 'none', // none | lacto | vegan
  mode: 'metro',
  pace: 'relaxed',
  sights: 3, // 景點數量上限（不含用餐、下午茶、必經地點）
  interests: [],
  regions: [], // 想去的區域（REGIONS 的 key），空陣列＝以出發地附近為主
  from: 'taipeimain', // 沒有自訂出發地時使用的預設站
  origins: [], // [{name, lat, lng}]，多個代表同行者從不同地方出發
  endPlace: null, // {name, lat, lng}，結束時要抵達的地點
  waypoints: [], // [{name, lat, lng, dur, at?}]，中途必經；at＝指定抵達時間 "HH:MM"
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
  // lateMeal：被指定時間的必經點擋住時，用餐時段往後延，結束後補吃
  if (!state.lunch && t >= toMin(state.earlyLunch ? '10:45' : '11:15') && t <= toMin(state.lateMeal ? '15:30' : '13:30')) return 'lunch';
  if (state.lunch && !state.tea && state.wantTea && t >= toMin('14:30') && t <= toMin('16:30') && state.sinceMeal >= 1)
    return 'tea';
  if (!state.dinner && t >= toMin('17:15') && t <= toMin(state.lateMeal ? '21:00' : '19:45') && endT - t >= 60) return 'dinner';
  return 'activity';
}

/**
 * 多人從不同地方出發：挑一個會合站，讓「等最久的那個人」交通時間最短，
 * 其次讓大家的交通時間總和最短（公平優先，再看效率）。
 */
export function findMeetingPoint(origins, opt) {
  let best = null;
  for (const hub of MEETING_HUBS) {
    const legs = origins.map((o) => estimateLeg(o, hub, opt));
    const worst = Math.max(...legs.map((l) => l.minutes));
    const total = legs.reduce((a, l) => a + l.minutes, 0);
    const cost = worst + total * 0.3;
    if (!best || cost < best.cost) best = { hub, legs, cost };
  }
  return best;
}

function normalize(input) {
  const opt = { ...DEFAULT_OPTIONS, ...input, members: { ...DEFAULT_OPTIONS.members, ...(input.members || {}) } };
  if (!opt.origins?.length) opt.origins = [START_POINTS[opt.from] ?? START_POINTS.taipeimain];
  opt.waypoints = opt.waypoints ?? [];
  return opt;
}

/**
 * 主程式：排出一天的行程。
 * 先用正常停留時間排一次；如果設了景點數量上限、一天還有空，
 * 再試著把停留時間拉長（1.9 倍起往下試），挑「景點數不減少」的最寬鬆版本。
 * @param {object} data  { pois, events }
 * @param {object} input 使用者條件，欄位見 DEFAULT_OPTIONS
 */
export function planDay(data, input) {
  const opt = normalize(input);
  // 換過站（exclude 不為空）時，沿用「沒換站時」決定的拉長倍率；
  // 否則倍率一變，所有停留時間跟著變，換掉第 4 站會連前 3 站都改掉。
  if (opt.exclude.length) {
    const stretch = planDay(data, { ...opt, exclude: [] }).stretch;
    const r = planCore(data, opt, stretch);
    r.stretch = stretch;
    return r;
  }
  const base = planCore(data, opt, 1);
  for (const s of STRETCH_STEPS) {
    const r = planCore(data, opt, s);
    if (r.counts.sights >= base.counts.sights && r.counts.meals >= base.counts.meals && r.counts.waypoints >= base.counts.waypoints) {
      r.stretch = s;
      return r;
    }
  }
  base.stretch = 1;
  return base;
}

function planCore(data, opt, stretch) {
  const weekday = weekdayOf(opt.date);
  // 隨機擾動由「seed＋地點 id」決定，而不是依序取亂數：
  // 這樣排除某個地點時，其他地點的分數不會跟著改變，換掉一站不會影響前面的行程。
  const rand = (id) => hashUnit(`${opt.seed}:${id}`);
  const pace = PACE[opt.pace] ?? PACE.relaxed;
  const needAcc = accRequired(opt.members);
  const needVeg = vegRequired(opt.diet);
  const startT = toMin(opt.start);
  const endT = toMin(opt.end);
  const maxSights = Math.max(1, Math.min(10, opt.sights || 3));

  // 起點：一個人就是出發地本身；多個出發地先算會合點
  let meetup = null;
  let startPlace = opt.origins[0];
  if (opt.origins.length > 1) {
    const m = findMeetingPoint(opt.origins, opt);
    startPlace = m.hub;
    meetup = {
      hub: m.hub,
      legs: opt.origins.map((o, i) => ({ origin: o, leg: m.legs[i], departAt: startT - m.legs[i].minutes })),
    };
  }
  const endPlace = opt.endPlace;

  const poisById = Object.fromEntries(data.pois.map((p) => [p.id, p]));
  const dayEvents = eventsForDate(data.events, poisById, opt.date);
  const eventsByPoi = {};
  for (const ev of dayEvents) if (ev.poi) (eventsByPoi[ev.poi] ||= []).push(ev);

  const standaloneEvents = dayEvents.filter((e) => !e.poi).map(eventAsPoi);
  const must = new Set(opt.must);
  for (const ev of dayEvents) if (ev.poi && must.has(ev.id)) must.add(ev.poi);
  const exclude = new Set(opt.exclude);

  // 中途必經地點轉成排程器看得懂的格式
  const waypoints = opt.waypoints.map((w, i) => ({
    id: `wp-${i}`,
    name: w.name,
    type: 'waypoint',
    area: '',
    lat: w.lat,
    lng: w.lng,
    mrt: '',
    dur: w.dur || 30,
    cost: 0,
    acc: 2,
    indoor: false,
    tags: [],
    h: '24h',
    at: w.at ? toMin(w.at) : null,
    desc: w.at ? `你指定 ${w.at} 抵達的地點。` : '你指定要經過的地點，排在最順路的時候。',
    isWaypoint: true,
  }));

  const skipped = [];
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
    // 指定時間落在中午：午餐提早開放，盡量在約定前吃完
    earlyLunch: waypoints.some((w) => w.at != null && w.at >= toMin('12:00') && w.at <= toMin('14:30')),
  };

  const stayFor = (p) => {
    if (p.isWaypoint) return p.dur;
    const mult = ACTIVITY.has(p.type) ? pace.stay * stretch : pace.stay * Math.min(stretch, 1.25);
    return Math.round(Math.min(p.dur * mult, p.dur + 90));
  };

  const stops = [];
  const used = new Set();
  let here = { ...startPlace, id: '__start' };
  let t = startT;
  let sights = 0;
  let guard = 0;

  while (t < endT - 20 && guard++ < 60) {
    const phase = phaseAt(t, state, endT);
    const limitReached = sights >= maxSights;
    let allowed = phase === 'lunch' ? MEAL : phase === 'dinner' ? DINNER : phase === 'tea' ? new Set(['cafe']) : ACTIVITY;
    if (phase === 'activity' && limitReached) allowed = new Set();

    let deadline = endT;
    if (phase === 'activity') {
      if (!state.lunch && t < toMin('13:30') && !state.lateMeal) deadline = toMin('13:30');
      else if (!state.dinner && t < toMin('19:30')) deadline = toMin('19:30');
    }

    const appt = waypoints.find((w) => w.at != null && !used.has(w.id));
    const buffer = stops.length ? pace.buffer : 0;
    const timeShare = (t - startT) / Math.max(60, endT - startT);

    let best = null;
    const consider = (p, isWp) => {
      const leg = estimateLeg(here, p, opt);
      // 趕赴指定時間的那一段，休息緩衝最多 15 分鐘（和「跳到準時出發」的計算一致）
      const arrive = t + (isWp && p.at != null ? Math.min(buffer, 15) : buffer) + leg.minutes;
      const stay = stayFor(p);
      let begin;
      if (isWp && p.at != null) {
        if (arrive > p.at + 10 || p.at - arrive > 25) return; // 指定時間：只能準時或略早到
        begin = Math.max(arrive, p.at);
      } else {
        begin = fitVisit(p, weekday, arrive, stay);
        if (begin == null) return;
        if (!isWp && begin + stay > deadline) return;
      }
      if (begin + stay > endT) return;
      if (phase === 'tea' && !isWp && begin > toMin('16:45')) return;
      // 不能讓這一站耽誤到後面的指定時間
      if (appt && p !== appt && begin + stay + Math.min(pace.buffer, 15) + estimateLeg(p, appt, opt).minutes > appt.at) return;
      // 有終點：看完之後還要來得及趕到終點
      if (endPlace && begin + stay + Math.min(pace.buffer, 15) + estimateLeg(p, endPlace, opt).minutes > endT) return;

      let score;
      let reasons;
      if (isWp) {
        // 未指定時間的必經點：越晚加分越多，一定會排進去，但會挑順路的時候
        score = p.at != null ? 500 : timeShare ** 2 * 300 - 5 - leg.minutes * 0.4;
        reasons = [p.at != null ? '你指定的時間' : '你指定要經過'];
      } else {
        ({ score, reasons } = scoreCandidate(p, { opt, leg, begin, stay, eventsByPoi, must, rand, prev: stops.at(-1)?.poi, earlier: stops.slice(0, -1).map((s) => s.poi), phase }));
        if (endPlace && begin > endT - 180) score -= estimateLeg(p, endPlace, opt).minutes * 0.25;
      }
      if (!best || score > best.score) best = { p, leg, arrive, begin, stay, score, reasons };
    };

    for (const p of pool) if (!used.has(p.id) && allowed.has(p.type)) consider(p, false);
    for (const w of waypoints) {
      if (used.has(w.id)) continue;
      if (w.at == null && phase !== 'activity') continue; // 未指定時間的必經點不佔用餐時段
      consider(w, true);
    }

    if (!best) {
      // 有指定時間的必經點還沒到：直接把時間推到「剛好準時出發」
      if (appt) {
        const jump = appt.at - Math.min(pace.buffer, 15) - estimateLeg(here, appt, opt).minutes;
        if (jump > t) {
          if (phase === 'lunch' || phase === 'dinner') state.lateMeal = true;
          t = jump;
          continue;
        }
        used.add(appt.id); // 已經來不及了
        skipped.push({ id: appt.id, name: appt.name, reason: '前面的行程趕不上指定時間' });
        continue;
      }
      if (phase === 'lunch') { state.lunch = true; continue; }
      if (phase === 'dinner') { state.dinner = true; continue; }
      if (phase === 'tea') { state.tea = true; continue; }
      if (limitReached) {
        // 景點數已滿：直接跳到下一個用餐時段，中間的空檔交給「拉長停留」去填
        const next = [
          !state.lunch && toMin('11:15'),
          state.lunch && state.wantTea && !state.tea && toMin('14:30'),
          !state.dinner && toMin('17:15'),
        ].filter((x) => x && x > t);
        const pendingWp = waypoints.some((w) => !used.has(w.id));
        if (next.length) { t = Math.min(...next); continue; }
        if (pendingWp) { t += 20; continue; }
        break;
      }
      t += 20;
      if (!state.lunch && t > toMin('13:30')) state.lunch = true;
      continue;
    }

    const { p, leg, arrive, begin, stay } = best;
    const evs = (eventsByPoi[p.id] ?? []).map((ev) => {
      const slot = nextSlotWithin(ev, begin, begin + stay);
      return { id: ev.id, name: ev.name, kind: ev.kind, desc: ev.desc, at: slot ?? Math.max(begin, ev.start) };
    }).filter((ev) => ev.at <= begin + stay);

    const stopPhase = p.isWaypoint ? 'waypoint' : phase;
    stops.push({
      poi: p,
      phase: stopPhase,
      leg,
      arrive,
      depart: arrive - leg.minutes,
      start: begin,
      end: begin + stay,
      reasons: best.reasons,
      events: evs,
      warnings: p.isWaypoint ? [] : warningsFor(p, opt),
    });
    used.add(p.id);
    here = p;
    t = begin + stay;

    if (stopPhase === 'lunch') { state.lunch = true; state.sinceMeal = 0; state.lateMeal = false; }
    else if (stopPhase === 'dinner') { state.dinner = true; state.sinceMeal = 0; state.lateMeal = false; }
    else if (stopPhase === 'tea') { state.tea = true; }
    else if (stopPhase === 'activity') { state.sinceMeal++; sights++; }
  }

  for (const w of waypoints) {
    if (!used.has(w.id)) skipped.push({ id: w.id, name: w.name, reason: '時間排不進去' });
  }

  let finale = null;
  if (endPlace) {
    const leg = estimateLeg(here, endPlace, opt);
    // 從最後一站結束起算（t 可能已經為了等用餐時段往後跳，不能拿來算）
    const lastEnd = stops.length ? stops.at(-1).end : startT;
    const depart = stops.length ? lastEnd + Math.min(pace.buffer, 15) : startT;
    finale = { place: endPlace, leg, depart, arrive: depart + leg.minutes };
  }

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
    start: startPlace,
    meetup,
    finale,
    stops,
    counts: {
      sights,
      meals: stops.filter((s) => ['lunch', 'dinner', 'tea'].includes(s.phase)).length,
      waypoints: stops.filter((s) => s.phase === 'waypoint').length,
    },
    summary: summarize(stops, opt, finale, meetup),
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

  // 想去的區域：區域內大幅加分、區域外扣分，讓遠一點的地方（九份、大溪）也能排進來
  if (opt.regions?.length) {
    const isActivity = ACTIVITY.has(p.type);
    if (opt.regions.includes(p.region ?? 'taipei')) {
      score += isActivity ? 35 : 20;
      reasons.push(`在你選的區域：${REGIONS[p.region ?? 'taipei']}`);
    } else score -= isActivity ? 25 : 10;
  }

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

function summarize(stops, opt, finale, meetup) {
  let travel = 0;
  let transport = 0;
  let tickets = 0;
  let walkKm = 0;
  const legs = stops.map((s) => s.leg);
  if (finale) legs.push(finale.leg);
  for (const l of legs) {
    travel += l.minutes;
    transport += l.costPerPerson;
    if (l.mode === 'walk') walkKm += l.km;
  }
  for (const s of stops) tickets += s.poi.cost ?? 0;
  const first = stops[0];
  const last = stops.at(-1);
  return {
    count: stops.length,
    sights: stops.filter((s) => s.phase === 'activity').length,
    travelMinutes: travel,
    transportPerPerson: transport,
    spendPerPerson: tickets,
    totalPerPerson: transport + tickets,
    walkKm: Math.round(walkKm * 10) / 10,
    begin: meetup ? toMin(opt.start) : first ? first.depart : toMin(opt.start),
    finish: finale ? finale.arrive : last ? last.end : toMin(opt.start),
  };
}
