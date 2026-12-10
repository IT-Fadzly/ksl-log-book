/* ══════════════════════════════════════════════════════════════════════
   KSL IT Service Request Form — IT Desk
   The work queue. Only signed-in IT staff get past the gate, and the
   database itself refuses everyone else, so this page holds no secret.
   Changes arrive live: a job filed on any phone appears here at once.
   ════════════════════════════════════════════════════════════════════ */
(() => {
'use strict';

const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* Drawn marks rather than emoji: they take the surrounding colour and stay
   crisp at any size, and every platform renders them identically. */
const TICK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" class="inline-block h-[14px] w-[14px] align-[-2px]"><path d="M4 13.5 9.8 19.5 20 5"/></svg>';
const CLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" class="inline-block h-[13px] w-[13px] align-[-2px]"><circle cx="12" cy="12" r="9"/><path d="M12 7v5.4l3.3 2"/></svg>';
const PLAY = '<svg viewBox="0 0 24 24" fill="currentColor" class="inline-block h-[12px] w-[12px] align-[-1px]"><path d="M8 5.2v13.6L19 12z"/></svg>';
const PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor" class="inline-block h-[12px] w-[12px] align-[-1px]"><path d="M7 5h3.4v14H7zM13.6 5H17v14h-3.4z"/></svg>';
const PRI_COLOR = { Low: 'var(--c-aqua)', Medium: 'var(--c-blue)', High: 'var(--c-orange)', Critical: 'var(--c-red)' };
const PRI_RANK  = { Critical: 0, High: 1, Medium: 2, Low: 3 };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-12-09" → "09 Dec" */
const shortDate = d => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? `${m[3]} ${MON[+m[2] - 1]}` : (d || ''); };

let rows = [], tab = 'wait';
const DAYS = 30;                         // finished jobs shown: the last month

const pad = n => String(n).padStart(2, '0');
const isoOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function humanDur(ms) {
  const mins = Math.max(0, Math.round(ms / 60000));
  if (mins < 1) return 'under a minute';
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}
const isDone    = r => !!(r.finishedAt || r.duration || r.status === 'Resolved');
const isPaused  = r => !isDone(r) && !!r.pausedAt;
const isRunning = r => !isDone(r) && !!r.startedAt && !r.pausedAt;
const isWaiting = r => !isDone(r) && !r.startedAt;

/* ── two different clocks ──────────────────────────────────────────────
   A job left overnight for a part was not being worked on all night, so the
   time on hold is taken out of the worked total. How long the job stayed
   open is a separate question — a part that takes three days to arrive is
   worth seeing — so the calendar days are counted on their own. */
function workedMs(r) {
  if (!r.startedAt) return 0;
  const start = Date.parse(r.startedAt);
  const end = r.finishedAt ? Date.parse(r.finishedAt) : Date.now();
  const hold = r.pausedAt ? (end - Date.parse(r.pausedAt)) : 0;
  return Math.max(0, end - start - Number(r.heldMs || 0) - hold);
}

/** Calendar days spanned, counting both ends: finished the same day is 1. */
function daysSpan(r) {
  if (!r.startedAt) return 1;
  const a = new Date(r.startedAt), b = r.finishedAt ? new Date(r.finishedAt) : new Date();
  const d0 = new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime();
  const d1 = new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime();
  return Math.max(1, Math.round((d1 - d0) / 86400000) + 1);
}

/** "· 3 days" — said only when it is more than the one day it usually is. */
const daysLabel = r => { const d = daysSpan(r); return d > 1 ? ` · ${d} days` : ''; };

/* ── when, not how long ────────────────────────────────────────────────
   The date and time of every start, hold, resume and finish, so the record
   says when the job stopped and started again. */
const stamp = iso => {
  const d = new Date(iso);
  return isNaN(d) ? '—' : d.toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
  });
};
function events(r) {
  const ev = [];
  if (r.startedAt) ev.push(['Started', r.startedAt, 'var(--c-orange)']);
  const log = Array.isArray(r.holds) ? r.holds : [];
  log.forEach(h => {
    if (h[0]) ev.push(['Paused', h[0], 'var(--c-yellow)']);
    if (h[1] && !h[2]) ev.push(['Resumed', h[1], 'var(--c-orange)']);
  });
  // a hold made before the log existed is known only by 'Paused At'
  if (r.pausedAt && !log.some(h => !h[1])) ev.push(['Paused', r.pausedAt, 'var(--c-yellow)']);
  if (r.finishedAt) ev.push(['Finished', r.finishedAt, 'var(--c-aqua)']);
  return ev;
}
function timeline(r) {
  return events(r).map(([k, t, c]) =>
    `<span class="whitespace-nowrap"><span style="color:${c}">${k}</span> <b class="font-mono">${esc(stamp(t))}</b></span>`
  ).join(' <span class="text-muted">→</span> ');
}
const timelineRow = r => r.startedAt
  ? `<div class="mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-[11px]">${timeline(r)}</div>` : '';

/* ── chrome ────────────────────────────────────────────────────────── */
function toast(msg, kind = 'ok', ms = 3400) {
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.innerHTML = `<span>${kind === 'ok' ? '✅' : '⚠️'}</span><span>${esc(msg)}</span>`;
  $('#toast-wrap').append(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 240); }, ms);
}
const buzz = p => navigator.vibrate && navigator.vibrate(p || 12);

function celebrate() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cv = $('#confetti'), ctx = cv.getContext('2d'), dpr = devicePixelRatio || 1;
  cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const colors = ['#16b98a', '#5b53e8', '#ff7a59', '#eda100'];
  const bits = [...Array(50)].map(() => ({
    x: innerWidth / 2 + (Math.random() - .5) * 140, y: innerHeight * .6,
    vx: (Math.random() - .5) * 10, vy: -Math.random() * 14 - 5,
    r: Math.random() * 5 + 3, spin: (Math.random() - .5) * .3,
    a: Math.random() * Math.PI, c: colors[(Math.random() * colors.length) | 0]
  }));
  let n = 0;
  (function tick() {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    bits.forEach(b => {
      b.vy += .42; b.x += b.vx; b.y += b.vy; b.a += b.spin;
      ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.a);
      ctx.fillStyle = b.c; ctx.globalAlpha = Math.max(0, 1 - n / 80);
      ctx.fillRect(-b.r, -b.r * .6, b.r * 2, b.r * 1.2);
      ctx.restore();
    });
    if (++n < 80) requestAnimationFrame(tick); else ctx.clearRect(0, 0, innerWidth, innerHeight);
  })();
}

/* ── live queue ────────────────────────────────────────────────────── */
let stopWatch = null, firstLoad = true;
function load(loud) {
  if (stopWatch) stopWatch();
  $('#state').textContent = 'Loading…';
  $('#btn-reload svg').classList.add('spin');
  stopWatch = KSL.watchJobs(DAYS, list => {
    rows = list;
    const keep = $('#f-dept').value;
    const depts = [...new Set(rows.map(r => KSL.deptGroup(r.department)).filter(Boolean))].sort();
    $('#f-dept').innerHTML = '<option value="">All departments</option>' +
      depts.map(d => `<option${d === keep ? ' selected' : ''}>${esc(d)}</option>`).join('');
    $('#state').textContent = `Open jobs + last ${DAYS} days · ${rows.length}`;
    $('#btn-reload svg').classList.remove('spin');
    render(); renderStats();
    if (loud && firstLoad) toast(`Loaded ${rows.length} jobs.`);
    firstLoad = false;
  }, err => {
    $('#state').textContent = '';
    $('#btn-reload svg').classList.remove('spin');
    toast('Cannot load the queue: ' + KSL.why(err), 'err', 6000);
  });
}
$('#btn-reload').addEventListener('click', () => { firstLoad = true; load(true); });

/* ── stats ─────────────────────────────────────────────────────────── */
function renderStats() {
  const waiting = rows.filter(isWaiting), running = rows.filter(isRunning), held = rows.filter(isPaused);
  const today = isoOf(new Date());
  const doneToday = rows.filter(r => isDone(r) && r.finishedAt && r.finishedAt.slice(0, 10) === today);

  $('#s-wait').textContent = waiting.length;
  $('#s-open').textContent = running.length;
  $('#s-open-foot').textContent = held.length ? `clock running · ${held.length} on hold` : 'clock running';
  $('#open-count').textContent = waiting.length + running.length + held.length;
  $('#s-done').textContent = doneToday.length;
  $('#s-wait').style.color = 'var(--c-yellow)';
  $('#s-open').style.color = 'var(--c-orange)';
  $('#s-done').style.color = 'var(--c-aqua)';

  const spans = doneToday
    .filter(r => r.startedAt && r.finishedAt)
    .map(r => Date.parse(r.finishedAt) - Date.parse(r.startedAt))
    .filter(n => n >= 0);
  $('#s-avg').textContent = spans.length ? humanDur(spans.reduce((a, b) => a + b, 0) / spans.length) : '—';
  $('#s-avg').style.fontSize = spans.length ? '1.5rem' : '2.35rem';
}


/* ── images on demand ──────────────────────────────────────────────────
   The listing arrives without pictures so a refresh stays small, and the
   pictures are fetched separately. They are kept in a cache keyed by entry id
   rather than written onto the row objects: every refresh replaces those
   objects, so anything held on them alone would disappear on the next poll. */
const mediaCache = new Map();
const inFlight = new Set();

/* Keyed by id, plus a mark once IT adds a picture at Finish, so a job seen
   before it was finished is fetched again afterwards. */
const mkey = r => r.id + (r.hasFixPhoto ? '|f' : '');

/** Put any pictures we already hold back onto the freshly loaded rows. */
function applyMedia(list) {
  let any = false;
  list.forEach(r => {
    const m = mediaCache.get(mkey(r));
    if (m && KSL.needsMedia(r) && (m.signature || m.photo || m.fixPhoto)) { Object.assign(r, m); any = true; }
  });
  return any;
}

async function fetchMedia(ids) {
  const want = ids.map(id => rows.find(r => r.id === id))
    .filter(r => r && !mediaCache.has(mkey(r)) && !inFlight.has(mkey(r))).slice(0, 20);
  if (!want.length) return false;
  const keys = want.map(mkey);
  keys.forEach(k => inFlight.add(k));
  try {
    const got = await Promise.all(want.map(r => KSL.getMedia(r.id, r).catch(() => ({ signature: '', photo: '', fixPhoto: '' }))));
    // Cache the misses too, so a row without pictures is never asked for twice.
    keys.forEach((k, i) => mediaCache.set(k, got[i]));
    return applyMedia(rows);
  } catch {
    return false;
  } finally {
    keys.forEach(k => inFlight.delete(k));
  }
}

/** Fill in the pictures for the rows on screen, then repaint once. */
function hydrateVisible(list) {
  applyMedia(list);
  const ids = list.filter(KSL.needsMedia).map(r => r.id);
  if (ids.length) fetchMedia(ids).then(got => { if (got) render(); });
}

/* ── pages ─────────────────────────────────────────────────────────────
   The queue only grows, so it is drawn one page at a time — a phone is
   never asked to lay out hundreds of cards, and only the cards on screen
   ask for their pictures. The page is a slice of whatever the
   filters already narrowed down, so changing a filter returns to page one:
   page seven of the old result means nothing against the new one. */
let perPage = 10, page = 1;

/** Cut the filtered list down to the page on screen, and redraw the bar. */
function paginate(list) {
  const total = list.length;
  const size = perPage || total || 1;          // "All" puts everything on one page
  const pages = Math.max(1, Math.ceil(total / size));
  page = Math.min(Math.max(1, page), pages);   // a refresh can shrink the list under us
  const start = (page - 1) * size, end = Math.min(start + size, total);

  $('#pager').hidden = total === 0;
  $('#pager-range').textContent = total ? `${start + 1}–${end} of ${total}` : '';
  $$('#pager [data-pg]').forEach(b => {
    b.disabled = /first|prev/.test(b.dataset.pg) ? page === 1 : page === pages;
  });
  return list.slice(start, end);
}

$('#per-page').addEventListener('change', e => { perPage = +e.target.value; page = 1; render(); });
$('#pager').addEventListener('click', e => {
  const b = e.target.closest('[data-pg]'); if (!b) return;
  const to = b.dataset.pg;
  page = to === 'first' ? 1 : to === 'prev' ? page - 1 : to === 'next' ? page + 1 : 1e9;
  render();                                    // paginate() clamps it back into range
  buzz();
  scrollTo({ top: Math.max(0, $('#list').offsetTop - 80), behavior: 'smooth' });
});

/* ── list ──────────────────────────────────────────────────────────── */
$('#tab-group').addEventListener('click', e => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  $$('#tab-group button').forEach(x => x.classList.toggle('is-on', x === b));
  tab = b.dataset.tab; page = 1; render(); buzz();
});
/* Sort: by priority (the default), or by the date and time it was filed.
   Remembered on this phone. */
const SORT_KEY = 'ksl-it-sort';
try { const v = localStorage.getItem(SORT_KEY); if (v && $(`#f-sort option[value="${v}"]`)) $('#f-sort').value = v; } catch {}
$('#f-sort').addEventListener('change', () => {
  try { localStorage.setItem(SORT_KEY, $('#f-sort').value); } catch {}
});
const filed = r => r.createdMs || Date.parse(`${r.date}T${r.time || '00:00'}`) || 0;
const SORTS = {
  pri: (a, b) => ((PRI_RANK[a.priority] ?? 9) - (PRI_RANK[b.priority] ?? 9)) || (filed(b) - filed(a)),
  new: (a, b) => filed(b) - filed(a),
  old: (a, b) => filed(a) - filed(b)
};

[$('#search'), $('#f-dept'), $('#f-sort')].forEach(el => el.addEventListener('input', () => { page = 1; render(); }));

function visible() {
  const q = $('#search').value.trim().toLowerCase();
  const dp = $('#f-dept').value;
  return rows
    .filter(r => tab === 'all' || (tab === 'wait' ? isWaiting(r)
      : tab === 'run' ? isRunning(r)
      : tab === 'hold' ? isPaused(r) : isDone(r)))
    .filter(r => !dp || KSL.deptGroup(r.department) === dp)
    .filter(r => !q || [r.ticket, r.name, r.department, r.request, r.category].join(' ').toLowerCase().includes(q))
    .sort(SORTS[$('#f-sort').value] || SORTS.pri);
}

function render() {
  const list = visible();
  const shown = paginate(list);
  hydrateVisible(shown);
  $('#empty').classList.toggle('hidden', list.length > 0);
  $('#list').innerHTML = shown.map((r, i) => {
    const done = isDone(r);
    return `
    <article class="entry compact" data-id="${esc(r.id)}" title="Tap for all details" style="--pri-c:${PRI_COLOR[r.priority] || 'var(--accent)'};animation-delay:${Math.min(i * 14, 160)}ms">
      <div class="ent-top">
        <span class="font-mono text-[11px] font-semibold text-neon">${esc(r.ticket)}</span>
        <span class="text-[11px] font-semibold" style="color:${PRI_COLOR[r.priority]}">${esc(r.priority)}</span>
        <span class="truncate font-display text-[13.5px] font-semibold">${esc(r.name)}</span>
        <span class="truncate text-[12px] text-muted">· ${esc(r.department)}</span>
        <span class="ml-auto shrink-0 font-mono text-[11px] text-muted">${esc(shortDate(r.date))} ${esc(r.time)}</span>
      </div>
      <div class="ent-sub">
        <span class="ent-req">${esc(r.request)}${r.resolution ? ` <span style="color:var(--c-aqua)">· ${esc(r.resolution)}</span>` : ''}</span>
        ${done
          ? `<span class="pill st-resolved shrink-0">${TICK} Done</span>`
          : isPaused(r)
          ? `<span class="shrink-0 inline-flex items-center gap-1 font-mono text-[12px] font-semibold" style="color:var(--c-yellow)">${PAUSE} On hold</span>
             <button class="chip chip-ghost shrink-0 !py-0.5 !px-2 !text-[11px]" data-act="resume" data-id="${esc(r.id)}">Resume ${PLAY}</button>
             <button class="btn-primary shrink-0 !py-1 !px-3 !text-[12px]" data-act="finish" data-id="${esc(r.id)}">Finish ${TICK}</button>`
          : isRunning(r)
          ? `<span class="shrink-0 inline-flex items-center gap-1 font-mono text-[12px] font-semibold" style="color:var(--c-orange)">${CLOCK} Running</span>
             <button class="chip chip-ghost shrink-0 !py-0.5 !px-2 !text-[11px]" data-act="pause" data-id="${esc(r.id)}">Hold ${PAUSE}</button>
             <button class="btn-primary shrink-0 !py-1 !px-3 !text-[12px]" data-act="finish" data-id="${esc(r.id)}">Finish ${TICK}</button>`
          : `<button class="btn-primary shrink-0 !py-1 !px-3 !text-[12px]" data-act="start" data-id="${esc(r.id)}">Start ${PLAY}</button>`}
      </div>
      ${timelineRow(r)}
      ${r.fixPhoto ? `<img src="${r.fixPhoto}" alt="picture of the fix" class="fix-thumb mt-2 max-h-28 cursor-zoom-in rounded-lg border border-line" data-act="zoom" data-id="${esc(r.id)}" />` : ''}
    </article>`;
  }).join('');
}

/* ── the closing note ──────────────────────────────────────────────────
   A job is worth more in the book than the minutes it took, so finishing
   asks what the trouble turned out to be or how it was put right. It stays
   optional: a job that is done should never be held open for want of
   something to write about it. */
let askResolve = null;

function closeNote(value) {
  if (!askResolve) return;
  const done = askResolve; askResolve = null;
  $('#modal').classList.remove('is-open');
  done(value);
}

/* Bound once, to the dialog rather than to its contents: the card is rewritten
   for every job, and a listener added each time would be a listener leaked. */
$('#modal').addEventListener('click', e => {
  if (e.target === $('#modal') || e.target.closest('[data-act="cancel"]')) closeNote(null);
});
$('#modal').addEventListener('submit', e => {
  e.preventDefault();
  closeNote({ note: $('#fin-note').value.trim(), photo: finPhoto });
});

/* The picture of the fix: optional, made small before it is kept. */
let finPhoto = '';
$('#modal').addEventListener('change', async e => {
  if (e.target.id !== 'fin-photo') return;
  const file = e.target.files[0]; if (!file) return;
  try {
    finPhoto = await KSL.shrinkPhoto(file);
    $('#fin-preview').src = finPhoto;
    $('#fin-photo-wrap').classList.replace('hidden', 'flex');
    $('#fin-photo-btn').classList.add('hidden');
  } catch (err) { toast(KSL.why(err), 'err'); }
});
$('#modal').addEventListener('click', e => {
  if (!e.target.closest('#fin-photo-clear')) return;
  finPhoto = ''; $('#fin-photo').value = '';
  $('#fin-photo-wrap').classList.replace('flex', 'hidden');
  $('#fin-photo-btn').classList.remove('hidden');
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeNote(null); });

/** Ask for the note and picture. Resolves to { note, photo }, or to null if
    the job was left open. */
function askNote(r) {
  finPhoto = '';
  $('#modal-card').innerHTML = `
    <div class="mb-4">
      <p class="font-mono text-[11px] font-semibold text-neon">${esc(r.ticket)}</p>
      <h3 class="mt-1 font-display text-xl font-bold">Finish this job</h3>
      <p class="mt-1 text-[13px] text-subink">${esc(r.name)} · ${esc(r.department)}</p>
    </div>
    <form id="fin-form" class="space-y-3">
      <label class="fl block">
        <textarea id="fin-note" rows="4" maxlength="2000" placeholder=" " class="input peer"></textarea>
        <span class="fl-label">What was it, and how was it fixed?</span>
      </label>
      <div>
        <label id="fin-photo-btn" class="chip chip-ghost inline-flex cursor-pointer items-center gap-1.5">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
          Add picture
          <input id="fin-photo" type="file" accept="image/*" class="hidden" />
        </label>
        <div id="fin-photo-wrap" class="hidden items-start gap-3">
          <img id="fin-preview" alt="picture of the fix" class="max-h-32 rounded-lg border border-line" />
          <button type="button" id="fin-photo-clear" class="chip chip-ghost !text-[12px]">Remove</button>
        </div>
      </div>
      <p class="text-[11px] text-muted">Both optional — leave them empty if there is nothing to add. The time is stamped now and the job is marked Resolved.</p>
      <div class="flex gap-2 pt-1">
        <button type="submit" class="btn-primary flex-1 !py-2.5">Finish ${TICK}</button>
        <button type="button" data-act="cancel" class="btn-ghost !py-2.5">Cancel</button>
      </div>
    </form>`;
  $('#modal').classList.add('is-open');
  setTimeout(() => { const t = $('#fin-note'); if (t) t.focus(); }, 60);
  return new Promise(res => { askResolve = res; });
}

/* ── the whole request, with its pictures ──────────────────────────── */
async function openDetail(id) {
  const r = rows.find(x => x.id === id); if (!r) return;
  if (KSL.needsMedia(r)) { await fetchMedia([r.id]); applyMedia([r]); }
  $('#modal-card').innerHTML = KSL.detailHTML(r, '<button data-act="d-print" class="chip chip-ghost">Print</button>', true);
  $('#modal').classList.add('is-open');
  $('#modal').dataset.id = r.id;
}
/* Start / Hold / Resume / Finish from the details window: the same steps as
   the card's buttons, then the window shows the job as it is now. */
$('#modal').addEventListener('click', async e => {
  const b = e.target.closest('[data-act^="c-"]'); if (!b) return;
  const r = rows.find(x => x.id === $('#modal').dataset.id); if (!r) return;
  await act(b.dataset.act.slice(2), r, b);
  if (rows.some(x => x.id === r.id)) openDetail(r.id);
});
const closeDetail = () => { if (!askResolve) $('#modal').classList.remove('is-open'); };
$('#modal').addEventListener('click', e => {
  if (e.target === $('#modal') || e.target.closest('[data-act="close"]')) closeDetail();
  if (e.target.closest('[data-act="d-print"]')) print();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDetail(); });

/* ── finish a job ──────────────────────────────────────────────────── */
$('#list').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  if (!b) {                                    // anywhere else on the card: the details
    const card = e.target.closest('.entry');
    if (card) openDetail(card.dataset.id);
    return;
  }
  const r = rows.find(x => x.id === b.dataset.id); if (!r) return;

  if (b.dataset.act === 'zoom') { b.classList.toggle('max-h-28'); return; }
  return act(b.dataset.act, r, b);
});

/** One step of the work clock, from a card or from the details window. */
async function act(what, r, b) {

  /* Start: IT has picked the job up, so the clock begins here — not when
     the request was filed. */
  if (what === 'start') {
    b.disabled = true; b.textContent = 'Starting…';
    try {
      const res = await KSL.start(r.id);
      Object.assign(r, res);
      buzz(); toast(`${r.ticket} started ${stamp(res.startedAt)}`);
      tab = 'run'; page = 1;
      $$('#tab-group button').forEach(x => x.classList.toggle('is-on', x.dataset.tab === 'run'));
      render(); renderStats();
    } catch (err) {
      b.disabled = false; b.innerHTML = 'Start ' + PLAY;
      toast('Could not start: ' + KSL.why(err), 'err', 5000);
    }
    return;
  }

  /* Hold and Resume: the job stays open, but the clock does not run while
     nobody is on it. Waiting for a part is not work. */
  if (what === 'pause' || what === 'resume') {
    const holding = what === 'pause';
    b.disabled = true; b.textContent = holding ? 'Holding…' : 'Resuming…';
    try {
      const res = await (holding ? KSL.pause(r.id) : KSL.resume(r.id));
      Object.assign(r, res, { holds: res.holds.map(h => [h.p, h.r, h.f]) });
      buzz();
      toast(holding ? `${r.ticket} paused ${stamp(res.pausedAt)}` : `${r.ticket} resumed ${stamp(new Date())}`);
      render(); renderStats();
    } catch (err) {
      b.disabled = false; b.innerHTML = holding ? 'Hold ' + PAUSE : 'Resume ' + PLAY;
      toast('Could not change that: ' + KSL.why(err), 'err', 5000);
    }
    return;
  }

  if (what !== 'finish') return;
  const got = await askNote(r);
  if (got === null) return;                  // the dialog was dismissed

  b.disabled = true; b.textContent = 'Finishing…';
  try {
    const res = await KSL.finish(r.id, got.note, got.photo);
    Object.assign(r, res, { holds: res.holds.map(h => [h.p, h.r, h.f]) });
    if (got.photo) { r.fixPhoto = got.photo; mediaCache.set(mkey(r), { signature: r.signature, photo: r.photo, fixPhoto: got.photo }); }
    buzz([18, 40, 18]); celebrate();
    toast(`${r.ticket} finished ${stamp(res.finishedAt)}`);
    render(); renderStats();
  } catch (err) {
    b.disabled = false; b.innerHTML = 'Finish ' + TICK;
    toast('Could not finish: ' + KSL.why(err), 'err', 5000);
  }
}


/* ── the gate ──────────────────────────────────────────────────────────
   Google sign-in, remembered on this phone. store.js keeps the overlay up
   until the account is on the staff list. */
async function loadBrand() {
  const s = await KSL.getSettings();
  const badge = $('#brand-badge'), name = $('#brand-name');
  if (s.logo && badge) badge.innerHTML = `<img src="${s.logo}" alt="" />`;
  if (s.appName && name) name.textContent = s.appName;
  const row = $('#brand') && $('#brand').parentElement;
  if (row) row.classList.toggle('brand-center', s.logoPos === 'center');
}

/* alerts on this phone: the same panel as on the Admin page (push.js) */
const alerts = KSL.mountPush(toast);

$('#btn-signout').addEventListener('click', () => { if (confirm('Sign out of the IT Desk on this phone?')) KSL.signOut(); });

/* ── boot ──────────────────────────────────────────────────────────── */
setInterval(() => { $('#clock').textContent = new Date().toLocaleTimeString(); }, 1000);
KSL.gate('it', (user, role) => {
  $('#who').textContent = user.email;
  $('#admin-link').hidden = role !== 'admin';
  loadBrand();
  load();
  alerts.load();
});
})();
