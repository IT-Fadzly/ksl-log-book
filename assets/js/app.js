/* ══════════════════════════════════════════════════════════════════════
   KSL Digital Log Book
   The Google Sheet is the only store. Nothing is kept in localStorage and
   nothing is cached: every load reads the sheet, and an entry is only
   "saved" once the sheet has confirmed the row.
   ════════════════════════════════════════════════════════════════════ */
(() => {
'use strict';

const ENDPOINT = 'https://script.google.com/macros/s/AKfycbzA9VCYE6btfC8hlbblRBepxCfendnU-oi8olLrE3VSbNlfnTPuTeqgd2KrCTWCZRjJTg/exec';

const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* Session state only — gone when the tab closes, by design. */
let rows = [];
let lang = 'en';
let theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

/* ── i18n ──────────────────────────────────────────────────────────── */
const I18N = {
  en: {},
  ms: {
    'nav.new': 'Entri Baru', 'nav.log': 'Buku Log',
    'form.kicker': 'Permohonan Servis', 'form.title': 'Apa yang anda perlukan? 👋',
    'form.sub': 'Kira-kira seminit. Setiap entri disimpan terus ke Google Sheet.',
    'form.ticket': 'Tiket', 'form.auto': 'auto',
    'f.when': 'Bila ia berlaku?', 'f.now': 'Sekarang', 'f.date': 'Tarikh', 'f.time': 'Masa',
    'f.who': 'Siapa yang bertanya?', 'f.name': 'Nama pengguna', 'f.dept': 'Jabatan',
    'f.other': 'Lain-lain…', 'f.othername': 'Taip nama jabatan',
    'f.what': 'Apa masalahnya?', 'f.cat': 'Kategori', 'f.pri': 'Keutamaan', 'f.req': 'Permohonan pengguna',
    'f.reqhint': 'Terangkan isu atau aktiviti', 'f.photo': 'Bukti gambar (pilihan)',
    'f.capture': 'Ambil gambar', 'f.remove': 'Buang',
    'f.sig': 'Tandatangan di sini', 'f.sighint': 'Guna jari anda — contengan pun boleh',
    'f.signhere': '✍️ lukis tandatangan anda', 'f.undo': 'Batal', 'f.clear': 'Padam',
    'f.submit': 'Hantar 🚀', 'f.reset': 'Set semula',
    'cat.hw': 'Perkakasan', 'cat.sw': 'Perisian', 'cat.sys': 'Sistem', 'cat.net': 'Rangkaian',
    'cat.acc': 'Akses', 'cat.mt': 'Penyelenggaraan', 'cat.ot': 'Lain-lain',
    'pri.low': 'Rendah', 'pri.med': 'Sederhana', 'pri.high': 'Tinggi', 'pri.crit': 'Kritikal',
    'log.search': 'Cari nama, tiket, permohonan...', 'log.export': 'Eksport CSV',
    'log.dates': 'Tarikh', 'log.today': 'Hari ini', 'log.anydate': 'Semua tarikh',
    'log.empty': 'Tiada entri lagi ✨', 'log.emptysub': 'Entri akan muncul di sini sebaik dihantar.',
    'log.perpage': 'Baris setiap halaman', 'log.of': 'daripada'
  }
};
function applyLang() {
  const d = I18N[lang] || {};
  $$('[data-i18n]').forEach(el => { const t = d[el.dataset.i18n]; if (t) el.textContent = t; });
  $$('[data-i18n-ph]').forEach(el => { const t = d[el.dataset.i18nPh]; if (t) el.placeholder = t; });
  $('#lang-label').textContent = lang.toUpperCase();
  document.documentElement.lang = lang;
}

/* ── toast ─────────────────────────────────────────────────────────── */
function toast(msg, kind = 'ok', ms = 3600) {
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
  const colors = ['#5b53e8', '#ff7a59', '#16b98a', '#eda100', '#2a78d6'];
  const bits = [...Array(70)].map(() => ({
    x: innerWidth / 2 + (Math.random() - .5) * 120, y: innerHeight * .62,
    vx: (Math.random() - .5) * 11, vy: -Math.random() * 15 - 6,
    r: Math.random() * 5 + 3, spin: (Math.random() - .5) * .3,
    a: Math.random() * Math.PI, c: colors[(Math.random() * colors.length) | 0]
  }));
  let n = 0;
  (function tick() {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    bits.forEach(b => {
      b.vy += .42; b.x += b.vx; b.y += b.vy; b.a += b.spin; b.vx *= .99;
      ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.a);
      ctx.fillStyle = b.c; ctx.globalAlpha = Math.max(0, 1 - n / 90);
      ctx.fillRect(-b.r, -b.r * .6, b.r * 2, b.r * 1.2);
      ctx.restore();
    });
    if (++n < 90) requestAnimationFrame(tick); else ctx.clearRect(0, 0, innerWidth, innerHeight);
  })();
}

/* ── theme / language (session only) ───────────────────────────────── */
function applyTheme() {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.content = theme === 'dark' ? '#17161c' : '#faf7f4';
}
$('#btn-theme').addEventListener('click', () => { theme = theme === 'dark' ? 'light' : 'dark'; applyTheme(); buzz(); });
$('#btn-lang').addEventListener('click', () => {
  lang = lang === 'en' ? 'ms' : 'en'; buzz();
  // the page count is built in code, so it needs a repaint to follow the language
  if (lang === 'en') location.reload(); else { applyLang(); renderLog(); }
});

/* ── routing ───────────────────────────────────────────────────────── */
function show(view) {
  $$('.view').forEach(v => v.classList.toggle('hidden', v.id !== 'view-' + view));
  $$('[data-view]').forEach(b => b.classList.toggle('is-on', b.dataset.view === view));
  if (view === 'log') loadRows();
  scrollTo({ top: 0, behavior: 'smooth' });
}
$$('[data-view]').forEach(b => b.addEventListener('click', () => { show(b.dataset.view); buzz(); }));

/* ── helpers ───────────────────────────────────────────────────────── */
const pad = n => String(n).padStart(2, '0');
const isoOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const PRI_COLOR = { Low: 'var(--c-aqua)', Medium: 'var(--c-blue)', High: 'var(--c-orange)', Critical: 'var(--c-red)' };
const PRI_RANK  = { Critical: 0, High: 1, Medium: 2, Low: 3 };
const ST_CLASS  = { 'Open': 'st-open', 'In Progress': 'st-in-progress', 'On Hold': 'st-hold', 'Resolved': 'st-resolved' };

/* Drawn marks rather than emoji: they take the surrounding colour and stay
   crisp at any size, and every platform renders them identically. */
const TICK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" class="inline-block h-[14px] w-[14px] align-[-2px]"><path d="M4 13.5 9.8 19.5 20 5"/></svg>';
const CLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" class="inline-block h-[13px] w-[13px] align-[-2px]"><circle cx="12" cy="12" r="9"/><path d="M12 7v5.4l3.3 2"/></svg>';

/** How long a task has been running, or took. The sheet keeps the clock. */
function humanDur(ms) {
  const mins = Math.max(0, Math.round(ms / 60000));
  if (mins < 1) return 'under a minute';
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}
/* ── two different clocks ──────────────────────────────────────────────
   A job left overnight for a part was not being worked on all night, so the
   time IT held it is taken out of the worked total. How long the job stayed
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

/** " · 3 days" — said only when it is more than the one day it usually is. */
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

function timing(r) {
  if (r.finishedAt || r.duration) {
    const took = r.duration || humanDur(workedMs(r));
    const span = `${esc(r.timeOut || '—')} → <b>${esc(r.timeReturned || '—')}</b>`;
    return `<span class="inline-flex items-center gap-1 text-[11px]" style="color:var(--c-aqua)">${TICK} ${span}${took ? ` · took <b>${esc(took)}</b>` : ''}${esc(daysLabel(r))}</span>`;
  }
  if (r.pausedAt) {
    return `<span class="inline-flex items-center gap-1 text-[11px]" style="color:var(--c-orange)">${CLOCK} on hold after <b>${esc(humanDur(workedMs(r)))}</b>${esc(daysLabel(r))}</span>`;
  }
  if (r.startedAt || r.timeOut) {
    const run = r.startedAt ? ` · running <b>${esc(humanDur(workedMs(r)))}</b>` : '';
    return `<span class="inline-flex items-center gap-1 text-[11px]" style="color:var(--c-orange)">${CLOCK} started ${esc(r.timeOut || '—')}${run}${esc(daysLabel(r))}</span>`;
  }
  return `<span class="inline-flex items-center gap-1 text-[11px]" style="color:var(--c-yellow)">${CLOCK} waiting for IT to start</span>`;
}

/** Ticket numbers come from the sheet, so two phones never mint the same one. */
function nextTicket() {
  const day = isoOf(new Date()).replace(/-/g, '');
  const n = rows.filter(r => r.ticket && r.ticket.indexOf(day) !== -1).length + 1;
  return `LOG-${day}-${String(n).padStart(3, '0')}`;
}

/* ── the sheet ─────────────────────────────────────────────────────── */
async function callSheet(payload) {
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
async function loadRows(loud) {
  if (loading) return;
  loading = true;
  const icon = $('#btn-sync svg'); icon.classList.add('spin');
  try {
    const data = await callSheet({ action: 'list', lite: true });
    rows = (data.rows || []).slice().reverse();          // newest first
    $('#tab-count').textContent = rows.length;
    renderLog();
    $('#ticket-id').textContent = nextTicket();
    if (loud) toast(`Loaded ${rows.length} entries.`);
  } catch (err) {
    renderLog();
    toast('Cannot reach the sheet: ' + err.message, 'err', 5000);
  } finally {
    loading = false; icon.classList.remove('spin');
  }
}
$('#btn-sync').addEventListener('click', () => loadRows(true));
addEventListener('online', () => { $('#net-state').textContent = 'online'; loadRows(); });
addEventListener('offline', () => { $('#net-state').textContent = 'offline'; });


/* ── live updates ──────────────────────────────────────────────────────
   Apps Script cannot push, so this polls — but only a tiny revision marker,
   and only while the tab is on screen. The full list is fetched just when
   that marker moves, which keeps the script's daily quota intact. A slower
   full refresh also runs, to catch edits typed straight into the sheet. */
let rev = null, polling = false;

async function pollRev() {
  if (polling || document.hidden) return;
  polling = true;
  try {
    const d = await callSheet({ action: 'rev' });
    if (rev === null) rev = d.rev;
    else if (d.rev !== rev) { rev = d.rev; await loadRows(); }
  } catch (ignore) {
    /* a failed poll is not worth telling anyone about */
  } finally { polling = false; }
}

setInterval(pollRev, 10000);
setInterval(() => { if (!document.hidden) loadRows(); }, 300000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) pollRev(); });

/* ══ FORM ═════════════════════════════════════════════════════════════ */
const form = $('#entry-form');
let category = '', priority = 'Medium', photoData = '';

function stampNow() {
  const d = new Date();
  form.date.value = isoOf(d);
  form.time.value = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  updateProgress();
}
$('#btn-now').addEventListener('click', () => { stampNow(); buzz(); toast('Timestamped to now.'); });

$('#cat-group').addEventListener('click', e => {
  const b = e.target.closest('[data-cat]'); if (!b) return;
  $$('#cat-group .chip').forEach(c => c.classList.toggle('is-on', c === b));
  category = b.dataset.cat; buzz(); updateProgress();
});
$('#pri-group').addEventListener('click', e => {
  const b = e.target.closest('[data-pri]'); if (!b) return;
  $$('#pri-group button').forEach(c => c.classList.toggle('is-on', c === b));
  priority = b.dataset.pri; buzz();
});
/** "Other…" is not a department — it is a request to name one. */
const OTHER = '__other';
const chosenDept = () =>
  form.department.value === OTHER ? form.departmentOther.value.trim() : form.department.value;

form.department.addEventListener('change', () => {
  const other = form.department.value === OTHER;
  $('#dept-other-wrap').classList.toggle('hidden', !other);
  if (other) form.departmentOther.focus(); else form.departmentOther.value = '';
  updateProgress();
});

form.request.addEventListener('input', () => { $('#char-count').textContent = form.request.value.length; updateProgress(); });
form.addEventListener('input', updateProgress);

function updateProgress() {
  const checks = [!!form.date.value, !!form.time.value, !!form.name.value.trim(),
                  !!chosenDept(), !!category, form.request.value.trim().length > 3, hasInk()];
  const pct = Math.round(checks.filter(Boolean).length / checks.length * 100);
  const ring = $('#ring');
  if (ring) { ring.style.setProperty('--p', pct); $('#ring-val').textContent = pct + '%'; }
}

/* ── photo: stepped down until it fits one spreadsheet cell ────────── */
const CELL_CHARS = 45000;
function encodeToFit(img, maxChars) {
  const steps = [[900, .7], [760, .62], [640, .55], [520, .5], [420, .45], [340, .4]];
  let out = '';
  for (const [max, q] of steps) {
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    out = c.toDataURL('image/jpeg', q);
    if (out.length <= maxChars) return out;
  }
  return out;
}
$('#photo-input').addEventListener('change', e => {
  const file = e.target.files[0]; if (!file) return;
  const img = new Image();
  img.onload = () => {
    photoData = encodeToFit(img, CELL_CHARS);
    $('#photo-preview').src = photoData;
    $('#photo-wrap').classList.replace('hidden', 'flex');
    URL.revokeObjectURL(img.src);
    toast(photoData.length <= CELL_CHARS ? 'Photo attached.'
      : 'Photo is very large — it may not reach the sheet.', photoData.length <= CELL_CHARS ? 'ok' : 'err');
  };
  img.src = URL.createObjectURL(file);
});
$('#photo-clear').addEventListener('click', () => {
  photoData = ''; $('#photo-input').value = '';
  $('#photo-wrap').classList.replace('flex', 'hidden');
});

/* ── signature pad ─────────────────────────────────────────────────── */
const pad2 = $('#sig-pad'), pctx = pad2.getContext('2d');
let strokes = [], current = null, inkColor = '#141414', drawing = false;

function fitPad() {
  const r = pad2.getBoundingClientRect(), dpr = devicePixelRatio || 1;
  pad2.width = Math.round(r.width * dpr); pad2.height = Math.round(r.height * dpr);
  pctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  redrawPad();
}
function redrawPad() {
  pctx.clearRect(0, 0, pad2.width, pad2.height);
  pctx.lineCap = 'round'; pctx.lineJoin = 'round';
  for (const s of strokes) {
    pctx.strokeStyle = s.color; pctx.lineWidth = s.width; pctx.beginPath();
    s.pts.forEach((p, i) => i ? pctx.lineTo(p.x, p.y) : pctx.moveTo(p.x, p.y));
    pctx.stroke();
  }
  $('.sig-wrap').classList.toggle('has-ink', strokes.length > 0);
}
const hasInk = () => strokes.length > 0;
const posOf = e => { const r = pad2.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

pad2.addEventListener('pointerdown', e => {
  e.preventDefault(); pad2.setPointerCapture(e.pointerId); drawing = true;
  current = { color: inkColor, width: e.pointerType === 'pen' ? 1.8 : 2.4, pts: [posOf(e)] };
  strokes.push(current); redrawPad(); buzz(6);
});
pad2.addEventListener('pointermove', e => { if (!drawing) return; e.preventDefault(); current.pts.push(posOf(e)); redrawPad(); });
['pointerup', 'pointercancel', 'pointerleave'].forEach(ev =>
  pad2.addEventListener(ev, () => { if (drawing) { drawing = false; current = null; updateProgress(); } }));

$('#ink-group').addEventListener('click', e => {
  const b = e.target.closest('[data-ink]'); if (!b) return;
  $$('#ink-group .ink').forEach(i => i.classList.toggle('is-on', i === b));
  inkColor = b.dataset.ink; buzz();
});
$('#sig-undo').addEventListener('click', () => { strokes.pop(); redrawPad(); updateProgress(); buzz(); });
$('#sig-clear').addEventListener('click', () => { strokes = []; redrawPad(); updateProgress(); buzz(); });
addEventListener('resize', fitPad);

/** Cropped, capped PNG — small enough to live in one spreadsheet cell. */
function signaturePNG() {
  if (!strokes.length) return '';
  const MAX_W = 420, PAD = 10;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const st of strokes) for (const p of st.pts) {
    if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
  }
  x0 -= PAD; y0 -= PAD; x1 += PAD; y1 += PAD;
  const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0), scale = Math.min(2, MAX_W / w);
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale); c.height = Math.round(h * scale);
  const x = c.getContext('2d');
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, c.width, c.height);
  x.scale(scale, scale); x.translate(-x0, -y0);
  x.lineCap = 'round'; x.lineJoin = 'round';
  for (const st of strokes) {
    x.strokeStyle = st.color; x.lineWidth = st.width; x.beginPath();
    st.pts.forEach((p, i) => i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y));
    x.stroke();
  }
  return c.toDataURL('image/png');
}

/* ── submit: nothing is kept locally, so the sheet must confirm ────── */
const markBad = (el, bad) => el.classList.toggle('is-bad', bad);

form.addEventListener('submit', async e => {
  e.preventDefault();
  const fields = [form.date, form.time, form.name, form.department, form.request];
  let bad = null;
  fields.forEach(f => { const empty = !f.value.trim(); markBad(f, empty); if (empty && !bad) bad = f; });
  if (bad) { bad.focus(); bad.scrollIntoView({ block: 'center', behavior: 'smooth' }); return toast('Please complete the required fields.', 'err'); }
  if (form.department.value === OTHER && !form.departmentOther.value.trim()) {
    markBad(form.departmentOther, true);
    form.departmentOther.focus();
    return toast('Type the department name.', 'err');
  }
  if (!category) return toast('Pick a category.', 'err');
  if (!hasInk()) { $('.sig-wrap').scrollIntoView({ block: 'center', behavior: 'smooth' }); return toast('Signature is required.', 'err'); }

  if (!navigator.onLine) return toast('You are offline. The entry needs a connection to save.', 'err', 5000);

  const entry = {
    id: 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    ticket: $('#ticket-id').textContent,
    date: form.date.value, time: form.time.value,
    name: form.name.value.trim(), department: chosenDept(),
    category, priority, request: form.request.value.trim(),
    status: 'Open', signature: signaturePNG(), photo: photoData,
    device: navigator.platform || 'web', created: new Date().toISOString()
  };

  const btn = $('#btn-submit'), label = btn.innerHTML;
  btn.disabled = true; btn.innerHTML = '<span>Saving to the sheet…</span>';
  try {
    await callSheet({ action: 'append', entry });
    rows.unshift(entry);
    $('#tab-count').textContent = rows.length;
    buzz([18, 40, 18]); celebrate();
    toast(`Saved to the sheet · ${entry.ticket}`);
    resetForm();
    renderLog();
  } catch (err) {
    // The form is deliberately left as it is so nothing typed is lost.
    toast('Not saved: ' + err.message + ' — try again.', 'err', 6000);
  } finally {
    btn.disabled = false; btn.innerHTML = label;
  }
});

$('#btn-reset').addEventListener('click', () => { resetForm(); toast('Form cleared.'); });

function resetForm() {
  form.reset();
  $('#dept-other-wrap').classList.add('hidden');
  strokes = []; redrawPad();
  photoData = ''; $('#photo-wrap').classList.replace('flex', 'hidden');
  category = ''; $$('#cat-group .chip').forEach(c => c.classList.remove('is-on'));
  priority = 'Medium';
  $$('#pri-group button').forEach(b => b.classList.toggle('is-on', b.dataset.pri === 'Medium'));
  $('#char-count').textContent = '0';
  $$('.input').forEach(i => markBad(i, false));
  stampNow();
  $('#ticket-id').textContent = nextTicket();
  updateProgress();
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
    const { media } = await callSheet({ action: 'media', ids: want });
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
  if (ids.length) fetchMedia(ids).then(got => { if (got) renderLog(); });
}

/* ══ LOG BOOK ═════════════════════════════════════════════════════════ */
const search = $('#search');
[search, $('#f-status'), $('#f-dept'), $('#f-sort'), $('#f-from'), $('#f-to')]
  .forEach(el => el.addEventListener('input', () => { page = 1; renderLog(); }));

$('#btn-today').addEventListener('click', () => {
  const t = isoOf(new Date());
  $('#f-from').value = t; $('#f-to').value = t; page = 1; renderLog(); buzz();
});
$('#btn-dates-clear').addEventListener('click', () => {
  $('#f-from').value = ''; $('#f-to').value = ''; page = 1; renderLog(); buzz();
});

/* ── pages ─────────────────────────────────────────────────────────────
   The sheet only grows, so the log is drawn one page at a time — a phone is
   never asked to lay out hundreds of cards, and only the cards on screen ask
   the sheet for their pictures. The page is a slice of whatever the filters
   already narrowed down, so changing a filter returns to page one: page
   seven of the old result means nothing against the new one. */
let perPage = 10, page = 1;

/** Cut the filtered list down to the page on screen, and redraw the bar. */
function paginate(list) {
  const total = list.length;
  const size = perPage || total || 1;          // "All" puts everything on one page
  const pages = Math.max(1, Math.ceil(total / size));
  page = Math.min(Math.max(1, page), pages);   // a refresh can shrink the list under us
  const start = (page - 1) * size, end = Math.min(start + size, total);
  const of = (I18N[lang] || {})['log.of'] || 'of';

  $('#pager').hidden = total === 0;
  $('#pager-range').textContent = total ? `${start + 1}–${end} ${of} ${total}` : '';
  $$('#pager [data-pg]').forEach(b => {
    b.disabled = /first|prev/.test(b.dataset.pg) ? page === 1 : page === pages;
  });
  return list.slice(start, end);
}

$('#per-page').addEventListener('change', e => { perPage = +e.target.value; page = 1; renderLog(); });
$('#pager').addEventListener('click', e => {
  const b = e.target.closest('[data-pg]'); if (!b) return;
  const to = b.dataset.pg;
  page = to === 'first' ? 1 : to === 'prev' ? page - 1 : to === 'next' ? page + 1 : 1e9;
  renderLog();                                 // paginate() clamps it back into range
  buzz();
  scrollTo({ top: Math.max(0, $('#log-list').offsetTop - 80), behavior: 'smooth' });
});

function visibleRows() {
  const q = search.value.trim().toLowerCase();
  const st = $('#f-status').value, dp = $('#f-dept').value, sort = $('#f-sort').value;
  const from = $('#f-from').value, to = $('#f-to').value;   // yyyy-mm-dd sorts as text
  let list = rows.filter(r =>
    (!st || r.status === st) && (!dp || r.department === dp) &&
    (!from || (r.date && r.date >= from)) && (!to || (r.date && r.date <= to)) &&
    (!q || [r.name, r.ticket, r.request, r.department, r.category].join(' ').toLowerCase().includes(q)));
  if (sort === 'old') list = [...list].reverse();
  if (sort === 'pri') list = [...list].sort((a, b) => PRI_RANK[a.priority] - PRI_RANK[b.priority]);
  return list;
}

function renderLog() {
  const dpSel = $('#f-dept'), keep = dpSel.value;
  const depts = [...new Set(rows.map(r => r.department).filter(Boolean))].sort();
  dpSel.innerHTML = '<option value="">All departments</option>' +
    depts.map(d => `<option${d === keep ? ' selected' : ''}>${esc(d)}</option>`).join('');

  const list = visibleRows();
  const shown = paginate(list);
  hydrateVisible(shown);
  $('#log-empty').classList.toggle('hidden', list.length > 0);
  $('#log-list').innerHTML = shown.map((r, i) => `
    <article class="entry compact" data-id="${esc(r.id)}" style="--pri-c:${PRI_COLOR[r.priority] || 'var(--accent)'};animation-delay:${Math.min(i * 14, 160)}ms">
      <div class="ent-top">
        <span class="font-mono text-[11px] font-semibold text-neon">${esc(r.ticket)}</span>
        <span class="pill ${ST_CLASS[r.status] || 'st-open'}"><span class="pill-dot"></span>${esc(r.status)}</span>
        <span class="truncate font-display text-[13.5px] font-semibold">${esc(r.name)}</span>
        <span class="truncate text-[12px] text-muted">· ${esc(r.department)}</span>
        <span class="ml-auto shrink-0 font-mono text-[11px] text-muted">${esc(r.date)} ${esc(r.time)}</span>
      </div>
      <div class="ent-sub">
        <span class="ent-req">${esc(r.request)}</span>
        <span class="shrink-0 text-[11px]" style="color:${PRI_COLOR[r.priority]}">${esc(r.priority)}</span>
      </div>
      ${timelineRow(r)}
    </article>`).join('');
}

$('#log-list').addEventListener('click', e => {
  const card = e.target.closest('.entry'); if (card) openDetail(card.dataset.id);
});

/* ── detail (read only) ────────────────────────────────────────────── */
const modal = $('#modal');
async function openDetail(id) {
  const r = rows.find(x => x.id === id); if (!r) return;
  if ((r.hasSignature || r.hasPhoto) && !r.signature && !r.photo) {
    await fetchMedia([id]);
    applyMedia([r]);
  }
  $('#modal-card').innerHTML = `
    <div class="mb-4 flex items-start justify-between gap-3">
      <div>
        <p class="font-mono text-[11px] font-semibold text-neon">${esc(r.ticket)}</p>
        <h3 class="mt-1 font-display text-xl font-bold">${esc(r.name)}</h3>
        <p class="text-[12px] text-muted">${esc(r.department)} · ${esc(r.date)} ${esc(r.time)}</p>
      </div>
      <button data-act="close" class="icon-btn">✕</button>
    </div>
    <div class="mb-4 flex flex-wrap gap-2">
      <span class="pill ${ST_CLASS[r.status] || 'st-open'}"><span class="pill-dot"></span>${esc(r.status)}</span>
      <span class="chip">${esc(r.category)}</span>
      <span class="chip" style="border-color:${PRI_COLOR[r.priority]};color:${PRI_COLOR[r.priority]}">${esc(r.priority)}</span>
    </div>
    ${r.startedAt ? `
    <ol class="mb-3 space-y-1 rounded-xl border border-line bg-panel/60 p-3 text-[13px]">
      ${events(r).map(([k, t, c]) => `<li class="flex justify-between gap-3"><span style="color:${c}">${k}</span><span class="font-mono font-semibold">${esc(stamp(t))}</span></li>`).join('')}
    </ol>` : ''}
    <p class="whitespace-pre-wrap rounded-xl border border-line bg-panel/60 p-3 text-[13px] leading-relaxed">${esc(r.request)}</p>
    ${r.resolution ? `
    <div class="mt-3">
      <p class="mb-1 text-[11px] uppercase tracking-wider text-muted">What IT did</p>
      <p class="whitespace-pre-wrap rounded-xl border p-3 text-[13px] leading-relaxed" style="border-color:color-mix(in srgb, var(--c-aqua) 40%, transparent)">${esc(r.resolution)}</p>
    </div>` : ''}
    ${r.photo ? `<img src="${r.photo}" alt="attached photo" class="mt-3 w-full rounded-xl border border-line object-cover" />` : ''}
    ${r.signature ? `<div class="mt-3"><p class="mb-1 text-[11px] uppercase tracking-wider text-muted">Signature</p><img src="${r.signature}" alt="signature" class="w-full rounded-xl border border-line bg-white" /></div>` : ''}
    <div class="mt-5 flex flex-wrap gap-2">
      <button data-act="share" class="chip chip-ghost">Share</button>
      <button data-act="print" class="chip chip-ghost">Print</button>
    </div>`;
  modal.classList.add('is-open');
  modal.dataset.id = id;
}
const closeModal = () => modal.classList.remove('is-open');

modal.addEventListener('click', async ev => {
  if (ev.target === modal) return closeModal();
  const b = ev.target.closest('[data-act]'); if (!b) return;
  const r = rows.find(x => x.id === modal.dataset.id);
  if (b.dataset.act === 'close') closeModal();
  if (b.dataset.act === 'print') print();
  if (b.dataset.act === 'share' && r) {
    const text = `${r.ticket}\n${r.date} ${r.time}\n${r.name} · ${r.department}\n${r.priority} · ${r.category} · ${r.status}\n\n${r.request}`;
    if (navigator.share) { try { await navigator.share({ title: r.ticket, text }); } catch {} }
    else { await navigator.clipboard.writeText(text); toast('Entry copied to clipboard.'); }
  }
});
addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

/* ── export (of what is on screen; the sheet stays the record) ─────── */
$('#btn-export').addEventListener('click', () => {
  if (!rows.length) return toast('Nothing to export.', 'err');
  const cols = ['ticket', 'date', 'time', 'timeOut', 'timeReturned', 'duration', 'name', 'department', 'category', 'priority', 'status', 'request', 'resolution', 'created'];
  const csv = [cols.join(',')].concat(rows.map(r => cols.map(c => `"${String(r[c] ?? '').replace(/"/g, '""')}"`).join(','))).join('\r\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `ksl-logbook-${isoOf(new Date())}.csv`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('Exported CSV.');
});

/* ── the brand ─────────────────────────────────────────────────────────
   The logo and the name are set on the admin page and kept in the sheet, so
   this page just asks what to wear. A failure here is silent: the app has
   its own badge, and a missing logo must never cost anyone the form. */
async function loadBrand() {
  try {
    const { settings } = await callSheet({ action: 'settings' });
    const s = settings || {};
    const badge = $('#brand-badge'), name = $('#brand-name');
    if (s.logo && badge) badge.innerHTML = `<img src="${s.logo}" alt="" />`;
    if (s.appName && name) name.textContent = s.appName;
    const row = $('#brand') && $('#brand').parentElement;
    if (row) row.classList.toggle('brand-center', s.logoPos === 'center');
  } catch (ignore) {}
}

/* ── no service worker, no cached copies ─────────────────────────────
   Except the push worker: it caches nothing, and removing it here would
   silence the admin's alerts whenever the log book was opened on that phone. */
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations()
    .then(rs => rs.forEach(r => {
      const w = r.active || r.waiting || r.installing;
      if (!(w && /firebase-messaging-sw\.js/.test(w.scriptURL))) r.unregister();
    }))
    .catch(() => {});
}
if (window.caches) caches.keys().then(ks => ks.forEach(k => caches.delete(k))).catch(() => {});

/* ── boot ──────────────────────────────────────────────────────────── */
setInterval(() => { $('#clock').textContent = new Date().toLocaleTimeString(); }, 1000);
applyTheme();
applyLang();
fitPad();
stampNow();
$('#net-state').textContent = navigator.onLine ? 'online' : 'offline';
show('new');
updateProgress();
loadBrand();
loadRows();
})();
