/* ══════════════════════════════════════════════════════════════════════
   KSL IT Service Request Form
   The request form, and the requests filed from this phone. Jobs live in
   Firebase (see store.js); an entry is only "saved" once the database has
   confirmed it. The one thing this phone remembers is which jobs it filed,
   so it can show their progress — nobody else's jobs are ever downloaded
   here, and the database would refuse to list them anyway.
   ════════════════════════════════════════════════════════════════════ */
(() => {
'use strict';

const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let rows = [];
let lang = 'en';

/* ── i18n ──────────────────────────────────────────────────────────── */
const I18N = {
  en: {},
  ms: {
    'nav.new': 'Entri Baru', 'nav.log': 'Senarai Permohonan',
    'form.kicker': 'Permohonan Servis', 'form.title': 'Apa yang anda perlukan?',
    'form.sub': 'Kira-kira seminit. Terus dihantar kepada pasukan IT.',
    'form.ticket': 'Tiket', 'form.auto': 'auto',
    'f.when': 'Bila ia berlaku?', 'f.now': 'Sekarang', 'f.date': 'Tarikh', 'f.time': 'Masa',
    'f.who': 'Siapa yang bertanya?', 'f.name': 'Nama pengguna', 'f.dept': 'Jabatan',
    'f.vendor': 'Vendor', 'f.vendorname': 'Nama vendor (syarikat)',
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
    'log.empty': 'Tiada entri lagi ✨', 'log.emptysub': 'Permohonan yang dihantar dari telefon ini akan muncul di sini.',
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

/* ── theme (light or dark, plus pink; remembered) / language (session only) ── */
// the Pink and light/dark buttons are wired up in store.js, for every page
['#btn-theme', '#btn-pink', '#btn-yellow'].forEach(id => $(id).addEventListener('click', () => buzz()));
$('#btn-lang').addEventListener('click', () => {
  lang = lang === 'en' ? 'ms' : 'en'; buzz();
  // the page count is built in code, so it needs a repaint to follow the language
  if (lang === 'en') location.reload(); else { applyLang(); renderLog(); }
});

/* ── routing ───────────────────────────────────────────────────────── */
function show(view) {
  $$('.view').forEach(v => v.classList.toggle('hidden', v.id !== 'view-' + view));
  $$('[data-view]').forEach(b => b.classList.toggle('is-on', b.dataset.view === view));
  if (view === 'log') renderLog();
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

/** How long a task has been running, or took. */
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

/** The number shown on the form is a preview: the real one is handed out
    by the database at the moment the entry is saved. */
async function showTicket() {
  $('#ticket-id').textContent = await KSL.peekTicket();
}

/* ── my jobs ───────────────────────────────────────────────────────────
   The ids of the jobs filed from this phone, newest first. The database
   lets anyone read a job back by its id for 60 days, so these are followed
   live: Start, Hold and Finish on the IT Desk show up here as they happen. */
const MINE_KEY = 'ksl-my-jobs', MINE_MAX = 40;
const mine = () => { try { return JSON.parse(localStorage.getItem(MINE_KEY) || '[]'); } catch { return []; } };
function remember(id) {
  const list = [id].concat(mine().filter(x => x !== id)).slice(0, MINE_MAX);
  try { localStorage.setItem(MINE_KEY, JSON.stringify(list)); } catch (ignore) {}
}
function forget(id) {
  try { localStorage.setItem(MINE_KEY, JSON.stringify(mine().filter(x => x !== id))); } catch (ignore) {}
}

const watching = new Map(), byId = new Map();
let paintQueued = false;
function repaint() {
  if (paintQueued) return;
  paintQueued = true;
  requestAnimationFrame(() => {
    paintQueued = false;
    rows = [...byId.values()].sort((a, b) => b.createdMs - a.createdMs);
    $('#tab-count').textContent = rows.length;
    renderLog();
  });
}

function loadRows(loud) {
  const ids = mine();
  ids.forEach(id => {
    if (watching.has(id)) return;
    watching.set(id, KSL.watchJob(id, row => {
      if (row) byId.set(id, row);
      else { byId.delete(id); forget(id); }          // deleted by an admin
      repaint();
    }, () => {
      /* older than 60 days: the database no longer hands it to this phone */
      byId.delete(id); forget(id);
      const stop = watching.get(id); if (stop) stop();
      watching.delete(id); repaint();
    }));
  });
  repaint();
  showTicket();
  if (loud) toast(ids.length ? `Following ${ids.length} of your requests.` : 'No requests from this phone yet.');
}
$('#btn-sync').addEventListener('click', () => loadRows(true));
addEventListener('online', () => { $('#net-state').textContent = 'online'; showTicket(); });
addEventListener('offline', () => { $('#net-state').textContent = 'offline'; });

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
/** A vendor is filed as "Vendor · <company>", so every report can still
    group all vendors together while keeping which company it was. */
const VENDOR = '__vendor';
const chosenDept = () => form.department.value === VENDOR
  ? (form.vendorName.value.trim() ? 'Vendor · ' + form.vendorName.value.trim() : '')
  : form.department.value;

form.department.addEventListener('change', () => {
  const vendor = form.department.value === VENDOR;
  $('#vendor-wrap').classList.toggle('hidden', !vendor);
  if (vendor) form.vendorName.focus(); else form.vendorName.value = '';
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

/* ── photo: stepped down until it is small enough to keep ─────────── */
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
      : 'Photo is very large — it may not save.', photoData.length <= CELL_CHARS ? 'ok' : 'err');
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

/** Cropped, capped PNG — a few tens of KB at most. */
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

/* ── submit: the database must confirm before the form is cleared ──── */
const markBad = (el, bad) => el.classList.toggle('is-bad', bad);
// a box marked as missing clears as soon as something is typed into it
form.addEventListener('input', e => { if (e.target.classList && e.target.value && e.target.value.trim()) markBad(e.target, false); });
form.addEventListener('change', e => { if (e.target.classList && e.target.value) markBad(e.target, false); });

form.addEventListener('submit', async e => {
  e.preventDefault();
  const fields = [form.date, form.time, form.name, form.department, form.request];
  let bad = null;
  fields.forEach(f => { const empty = !f.value.trim(); markBad(f, empty); if (empty && !bad) bad = f; });
  if (bad) { bad.focus(); bad.scrollIntoView({ block: 'center', behavior: 'smooth' }); return toast('Please complete the required fields.', 'err'); }
  if (form.department.value === VENDOR && !form.vendorName.value.trim()) {
    markBad(form.vendorName, true);
    form.vendorName.focus();
    return toast('Type the vendor name.', 'err');
  }
  if (!category) return toast('Pick a category.', 'err');
  if (!hasInk()) { $('.sig-wrap').scrollIntoView({ block: 'center', behavior: 'smooth' }); return toast('Signature is required.', 'err'); }

  if (!navigator.onLine) return toast('You are offline. The entry needs a connection to save.', 'err', 5000);

  /* The id is long and random: it is what lets this phone read the job back,
     so it must not be guessable. */
  const rnd = [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(36).padStart(2, '0')).join('');
  const entry = {
    id: 'e' + Date.now().toString(36) + rnd,
    date: form.date.value, time: form.time.value,
    name: form.name.value.trim().slice(0, 120), department: chosenDept().slice(0, 80),
    category, priority, request: form.request.value.trim().slice(0, 4000),
    signature: signaturePNG(), photo: photoData,
    device: String(navigator.platform || 'web').slice(0, 120), created: new Date().toISOString()
  };

  const btn = $('#btn-submit'), label = btn.innerHTML;
  btn.disabled = true; btn.innerHTML = '<span>Saving…</span>';
  try {
    const ticket = await KSL.createJob(entry);
    remember(entry.id);
    loadRows();
    buzz([18, 40, 18]); celebrate();
    toast(`Saved · ${ticket}`);
    resetForm();
  } catch (err) {
    // The form is deliberately left as it is so nothing typed is lost.
    toast('Not saved: ' + KSL.why(err) + ' — try again.', 'err', 6000);
  } finally {
    btn.disabled = false; btn.innerHTML = label;
  }
});

$('#btn-reset').addEventListener('click', () => { resetForm(); toast('Form cleared.'); });

function resetForm() {
  form.reset();
  $('#vendor-wrap').classList.add('hidden');
  strokes = []; redrawPad();
  photoData = ''; $('#photo-wrap').classList.replace('flex', 'hidden');
  category = ''; $$('#cat-group .chip').forEach(c => c.classList.remove('is-on'));
  priority = 'Medium';
  $$('#pri-group button').forEach(b => b.classList.toggle('is-on', b.dataset.pri === 'Medium'));
  $('#char-count').textContent = '0';
  $$('.input').forEach(i => markBad(i, false));
  stampNow();
  showTicket();
  updateProgress();
}


/* ── images on demand ──────────────────────────────────────────────────
   A job arrives without its pictures so an update stays small, and the
   pictures are fetched separately. They are kept in a cache keyed by entry id
   rather than written onto the row objects: every update replaces those
   objects, so anything held on them alone would disappear on the next one. */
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
   The log only grows, so it is drawn one page at a time — a phone is
   never asked to lay out hundreds of cards, and only the cards on screen ask
   for their pictures. The page is a slice of whatever the filters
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
  if (KSL.needsMedia(r)) {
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
    ${r.resolution || r.fixPhoto ? `
    <div class="mt-3">
      <p class="mb-1 text-[11px] uppercase tracking-wider text-muted">What IT did</p>
      ${r.resolution ? `<p class="whitespace-pre-wrap rounded-xl border p-3 text-[13px] leading-relaxed" style="border-color:color-mix(in srgb, var(--c-aqua) 40%, transparent)">${esc(r.resolution)}</p>` : ''}
      ${r.fixPhoto ? `<img src="${r.fixPhoto}" alt="picture from IT" class="mt-2 w-full rounded-xl border border-line object-cover" />` : ''}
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

/* ── export (the requests filed from this phone) ───────────────────── */
$('#btn-export').addEventListener('click', () => {
  if (!rows.length) return toast('Nothing to export.', 'err');
  const cols = ['ticket', 'date', 'time', 'name', 'department', 'category', 'priority', 'status', 'request', 'resolution', 'created'];
  const head = cols.concat(['timeline']);
  const csv = [head.join(',')].concat(rows.map(r => cols.map(c => r[c])
    .concat([events(r).map(([k, t]) => `${k} ${stamp(t)}`).join(' > ')])
    .map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))).join('\r\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `ksl-logbook-${isoOf(new Date())}.csv`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('Exported CSV.');
});

/* ── the brand ─────────────────────────────────────────────────────────
   The logo and the name are set on the admin page and kept in the database,
   so this page just asks what to wear. A failure here is silent: the app has
   its own badge, and a missing logo must never cost anyone the form. */
async function loadBrand() {
  try {
    const s = await KSL.getSettings();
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
applyLang();
fitPad();
stampNow();
$('#net-state').textContent = navigator.onLine ? 'online' : 'offline';
show('new');
updateProgress();
loadBrand();
loadRows();
})();
