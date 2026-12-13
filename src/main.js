import './styles/main.css';
import poisData from './data/pois.json';
import eventsData from './data/events.json';
import { planDay, START_POINTS } from './lib/planner.js';
import { MODES } from './lib/transport.js';
import { renderMap } from './lib/map.js';
import { toQuery, fromQuery, todayISO } from './lib/state.js';
import { fmt, WEEKDAY_ZH, weekdayOf } from './lib/util.js';

const DATA = { pois: poisData.pois, events: eventsData.events };
const INTERESTS = ['歷史', '藝文', '自然', '美食', '購物', '夜景', '親子', '信仰'];
const TYPE_LABEL = { sight: '景點', museum: '館舍', nature: '戶外', shop: '街區', event: '當天活動', food: '餐廳', night: '夜市', cafe: '茶館咖啡' };
const PHASE_LABEL = { lunch: '午餐', dinner: '晚餐', tea: '下午茶' };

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
let options = fromQuery(location.search);
let lastPlan = null;

/* ---------- 表單 ---------- */

function buildForm() {
  form.from.innerHTML = Object.entries(START_POINTS)
    .map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`)
    .join('');
  document.getElementById('modes').innerHTML = Object.entries(MODES)
    .map(
      ([k, v]) =>
        `<label class="mode"><input type="radio" name="mode" value="${k}" /><span>${icon(k)}${esc(v.label)}</span></label>`
    )
    .join('');
  document.getElementById('interests').innerHTML = INTERESTS.map(
    (t) => `<label class="chip chip--quiet"><input type="checkbox" name="interest" value="${t}" /><span>${t}</span></label>`
  ).join('');
}

function writeForm(o) {
  form.date.value = o.date;
  form.start.value = o.start;
  form.end.value = o.end;
  form.from.value = o.from;
  form.people.value = o.people;
  form.peopleOut.value = o.people;
  for (const k of ['elder', 'kids', 'stroller', 'wheelchair']) form[k].checked = !!o.members[k];
  form.querySelector(`[name=diet][value=${o.diet}]`).checked = true;
  form.querySelector(`[name=mode][value=${o.mode}]`).checked = true;
  form.querySelector(`[name=pace][value=${o.pace}]`).checked = true;
  form.querySelectorAll('[name=interest]').forEach((el) => (el.checked = o.interests.includes(el.value)));
  form.rain.checked = o.rain;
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
    from: form.from.value,
    people: Number(form.people.value) || 1,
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
  };
}

/* ---------- 排程與畫面 ---------- */

function update(next, { push = true } = {}) {
  options = next;
  lastPlan = planDay(DATA, options);
  renderPlan(lastPlan);
  renderToday(lastPlan);
  const url = `${location.pathname}?${toQuery(options)}`;
  if (push) {
    try { history.replaceState(null, '', url); } catch { /* 部分嵌入環境不允許修改網址，忽略即可 */ }
  }
}

function renderPlan(plan) {
  const { stops, summary, options: o, skipped } = plan;
  const origin = START_POINTS[o.from];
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

  const excluded = o.exclude.length
    ? `<button type="button" class="link" data-action="restore">還原換掉的 ${o.exclude.length} 站</button>`
    : '';

  planEl.innerHTML = `
    <header class="result__head">
      <p class="kicker">${esc(dateZh(o.date))} · ${esc(who.join('、'))} · ${esc(MODES[o.mode].long)}</p>
      <h2 id="plan-title">${fmt(summary.begin)} 從${esc(origin.name)}出發，${fmt(summary.finish)} 結束</h2>
      <dl class="stats">
        <div><dt>停留</dt><dd>${summary.count}<small> 站</small></dd></div>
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
    ${skipped.length ? `<p class="notice">${skipped.map((s) => `「${esc(s.name)}」沒有排入：${esc(s.reason)}`).join('<br/>')}</p>` : ''}
    <figure class="mapbox">${renderMap(origin, stops)}
      <figcaption><span class="key key--leg"></span>交通　<span class="key key--walk"></span>步行　<span class="key key--meal"></span>用餐　示意圖，非實際比例</figcaption>
    </figure>
    <ol class="timeline">
      <li class="origin"><span class="time">${fmt(summary.begin)}</span><span class="origin__name">從 ${esc(origin.name)} 出發</span></li>
      ${stops.map(renderStop).join('')}
    </ol>
    <p class="fine">費用為門票與每人餐費的粗估，不含購物。交通時間為估計值，尖峰時段請多留一些時間。</p>
  `;
}

function renderStop(s, i) {
  const p = s.poi;
  const kind = PHASE_LABEL[s.phase] ? `${PHASE_LABEL[s.phase]} · ${TYPE_LABEL[p.type]}` : TYPE_LABEL[p.type];
  const legCost = s.leg.costPerPerson ? ` · 每人 ${money(s.leg.costPerPerson)}` : '';
  const meal = s.phase !== 'activity' ? ' stop--meal' : '';
  const events = s.events
    .map(
      (ev) => `<p class="callout"><strong>${fmt(ev.at)}　${esc(ev.name)}</strong>${esc(ev.desc)}</p>`
    )
    .join('');
  const notes = [...s.warnings, p.tip].filter(Boolean);
  return `
    <li class="leg leg--${s.leg.mode}">
      ${icon(s.leg.mode)}<span>${esc(s.leg.label)} ${s.leg.minutes} 分${legCost}</span>
      ${s.leg.note ? `<span class="leg__note">${esc(s.leg.note)}</span>` : ''}
    </li>
    <li class="stop${meal}">
      <div class="time"><span class="time__start">${fmt(s.start)}</span><span class="time__end">${fmt(s.end)}</span></div>
      <article class="stop__body">
        <p class="kicker"><span class="stop__num">${i + 1}</span>${esc(kind)} · ${esc(p.area)}${p.cost ? ` · ${p.type === 'food' || p.type === 'night' || p.type === 'cafe' ? '每人約 ' : '門票 '}${money(p.cost)}` : ''}</p>
        <h3>${esc(p.name)}</h3>
        <p class="stop__desc">${esc(p.desc)}</p>
        ${s.reasons.length ? `<ul class="tags">${s.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
        ${events}
        ${notes.length ? `<p class="tip">${notes.map(esc).join('　')}</p>` : ''}
        <div class="stop__foot">
          ${p.mrt ? `<span class="mrt">最近捷運：${esc(p.mrt)}</span>` : ''}
          <button type="button" class="link" data-action="swap" data-id="${esc(p.id)}" aria-label="換掉${esc(p.name)}">換掉這站</button>
        </div>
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
    <ul class="events">
      ${list.map((ev) => renderEvent(ev, o)).join('')}
    </ul>`;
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
  toastTimer = setTimeout(() => el.classList.remove('is-on'), 2200);
}

document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action], [data-step]');
  if (!btn) return;
  if (btn.dataset.step) {
    const n = Math.min(20, Math.max(1, Number(form.people.value) + Number(btn.dataset.step)));
    form.people.value = n;
    form.peopleOut.value = n;
    update(readForm());
    return;
  }
  const id = btn.dataset.id;
  switch (btn.dataset.action) {
    case 'shuffle':
      update({ ...options, seed: options.seed + 1, exclude: [] });
      break;
    case 'swap':
      update({ ...options, exclude: [...options.exclude, id], must: options.must.filter((m) => m !== id) });
      document.getElementById('plan').scrollIntoView({ behavior: 'smooth', block: 'start' });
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
  }
});

form.addEventListener('change', () => update({ ...readForm(), exclude: [], seed: 1 }));
form.addEventListener('submit', (e) => {
  e.preventDefault();
  update({ ...readForm(), exclude: [] });
  planEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

/* ---------- 啟動 ---------- */

const now = new Date();
document.getElementById('dateline').textContent =
  `${now.getFullYear()} 年 ${now.getMonth() + 1} 月 ${now.getDate()} 日 · 星期${WEEKDAY_ZH[now.getDay()]}`;
buildForm();
writeForm(options);
update(options, { push: location.search.length > 0 });
