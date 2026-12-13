// 交通時間與費用的估算模型。
//
// 沒有串接即時路線 API，而是用「直線距離 × 繞路係數 ÷ 平均速度 ＋ 固定的進出站／等車時間」估算。
// 參數來源與誤差說明見 docs/ALGORITHM.md。
import { haversineKm } from './util.js';

// speed：市區平均時速；far：超過 10 公里的部分改用的時速（跨縣市走快速道路、台鐵或客運）
export const MODES = {
  metro: { label: '捷運', long: '捷運＋步行', speed: 30, far: 45, detour: 1.3, overhead: 9, seats: Infinity },
  bus: { label: '公車', long: '公車＋步行', speed: 16, far: 35, detour: 1.4, overhead: 11, seats: Infinity },
  taxi: { label: '計程車', long: '計程車／叫車', speed: 24, far: 55, detour: 1.35, overhead: 6, seats: 4 },
  bike: { label: 'YouBike', long: 'YouBike 微笑單車', speed: 12, far: 12, detour: 1.25, overhead: 5, seats: Infinity },
  car: { label: '自駕', long: '自行開車', speed: 24, far: 55, detour: 1.35, overhead: 12, seats: 5 },
};
const CITY_KM = 10;

/** 台北捷運票價：5 公里內 20 元，之後每 3 公里加 5 元，上限 65 元 */
export function metroFare(km) {
  if (km <= 5) return 20;
  return Math.min(65, 20 + Math.ceil((km - 5) / 3) * 5);
}

/** 台北計程車：起跳 85 元含 1.25 公里，之後每 200 公尺 5 元 */
export function taxiFare(km) {
  if (km <= 1.25) return 85;
  return 85 + Math.ceil((km - 1.25) / 0.2) * 5;
}

/** 依同行成員決定步行速度（km/h）與「可以用走的」距離上限 */
export function walkProfile(members = {}) {
  if (members.wheelchair) return { speed: 3.5, maxKm: 0.6 };
  if (members.elder || members.stroller) return { speed: 3.2, maxKm: 0.6 };
  if (members.kids) return { speed: 3.6, maxKm: 0.8 };
  return { speed: 4.5, maxKm: 1.0 };
}

/** 目的地是否需要轉乘公車或纜車才能到（例如故宮、陽明山、貓空） */
function needsTransfer(poi) {
  return /轉|纜車/.test(poi.mrt || '');
}

/**
 * 估算從 a 到 b 的一段移動。
 * @returns {{mode, label, minutes, km, costPerPerson, note}}
 */
export function estimateLeg(a, b, { mode = 'metro', people = 1, members = {} } = {}) {
  const km = haversineKm(a, b);
  const walk = walkProfile(members);

  // 夠近就直接走路，不論選了什麼交通工具
  if (km <= walk.maxKm) {
    const minutes = Math.max(3, Math.round(((km * 1.25) / walk.speed) * 60));
    return { mode: 'walk', label: '步行', minutes, km: round1(km), costPerPerson: 0, note: '' };
  }

  let useMode = mode;
  let note = '';
  // YouBike 不適用於輪椅、嬰兒車與幼童；距離太遠也改搭捷運
  if (mode === 'bike' && (members.wheelchair || members.stroller || members.kids)) {
    useMode = 'metro';
    note = '同行者不適合騎車，這段改搭捷運';
  } else if (mode === 'bike' && km > 7) {
    useMode = 'metro';
    note = '距離超過 7 公里，這段改搭捷運';
  }

  const m = MODES[useMode];
  const roadKm = km * m.detour;
  let minutes =
    m.overhead + (Math.min(roadKm, CITY_KM) / m.speed) * 60 + (Math.max(0, roadKm - CITY_KM) / m.far) * 60;
  if (members.wheelchair && (useMode === 'metro' || useMode === 'bus')) minutes += 5; // 找電梯、等低地板公車
  if ((useMode === 'metro' || useMode === 'bus' || useMode === 'bike') && needsTransfer(b)) {
    minutes += 15;
    note = note || `需轉乘：${b.mrt}`;
  }

  let costPerPerson = 0;
  if (useMode === 'metro') costPerPerson = metroFare(roadKm) + (needsTransfer(b) ? 15 : 0);
  if (useMode === 'bus') costPerPerson = 15;
  if (useMode === 'bike') costPerPerson = 10;
  if (useMode === 'taxi' || useMode === 'car') {
    const vehicles = Math.ceil(people / m.seats);
    const perVehicle = useMode === 'taxi' ? taxiFare(roadKm) : Math.round(roadKm * 3 + 40); // 油錢＋停車約略值
    costPerPerson = Math.ceil((perVehicle * vehicles) / people);
    if (useMode === 'taxi' && vehicles > 1) note = note || `${people} 人需分 ${vehicles} 台車`;
    if (useMode === 'taxi' && members.wheelchair) {
      minutes += 10;
      note = note || '輪椅同行建議預約無障礙計程車';
    }
  }

  return {
    mode: useMode,
    label: m.label,
    minutes: Math.round(minutes),
    km: round1(roadKm),
    costPerPerson,
    note,
  };
}

function round1(x) {
  return Math.round(x * 10) / 10;
}
