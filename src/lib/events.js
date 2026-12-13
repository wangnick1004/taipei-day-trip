// 判斷某一天有哪些活動，並把活動接到地點上。
import { toMin, weekdayOf } from './util.js';

function mmdd(dateStr) {
  return dateStr.slice(5); // "2026-12-13" → "12-13"
}

/** from～to 可以跨年，例如 "11-01"～"02-28" */
function inSeason(md, from, to) {
  return from <= to ? md >= from && md <= to : md >= from || md <= to;
}

export function isActiveOn(event, dateStr) {
  if (event.repeat === 'daily') return true;
  if (event.repeat === 'weekly') return event.days.includes(weekdayOf(dateStr));
  if (event.repeat === 'season') return inSeason(mmdd(dateStr), event.from, event.to);
  return false;
}

/** 活動當天的時間窗 [開始, 結束]（分鐘） */
export function eventWindow(event) {
  if (event.slots) {
    return [toMin(event.slots[0]), toMin(event.slots[event.slots.length - 1]) + event.dur];
  }
  return [toMin(event.time[0]), toMin(event.time[1])];
}

/** 在 [from, to] 這段停留時間內，下一場整點儀式是幾點；沒有則回傳 null */
export function nextSlotWithin(event, from, to) {
  if (!event.slots) return null;
  const hit = event.slots.map(toMin).find((s) => s >= from && s + event.dur <= to + 20);
  return hit ?? null;
}

const KIND_TAGS = { 市集: ['購物'], 節慶: ['夜景', '藝文'], 展覽: ['藝文'], 花季: ['自然'], 自然: ['自然'], 儀式: ['歷史'] };

/**
 * 回傳當天所有活動，並把沒有對應地點的活動轉成「臨時地點」，讓排程器可以把它排進去。
 */
export function eventsForDate(events, poisById, dateStr) {
  return events
    .filter((e) => isActiveOn(e, dateStr))
    .map((e) => {
      const host = e.poi ? poisById[e.poi] : null;
      const [start, end] = eventWindow(e);
      const place = host
        ? { lat: host.lat, lng: host.lng, area: host.area, region: host.region }
        : { lat: e.lat, lng: e.lng, area: e.area, region: e.region ?? 'taipei' };
      return { ...e, ...place, start, end, hostName: host?.name ?? null };
    });
}

/** 把沒有掛在既有地點上的活動，轉成排程器看得懂的地點格式 */
export function eventAsPoi(ev) {
  return {
    id: ev.id,
    name: ev.name,
    type: 'event',
    area: ev.area,
    region: ev.region,
    lat: ev.lat,
    lng: ev.lng,
    mrt: '',
    dur: ev.dur,
    cost: 0,
    acc: ev.acc ?? 1,
    indoor: false,
    tags: KIND_TAGS[ev.kind] ?? [],
    window: [ev.start, ev.end],
    desc: ev.desc,
    tip: ev.approx ? '日期每年不同，出發前請確認主辦單位公告。' : '',
    isEvent: true,
  };
}
