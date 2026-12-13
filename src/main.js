import './styles/main.css';
import poisData from './data/pois.json';
import eventsData from './data/events.json';
import { planDay, START_POINTS, MEETING_HUBS, PACE } from './lib/planner.js';
import { MODES } from './lib/transport.js';
import { renderMap } from './lib/map.js';
import { toQuery, fromQuery, todayISO } from './lib/state.js';
import { locate, searchAddress, loadSaved, savePlace, removeSaved } from './lib/places.js';
import { fmt, WEEKDAY_ZH, weekdayOf } from './lib/util.js';

const DATA = { pois: poisData.pois, events: eventsData.events };
const INTERESTS = ['歷史', '藝文', '自然', '美食', '購物', '夜景', '親子', '信仰'];
const TYPE_LABEL = { sight: '景點', museum: '館舍', nature: '戶外', shop: '街區', event: '當天活動', food: '餐廳', night: '夜市', cafe: '茶館咖啡', waypoint: '自訂地點' };
const PHASE_LABEL = { lunch: '午餐', dinner: '晚餐', tea: '下午茶', waypoint: '必經' };
const STAY_OPTIONS = [20, 30, 45, 60, 90, 120];
const MAX_ORIGINS = 6;
const MAX_WAYPOINTS = 5;

const ICONS = {
  metro: '<rect x="5" y="3" width="10" height="11" rx="3"/><path d="M5 9h10M7.5 17l-1.5 1.5M12.5 17l1.5 1.5"/><circle cx="8" cy="11.5" r=".6"/><circle cx="12" cy="11.5" r=".6"/>',
  bus: '<rect x="4" y="3" width="12" height="12" rx="2"/><path d="M4 9h12M7 15v2M13 15v2"/>',
  taxi: '<path d="M3 13v-2l2-4h10l2 4v2z"/><path d="M8 7V5h4v2"/><circle cx="6.5" cy="14.5" r="1.5"/><circle cx="13.5" cy="14.5" r="1.5"/>',
  bike: '<circle cx="5" cy="13" r="3"/><circle cx="15" cy="13" r="3"/><path d="M5 13l3-6h5l2 6M8 7l2 6h0"/>',
  car: '<path d="M3 13v-2l2-4h10l2 4v2z"/><circle cx="6.5" cy="14.5" r="1.5"/><circle cx="13.5" cy="14.5" r="1.5"/>',
  walk: '<circle cx="10" cy="3.5" r="1.5"/><path d="M10 6v5l-2 6M10 11l2 6M7 9l3-3 3 3"/>',
};
const icon = (name) =>
  `<svg class="icon" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] ?? ''}</svg>`;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (n) => `NT$${Math.round(n).toLocaleString('en-US')}`;
const duration = (m) => (m >= 60 ? `${Math.floor(m / 60)} 小時${m % 60 ? ` ${m % 60} 分` : ''}` : `${m} 分`);
const dateZh = (iso) => {
  const [, m, d] = iso.split('-').map(Number);
  return `${m} 月 ${d} 日（${WEEKDAY_ZH[weekdayOf(iso)]}）`;
};

const form = document.getElementById('form');
const planEl = document.getElementById('plan');
const todayEl = document.getElementById('today');
const picker = document.getElementById('picker');
let options = fromQuery(location.search);
let lastPlan = null;

/* ---------- 表單 ---------- */

function buildForm() {
  document.getElementById('modes').innerHTML = Object.entries(MODES)
    .map(([k, v]) => `<label class="mode"><input type="radio" name="mode" value="${k}" /><span>${icon(k)}${esc(v.label)}</span></label>`)
    .join('');
  document.getElementById('interests').innerHTML = INTERESTS.map(
    (t) => `<label class="chip chip--quiet"><input type="checkbox" name="interest" value="${t}" /><span>${t}</span></label>`
  ).join('');
}

function writeForm(o) {
  form.date.value = o.date;
  form.start.value = o.start;
  form.end.value = o.end;
  form.people.value = o.people;
  form.peopleOut.value = o.people;
  form.sights.value = o.sights;
  form.sightsOut.value = o.sights;
  for (const k of ['elder', 'kids', 'stroller', 'wheelchair']) form[k].checked = !!o.members[k];
  form.querySelector(`[name=diet][value=${o.diet}]`).checked = true;
  form.querySelector(`[name=mode][value=${o.mode}]`).checked = true;
  form.querySelector(`[name=pace][value=${o.pace}]`).checked = true;
  form.querySelectorAll('[name=interest]').forEach((el) => (el.checked = o.interests.includes(el.value)));
  form.rain.checked = o.rain;
  renderPlaces(o);
}

function readForm() {
  const start = form.start.value || '09:30';
  let end = form.end.value || '21:00';
  if (end <= start) end = '21:00';
  return {
    ...options,
    date: form.date.value || todayISO(),
    start,
    end,
    people: Number(form.people.value) || 1,
    sights: Number(form.sights.value) || 3,
    members: {
      elder: form.elder.checked,
      kids: form.kids.checked,
      stroller: form.stroller.checked,
      wheelchair: form.wheelchair.checked,
    },
    diet: form.diet.value,
    mode: form.mode.value,
    pace: form.pace.value,
    interests: [...form.querySelectorAll('[name=interest]:checked')].map((el) => el.value),
    rain: form.rain.checked,
    waypoints: readWaypointRows(),
  };
}

/* ---------- 地點列表 ---------- */

const coordText = (p) => `${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}`;

function renderPlaces(o) {
  const origins = o.origins.length ? o.origins : [START_POINTS[o.from]];
  const isDefault = !o.origins.length;
  document.getElementById('origins').innerHTML = origins
    .map(
      (p, i) => `<div class="place">
        <span class="place__dot">${origins.length > 1 ? i + 1 : '起'}</span>
        <span class="place__text"><strong>${esc(p.name)}</strong><small>${isDefault ? '預設，可以更換' : coordText(p)}</small></span>
        ${origins.length > 1
          ? `<button type="button" class="place__x" data-action="remove-origin" data-i="${i}" aria-label="移除出發地 ${esc(p.name)}">×</button>`
          : `<button type="button" class="link" data-action="pick" data-target="origin-replace">更換</button>`}
      </div>`
    )
    .join('');
  form.querySelector('[data-target=origin]').hidden = origins.length >= MAX_ORIGINS;

  document.getElementById('waypoints').innerHTML = o.waypoints
    .map(
      (w, i) => `<div class="place place--wp" data-wp="${i}">
        <span class="place__dot place__dot--wp">經</span>
        <span class="place__text"><strong>${esc(w.name)}</strong><small>${coordText(w)}</small></span>
        <button type="button" class="place__x" data-action="remove-wp" data-i="${i}" aria-label="移除 ${esc(w.name)}">×</button>
        <div class="place__opts">
          <label>停留<select data-wp-dur>${STAY_OPTIONS.map((m) => `<option value="${m}"${m === w.dur ? ' selected' : ''}>${m} 分</option>`).join('')}</select></label>
          <label>抵達時間<input type="time" step="900" data-wp-at value="${esc(w.at || '')}" aria-label="${esc(w.name)}的指定抵達時間（可留空）" /></label>
        </div>
      </div>`
    )
    .join('');
  form.querySelector('[data-target=waypoint]').hidden = o.waypoints.length >= MAX_WAYPOINTS;

  document.getElementById('endplace').innerHTML = o.endPlace
    ? `<div class="place">
        <span class="place__dot place__dot--end">終</span>
        <span class="place__text"><strong>${esc(o.endPlace.name)}</strong><small>${coordText(o.endPlace)}</small></span>
        <button type="button" class="place__x" data-action="remove-end" aria-label="移除終點">×</button>
      </div>`
    : '';
  document.getElementById('add-end').hidden = !!o.endPlace;

  const pace = PACE[o.pace] ?? PACE.relaxed;
  document.getElementById('pace-hint').textContent = `每站之間留 ${pace.buffer} 分鐘休息，多的時間會拉長每一站的停留。`;
}

function readWaypointRows() {
  return [...document.querySelectorAll('[data-wp]')].map((row) => {
    const w = options.waypoints[Number(row.dataset.wp)];
    return { ...w, dur: Number(row.querySelector('[data-wp-dur]').value), at: row.querySelector('[data-wp-at]').value || '' };
  });
}

/* ---------- 地點選擇視窗 ---------- */

let pickTarget = 'origin';
let picked = null;
const pickerTitles = { origin: '新增出發地', 'origin-replace': '更換出發地', waypoint: '新增必經地點', end: '設定終點' };

function openPicker(target) {
  pickTarget = target;
  picked = null;
  document.getElementById('picker-title').textContent = pickerTitles[target];
  document.getElementById('results').innerHTML = '';
  setStatus('');
  document.getElementById('confirm').hidden = true;
  document.querySelector('.picker__body').hidden = false;
  renderSaved();
  document.getElementById('stations').innerHTML = MEETING_HUBS.map(
    (h, i) => `<button type="button" class="chip-btn" data-action="choose-hub" data-i="${i}">${esc(h.name)}</button>`
  ).join('');
  if (typeof picker.showModal === 'function') picker.showModal();
  else picker.setAttribute('open', '');
  document.getElementById('search-q').focus();
}

function closePicker() {
  if (typeof picker.close === 'function') picker.close();
  else picker.removeAttribute('open');
}

function setStatus(msg, isError = false) {
  const el = document.getElementById('picker-status');
  el.textContent = msg;
  el.classList.toggle('is-error', isError);
}

function renderSaved() {
  const saved = loadSaved();
  document.getElementById('saved-wrap').innerHTML = saved.length
    ? `<p class="sub__title">常用地點</p><div class="chips chips--tight">${saved
        .map(
          (p, i) => `<span class="saved"><button type="button" class="chip-btn" data-action="choose-saved" data-i="${i}">${esc(p.name)}</button><button type="button" class="saved__x" data-action="delete-saved" data-i="${i}" aria-label="刪除常用地點 ${esc(p.name)}">×</button></span>`
        )
        .join('')}</div>`
    : '';
}

function choose(place, { fromSaved = false } = {}) {
  picked = { name: place.name, lat: place.lat, lng: place.lng };
  document.querySelector('.picker__body').hidden = true;
  document.getElementById('confirm').hidden = false;
  const name = document.getElementById('confirm-name');
  name.value = place.name;
  document.getElementById('confirm-coord').textContent = `座標 ${coordText(place)}${place.detail ? `｜${place.detail}` : ''}`;
  const save = document.getElementById('confirm-save');
  save.checked = false;
  save.parentElement.hidden = fromSaved;
  name.focus();
  name.select();
}

function applyPicked() {
  const name = document.getElementById('confirm-name').value.trim() || picked.name;
  const place = { ...picked, name: name.slice(0, 40) };
  if (document.getElementById('confirm-save').checked) {
    if (savePlace(place)) toast(`已存成常用地點：${place.name}`);
    else toast('這個瀏覽器無法儲存常用地點');
  }
  const base = readForm();
  const next = { ...base, exclude: [], seed: 1 };
  // 還在用預設出發地時，第一個自訂出發地直接取代它
  if (pickTarget === 'origin') next.origins = base.origins.length ? [...base.origins, place] : [place];
  if (pickTarget === 'origin-replace') next.origins = [place];
  if (pickTarget === 'waypoint') next.waypoints = [...base.waypoints, { ...place, dur: 30, at: '' }];
  if (pickTarget === 'end') next.endPlace = place;
  closePicker();
  renderPlaces(next);
  update(next);
}

document.getElementById('search-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = document.getElementById('search-q').value;
  const list = document.getElementById('results');
  list.innerHTML = '';
  setStatus('搜尋中…');
  try {
    const results = await searchAddress(q);
    if (!results.length) {
      setStatus('找不到這個地點。試試加上區名或路名，例如「大安區 復興南路一段」。', true);
      return;
    }
    setStatus(`找到 ${results.length} 個結果`);
    list.innerHTML = results
      .map((r, i) => `<li><button type="button" data-action="choose-result" data-i="${i}"><strong>${esc(r.name)}</strong><small>${esc(r.detail)}</small></button></li>`)
      .join('');
    list._results = results;
  } catch (err) {
    setStatus(err.message, true);
  }
});

picker.addEventListener('click', (e) => {
  if (e.target === picker) closePicker(); // 點背景關閉
});

/* ---------- 排程與畫面 ---------- */

function update(next, { push = true } = {}) {
  options = next;
  lastPlan = planDay(DATA, options);
  renderPlan(lastPlan);
  renderToday(lastPlan);
  if (push) {
    try { history.replaceState(null, '', `${location.pathname}?${toQuery(options)}`); } catch { /* 部分嵌入環境不允許修改網址 */ }
  }
}

function renderPlan(plan) {
  const { stops, summary, options: o, skipped, start, meetup, finale } = plan;
  const who = [`${o.people} 人`];
  if (o.members.elder) who.push('長輩');
  if (o.members.kids) who.push('孩童');
  if (o.members.stroller) who.push('嬰兒車');
  if (o.members.wheelchair) who.push('輪椅');
  if (o.diet !== 'none') who.push(o.diet === 'vegan' ? '全素' : '蛋奶素');

  if (!stops.length) {
    planEl.innerHTML = `<div class="empty">
      <h2 id="plan-title">這個時段排不出行程</h2>
      <p>可能是時間太短，或是條件把當天營業的地點都篩掉了。試著把結束時間往後調，或減少一些條件。</p>
    </div>`;
    return;
  }

  const excluded = o.exclude.length ? `<button type="button" class="link" data-action="restore">還原換掉的 ${o.exclude.length} 站</button>` : '';
  const verb = meetup ? `在${esc(start.name)}會合` : `從${esc(start.name)}出發`;
  const ending = finale ? `${fmt(summary.finish)} 抵達${esc(finale.place.name)}` : `${fmt(summary.finish)} 結束`;

  planEl.innerHTML = `
    <header class="result__head">
      <p class="kicker">${esc(dateZh(o.date))} · ${esc(who.join('、'))} · ${esc(MODES[o.mode].long)} · ${esc((PACE[o.pace] ?? PACE.relaxed).label)}</p>
      <h2 id="plan-title">${fmt(summary.begin)} ${verb}，${ending}</h2>
      <dl class="stats">
        <div><dt>景點</dt><dd>${summary.sights}<small> 個 + ${summary.count - summary.sights} 站</small></dd></div>
        <div><dt>移動</dt><dd>${esc(duration(summary.travelMinutes))}</dd></div>
        <div><dt>每人約</dt><dd>${money(summary.totalPerPerson)}</dd></div>
        <div><dt>交通費</dt><dd>${money(summary.transportPerPerson)}</dd></div>
      </dl>
      <div class="actions">
        <button type="button" class="btn" data-action="shuffle">換一組</button>
        <button type="button" class="btn" data-action="share">複製分享連結</button>
        <button type="button" class="btn" data-action="print">列印</button>
        ${excluded}
      </div>
    </header>
    ${summary.sights < o.sights ? `<p class="notice">只排得進 ${summary.sights} 個景點（你設定 ${o.sights} 個）。可以把結束時間往後調，或改成「標準」節奏。</p>` : ''}
    ${skipped.length ? `<p class="notice">${skipped.map((s) => `「${esc(s.name)}」沒有排入：${esc(s.reason)}`).join('<br/>')}</p>` : ''}
    ${meetup ? renderMeetup(meetup, o) : ''}
    <figure class="mapbox">${renderMap(plan)}
      <figcaption><span class="key key--leg"></span>交通　<span class="key key--walk"></span>步行　<span class="key key--meal"></span>用餐　示意圖，非實際比例</figcaption>
    </figure>
    <ol class="timeline">
      <li class="origin"><span class="time">${fmt(summary.begin)}</span><span class="origin__name">${meetup ? `在 ${esc(start.name)} 會合` : `從 ${esc(start.name)} 出發`}</span></li>
      ${stops.map((s, i) => renderGap(s, i === 0 ? summary.begin : stops[i - 1].end) + renderStop(s, i)).join('')}
      ${finale ? renderFinale(finale, stops.at(-1)?.end ?? summary.begin) : ''}
    </ol>
    <p class="fine">費用為門票與每人餐費的粗估，不含購物。交通時間為估計值，尖峰時段請多留一些時間。</p>
  `;
}

function renderMeetup(meetup, o) {
  return `<section class="meet" aria-label="會合安排">
    <p class="meet__title">先在 <strong>${esc(meetup.hub.name)}</strong> 會合，${esc(o.start)} 到</p>
    <ul>${meetup.legs
      .map(
        (l) => `<li><span>${esc(l.origin.name)}</span><span>${icon(l.leg.mode)}${esc(l.leg.label)} ${l.leg.minutes} 分</span><span>建議 <strong>${fmt(l.departAt)}</strong> 出發</span></li>`
      )
      .join('')}</ul>
  </section>`;
}

/** 前一站結束到這一站出發之間超過 45 分鐘，就明確標出空檔，而不是讓人以為算錯 */
function renderGap(s, prevEnd) {
  const free = s.depart - prevEnd;
  if (free < 45) return '';
  return `<li class="free"><span class="time">${fmt(prevEnd)}</span><span>空檔 ${esc(duration(free))}：可以在附近散步、找間咖啡店坐坐，或回住處休息。</span></li>`;
}

function renderLeg(leg) {
  const legCost = leg.costPerPerson ? ` · 每人 ${money(leg.costPerPerson)}` : '';
  return `<li class="leg leg--${leg.mode}">
      ${icon(leg.mode)}<span>${esc(leg.label)} ${leg.minutes} 分${legCost}</span>
      ${leg.note ? `<span class="leg__note">${esc(leg.note)}</span>` : ''}
    </li>`;
}

function renderStop(s, i) {
  const p = s.poi;
  const isWp = s.phase === 'waypoint';
  const kind = PHASE_LABEL[s.phase] && s.phase !== 'activity' ? `${PHASE_LABEL[s.phase]} · ${TYPE_LABEL[p.type]}` : TYPE_LABEL[p.type];
  const meal = isWp ? ' stop--wp' : s.phase !== 'activity' ? ' stop--meal' : '';
  const isFood = ['food', 'night', 'cafe'].includes(p.type);
  const cost = p.cost ? ` · ${isFood ? '每人約 ' : '門票 '}${money(p.cost)}` : '';
  const events = s.events.map((ev) => `<p class="callout"><strong>${fmt(ev.at)}　${esc(ev.name)}</strong>${esc(ev.desc)}</p>`).join('');
  const notes = [...s.warnings, p.tip].filter(Boolean);
  return `
    ${renderLeg(s.leg)}
    <li class="stop${meal}">
      <div class="time"><span class="time__start">${fmt(s.start)}</span><span class="time__end">${fmt(s.end)}</span></div>
      <article class="stop__body">
        <p class="kicker"><span class="stop__num">${i + 1}</span>${esc(kind)}${p.area ? ` · ${esc(p.area)}` : ''}${cost}</p>
        <h3>${esc(p.name)}</h3>
        <p class="stop__desc">${esc(p.desc)}</p>
        ${s.reasons.length ? `<ul class="tags">${s.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
        ${events}
        ${notes.length ? `<p class="tip">${notes.map(esc).join('　')}</p>` : ''}
        ${isWp ? '' : `<div class="stop__foot">
          ${p.mrt ? `<span class="mrt">最近捷運：${esc(p.mrt)}</span>` : '<span></span>'}
          <button type="button" class="link" data-action="swap" data-id="${esc(p.id)}" aria-label="換掉${esc(p.name)}">換掉這站</button>
        </div>`}
      </article>
    </li>`;
}

function renderFinale(f, prevEnd) {
  return `${renderGap({ depart: f.depart }, prevEnd)}${renderLeg(f.leg)}
    <li class="stop stop--end">
      <div class="time"><span class="time__start">${fmt(f.arrive)}</span></div>
      <article class="stop__body">
        <p class="kicker"><span class="stop__num stop__num--end">終</span>終點</p>
        <h3>抵達 ${esc(f.place.name)}</h3>
      </article>
    </li>`;
}

function renderToday(plan) {
  const list = [...plan.dayEvents].sort((a, b) => a.start - b.start);
  const o = plan.options;
  if (!list.length) {
    todayEl.innerHTML = `<h2 id="today-title">${esc(dateZh(o.date))}的台北</h2><p class="fine">這一天沒有整理到特別的活動。</p>`;
    return;
  }
  todayEl.innerHTML = `
    <div class="today__head">
      <h2 id="today-title">${esc(dateZh(o.date))}的台北</h2>
      <p>這一天在各地有這些活動。按「加入行程」，會優先把它排進去。</p>
    </div>
    <ul class="events">${list.map((ev) => renderEvent(ev, o)).join('')}</ul>`;
}

function renderEvent(ev, o) {
  const when = ev.slots ? `${ev.slots[0]}–${ev.slots.at(-1)} 整點` : `${fmt(ev.start)}–${fmt(ev.end)}`;
  const chosen = o.must.includes(ev.id);
  let action;
  if (ev.included) action = `<span class="badge">已在行程中</span>`;
  else if (chosen) action = `<button type="button" class="btn btn--small" data-action="unmust" data-id="${esc(ev.id)}">取消加入</button>`;
  else action = `<button type="button" class="btn btn--small" data-action="must" data-id="${esc(ev.id)}">加入行程</button>`;
  return `<li class="event">
      <p class="event__kind">${esc(ev.kind)}</p>
      <h3>${esc(ev.name)}</h3>
      <p class="event__meta">${esc(when)} · ${esc(ev.hostName ?? ev.area)}</p>
      <p>${esc(ev.desc)}</p>
      ${ev.approx ? '<p class="fine">日期每年不同，請以主辦單位公告為準。</p>' : ''}
      ${action}
    </li>`;
}

/* ---------- 互動 ---------- */

let toastTimer;
function toast(msg) {
  let el = document.querySelector('.toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    document.body.append(el);
  }
  el.textContent = msg;
  el.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-on'), 2400);
}

function stepField(name, delta, min, max) {
  const n = Math.min(max, Math.max(min, Number(form[name].value) + delta));
  form[name].value = n;
  form[`${name}Out`].value = n;
}

document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action], [data-step], [data-sights]');
  if (!btn) return;
  if (btn.dataset.step) {
    stepField('people', Number(btn.dataset.step), 1, 20);
    update(readForm());
    return;
  }
  if (btn.dataset.sights) {
    stepField('sights', Number(btn.dataset.sights), 1, 8);
    update({ ...readForm(), exclude: [], seed: 1 });
    return;
  }
  const id = btn.dataset.id;
  const i = Number(btn.dataset.i);
  switch (btn.dataset.action) {
    case 'shuffle':
      update({ ...options, seed: options.seed + 1, exclude: [] });
      break;
    case 'swap':
      update({ ...options, exclude: [...options.exclude, id], must: options.must.filter((m) => m !== id) });
      planEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      toast('已換掉一站，後面的行程重新排過');
      break;
    case 'restore':
      update({ ...options, exclude: [] });
      break;
    case 'must':
      update({ ...options, must: [...options.must, id] });
      toast('已加入，行程重新排過');
      break;
    case 'unmust':
      update({ ...options, must: options.must.filter((m) => m !== id) });
      break;
    case 'share':
      try {
        await navigator.clipboard.writeText(`${location.origin}${location.pathname}?${toQuery(options)}`);
        toast('連結已複製');
      } catch {
        toast('無法自動複製，請直接複製網址列');
      }
      break;
    case 'print':
      try { window.print(); } catch { toast('此環境無法列印，請在瀏覽器直接開啟網站'); }
      break;

    // 地點
    case 'pick':
      openPicker(btn.dataset.target);
      break;
    case 'close-picker':
      closePicker();
      break;
    case 'back-picker':
      document.getElementById('confirm').hidden = true;
      document.querySelector('.picker__body').hidden = false;
      break;
    case 'locate':
      setStatus('定位中…');
      try {
        choose(await locate());
      } catch (err) {
        setStatus(err.message, true);
      }
      break;
    case 'choose-result':
      choose(document.getElementById('results')._results[i]);
      break;
    case 'choose-hub':
      choose(MEETING_HUBS[i]);
      break;
    case 'choose-saved':
      choose(loadSaved()[i], { fromSaved: true });
      break;
    case 'delete-saved':
      removeSaved(loadSaved()[i]?.name);
      renderSaved();
      break;
    case 'confirm-place':
      if (picked) applyPicked();
      break;
    case 'remove-origin': {
      const next = { ...readForm(), origins: options.origins.filter((_, k) => k !== i), exclude: [] };
      renderPlaces(next);
      update(next);
      break;
    }
    case 'remove-wp': {
      const next = { ...readForm(), exclude: [] };
      next.waypoints = next.waypoints.filter((_, k) => k !== i);
      renderPlaces(next);
      update(next);
      break;
    }
    case 'remove-end': {
      const next = { ...readForm(), endPlace: null, exclude: [] };
      renderPlaces(next);
      update(next);
      break;
    }
  }
});

document.getElementById('confirm-name').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && picked) {
    e.preventDefault();
    applyPicked();
  }
});

form.addEventListener('change', () => {
  const next = { ...readForm(), exclude: [], seed: 1 };
  renderPlaces(next);
  update(next);
});
form.addEventListener('submit', (e) => {
  e.preventDefault();
  update({ ...readForm(), exclude: [] });
  planEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

/* ---------- 啟動 ---------- */

const now = new Date();
document.getElementById('dateline').textContent = `${now.getFullYear()} 年 ${now.getMonth() + 1} 月 ${now.getDate()} 日 · 星期${WEEKDAY_ZH[now.getDay()]}`;
buildForm();
writeForm(options);
update(options, { push: location.search.length > 0 });
