/* ══════════════════════════════════════════════════════════════════════
   KSL Digital Log Book — IT Desk
   The work queue. A task starts when the request is filed and stops when
   someone here presses Finish; the sheet keeps the clock, so the elapsed
   time is the same on every screen.
   ════════════════════════════════════════════════════════════════════ */
(() => {
'use strict';

const ENDPOINT = 'https://script.google.com/macros/s/AKfycbzA9VCYE6btfC8hlbblRBepxCfendnU-oi8olLrE3VSbNlfnTPuTeqgd2KrCTWCZRjJTg/exec';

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

let rows = [], tab = 'wait';

/* The desk asks for a code before it shows the queue. This is a latch, not a
   lock: the code travels inside the page, so anyone who reads the source can
   read it. It keeps the desk out of the way of people with no business in it —
   anything stronger has to be checked by the sheet, not by this script. */
const PASSCODE = '794';
const GATE_KEY = 'ksl-it-desk';          // remembered for this tab only
let unlocked = false;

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

/* ── the sheet ─────────────────────────────────────────────────────── */
async function call(payload) {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
    cache: 'no-store',
    redirect: 'follow'
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { throw new Error('Unexpected reply from the sheet'); }
  if (!data.ok) throw new Error(data.error || 'Rejected by the sheet');
  return data;
}

let loading = false;
async function load(loud) {
  if (!unlocked || loading) return;    // nothing is fetched before the code is in
  loading = true;
  $('#state').textContent = 'Loading…';
  $('#btn-reload svg').classList.add('spin');
  try {
    const data = await call({ action: 'list', lite: true });
    rows = (data.rows || []).slice().reverse();
    const keep = $('#f-dept').value;
    const depts = [...new Set(rows.map(r => r.department).filter(Boolean))].sort();
    $('#f-dept').innerHTML = '<option value="">All departments</option>' +
      depts.map(d => `<option${d === keep ? ' selected' : ''}>${esc(d)}</option>`).join('');
    $('#state').textContent = `Loaded ${rows.length}`;
    render(); renderStats();
    if (loud) toast(`Loaded ${rows.length} entries.`);
  } catch (err) {
    $('#state').textContent = '';
    toast('Cannot reach the sheet: ' + err.message, 'err', 5000);
  } finally {
    loading = false; $('#btn-reload svg').classList.remove('spin');
  }
}
$('#btn-reload').addEventListener('click', () => load(true));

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

/** Put any pictures we already hold back onto the freshly loaded rows. */
function applyMedia(list) {
  let any = false;
  list.forEach(r => {
    const m = mediaCache.get(r.id);
    if (m && (m.signature || m.photo) && !r.signature && !r.photo) { Object.assign(r, m); any = true; }
  });
  return any;
}

async function fetchMedia(ids) {
  const want = ids.filter(id => id && !mediaCache.has(id) && !inFlight.has(id)).slice(0, 20);
  if (!want.length) return false;
  want.forEach(id => inFlight.add(id));
  try {
    const { media } = await call({ action: 'media', ids: want });
    // Cache the misses too, so a row without pictures is never asked for twice.
    want.forEach(id => mediaCache.set(id, (media && media[id]) || { signature: '', photo: '' }));
    return applyMedia(rows);
  } catch {
    return false;
  } finally {
    want.forEach(id => inFlight.delete(id));
  }
}

/** Fill in the pictures for the rows on screen, then repaint once. */
function hydrateVisible(list) {
  applyMedia(list);
  const ids = list
    .filter(r => (r.hasSignature || r.hasPhoto) && !r.signature && !r.photo)
    .map(r => r.id);
  if (ids.length) fetchMedia(ids).then(got => { if (got) render(); });
}

/* ── pages ─────────────────────────────────────────────────────────────
   The queue only grows, so it is drawn one page at a time — a phone is
   never asked to lay out hundreds of cards, and only the cards on screen
   ask the sheet for their pictures. The page is a slice of whatever the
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
[$('#search'), $('#f-dept')].forEach(el => el.addEventListener('input', () => { page = 1; render(); }));

function visible() {
  const q = $('#search').value.trim().toLowerCase();
  const dp = $('#f-dept').value;
  return rows
    .filter(r => tab === 'all' || (tab === 'wait' ? isWaiting(r)
      : tab === 'run' ? isRunning(r)
      : tab === 'hold' ? isPaused(r) : isDone(r)))
    .filter(r => !dp || r.department === dp)
    .filter(r => !q || [r.ticket, r.name, r.department, r.request, r.category].join(' ').toLowerCase().includes(q))
    .sort((a, b) => (PRI_RANK[a.priority] ?? 9) - (PRI_RANK[b.priority] ?? 9));
}

function render() {
  const list = visible();
  const shown = paginate(list);
  hydrateVisible(shown);
  $('#empty').classList.toggle('hidden', list.length > 0);
  $('#list').innerHTML = shown.map((r, i) => {
    const done = isDone(r);
    return `
    <article class="entry compact !cursor-default" data-id="${esc(r.id)}" style="--pri-c:${PRI_COLOR[r.priority] || 'var(--accent)'};animation-delay:${Math.min(i * 14, 160)}ms">
      <div class="ent-top">
        <span class="font-mono text-[11px] font-semibold text-neon">${esc(r.ticket)}</span>
        <span class="text-[11px] font-semibold" style="color:${PRI_COLOR[r.priority]}">${esc(r.priority)}</span>
        <span class="truncate font-display text-[13.5px] font-semibold">${esc(r.name)}</span>
        <span class="truncate text-[12px] text-muted">· ${esc(r.department)}</span>
        <span class="ml-auto shrink-0 font-mono text-[11px] text-muted">${esc(r.time)}</span>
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
  closeNote($('#fin-note').value.trim());
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeNote(null); });

/** Ask for the note. Resolves to the text, or to null if the job was left open. */
function askNote(r) {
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
      <p class="text-[11px] text-muted">Optional — leave it empty if there is nothing to add. The time is stamped now and the job is marked Resolved.</p>
      <div class="flex gap-2 pt-1">
        <button type="submit" class="btn-primary flex-1 !py-2.5">Finish ${TICK}</button>
        <button type="button" data-act="cancel" class="btn-ghost !py-2.5">Cancel</button>
      </div>
    </form>`;
  $('#modal').classList.add('is-open');
  setTimeout(() => { const t = $('#fin-note'); if (t) t.focus(); }, 60);
  return new Promise(res => { askResolve = res; });
}

/* ── finish a job ──────────────────────────────────────────────────── */
$('#list').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const r = rows.find(x => x.id === b.dataset.id); if (!r) return;

  /* Start: IT has picked the job up, so the clock begins here — not when
     the request was filed. */
  if (b.dataset.act === 'start') {
    b.disabled = true; b.textContent = 'Starting…';
    try {
      const res = await call({ action: 'start', id: r.id });
      Object.assign(r, { status: 'In Progress', timeOut: res.timeOut, startedAt: res.startedAt });
      buzz(); toast(`${r.ticket} started at ${res.timeOut}`);
      tab = 'run'; page = 1;
      $$('#tab-group button').forEach(x => x.classList.toggle('is-on', x.dataset.tab === 'run'));
      render(); renderStats();
    } catch (err) {
      b.disabled = false; b.innerHTML = 'Start ' + PLAY;
      toast('Could not start: ' + err.message, 'err', 5000);
    }
    return;
  }

  /* Hold and Resume: the job stays open, but the clock does not run while
     nobody is on it. Waiting for a part is not work. */
  if (b.dataset.act === 'pause' || b.dataset.act === 'resume') {
    const holding = b.dataset.act === 'pause';
    b.disabled = true; b.textContent = holding ? 'Holding…' : 'Resuming…';
    try {
      const res = await call({ action: b.dataset.act, id: r.id });
      Object.assign(r, { status: res.status, pausedAt: res.pausedAt, heldMs: res.heldMs, holds: res.holds || r.holds });
      buzz();
      toast(holding ? `${r.ticket} is on hold — the clock is stopped.` : `${r.ticket} is running again.`);
      render(); renderStats();
    } catch (err) {
      b.disabled = false; b.innerHTML = holding ? 'Hold ' + PAUSE : 'Resume ' + PLAY;
      toast('Could not change that: ' + err.message, 'err', 5000);
    }
    return;
  }

  if (b.dataset.act !== 'finish') return;
  const note = await askNote(r);
  if (note === null) return;                 // the dialog was dismissed

  b.disabled = true; b.textContent = 'Finishing…';
  try {
    const res = await call({ action: 'finish', id: r.id, note: note });
    Object.assign(r, {
      status: 'Resolved', timeReturned: res.timeReturned,
      duration: res.duration, finishedAt: res.finishedAt,
      resolution: res.resolution || note,
      pausedAt: '', heldMs: res.heldMs, holds: res.holds || r.holds
    });
    buzz([18, 40, 18]); celebrate();
    toast(`${r.ticket} finished ${stamp(res.finishedAt)}`);
    render(); renderStats();
  } catch (err) {
    b.disabled = false; b.innerHTML = 'Finish ' + TICK;
    toast('Could not finish: ' + err.message, 'err', 5000);
  }
});


/* ── live updates ──────────────────────────────────────────────────────
   Apps Script cannot push, so this polls — but only a tiny revision marker,
   and only while the tab is on screen. The full list is fetched just when
   that marker moves, which keeps the script's daily quota intact. A slower
   full refresh also runs, to catch edits typed straight into the sheet. */
let rev = null, polling = false;

async function pollRev() {
  if (!unlocked || polling || document.hidden) return;
  polling = true;
  try {
    const d = await call({ action: 'rev' });
    if (rev === null) rev = d.rev;
    else if (d.rev !== rev) { rev = d.rev; await load(); }
  } catch (ignore) {
    /* a failed poll is not worth telling anyone about */
  } finally { polling = false; }
}

setInterval(pollRev, 7000);
setInterval(() => { if (!document.hidden) load(); }, 300000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) pollRev(); });

/* ── the gate ──────────────────────────────────────────────────────── */
function unlock() {
  unlocked = true;
  try { sessionStorage.setItem(GATE_KEY, '1'); } catch (ignore) {}
  const g = $('#gate'); if (g) g.remove();
  loadBrand();
  load();
}

/* The logo and the name are set on the admin page and kept in the sheet.
   Asked for only once the code is in, so a locked desk still touches nothing. */
async function loadBrand() {
  try {
    const { settings } = await call({ action: 'settings' });
    const s = settings || {};
    const badge = $('#brand-badge'), name = $('#brand-name');
    if (s.logo && badge) badge.innerHTML = `<img src="${s.logo}" alt="" />`;
    if (s.appName && name) name.textContent = s.appName;
    const row = $('#brand') && $('#brand').parentElement;
    if (row) row.classList.toggle('brand-center', s.logoPos === 'center');
  } catch (ignore) {}
}

/* Asking again on every refresh would be unusable on a desk that reloads all
   day, so the answer is kept for the tab and goes when the tab is closed. */
function openGate() {
  let remembered = false;
  try { remembered = sessionStorage.getItem(GATE_KEY) === '1'; } catch (ignore) {}
  if (remembered) return unlock();

  const card = $('#gate-card'), input = $('#gate-code');
  input.focus();
  $('#gate-form').addEventListener('submit', e => {
    e.preventDefault();
    if (input.value.trim() === PASSCODE) return unlock();
    input.value = '';
    $('#gate-msg').textContent = 'That code is not right.';
    card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake');
    buzz([30, 40, 30]);
    input.focus();
  });
}

/* ── boot ──────────────────────────────────────────────────────────── */
if (matchMedia('(prefers-color-scheme: dark)').matches) document.documentElement.classList.add('dark');
setInterval(() => { $('#clock').textContent = new Date().toLocaleTimeString(); }, 1000);
openGate();
})();
