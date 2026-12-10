/* ══════════════════════════════════════════════════════════════════════
   KSL IT Service Request Form — the data layer
   Every page talks to Firebase through this file and nothing else, so the
   shape of a job is decided in one place.

   Firestore holds:
     jobs/{id}        one request: who, what, and the work clock
     media/{id}       its signature and photo, fetched only when shown
     fixes/{id}       the picture IT added when finishing, if any
     counters/{day}   the last ticket number handed out that day
     config/settings  the logo and name in the header
     config/staff     { admins: [emails], it: [emails] }

   Who may do what is enforced by firestore.rules on Google's side, not by
   this file: anyone may file a job and read back a recent one by its id;
   only signed-in staff may list jobs or move their clock; only admins may
   edit or delete.

   Apps Script is still used for one thing — sending the push alert — so
   the Firebase service account never has to live in a web page.
   ════════════════════════════════════════════════════════════════════ */
(() => {
'use strict';

/* The Apps Script web app. It only sends push alerts now. */
const NOTIFY_URL = 'https://script.google.com/macros/s/AKfycbxPV4MGVgnW8637PxZqOxkA14TJKuD3UFisIgZqHxqwZAdLOojmzTNtIVF7cBPaW3VRsA/exec';

if (!firebase.apps.length) firebase.initializeApp(self.FIREBASE_CONFIG);
/* ── theme: dark (the default), light, pink or matrix ─────────────────
   Remembered on this phone, and every page reads the same choice: a mode
   someone picks stays until they pick another. With none saved it is dark.
   The first paint happens in each page's <head>. */
const THEMES = ['light', 'dark', 'pink', 'matrix'];
const COLOURS = ['pink', 'matrix'];          // the colour modes, each with its own button
const THEME_BAR = { light: '#0b2545', dark: '#010409', pink: '#000000', matrix: '#000000' };
function savedTheme() {
  let t = '';
  try { t = localStorage.getItem('ksl-theme') || ''; } catch (ignore) {}
  if (t === 'yellow') t = 'matrix';            // yellow mode became matrix mode
  return THEMES.includes(t) ? t : 'dark';
}
const getTheme = savedTheme;
function paintTheme(t) {
  const el = document.documentElement;
  THEMES.forEach(x => { if (x !== 'light') el.classList.toggle(x, t === x); });
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = THEME_BAR[t];
  codeRain(t === 'matrix');
}

/* Matrix mode's falling green code: one canvas behind the page, drawn about
   18 times a second, paused while the page is hidden, and still (one frame)
   for anyone whose phone asks for less motion. */
let rain = null;
function codeRain(on) {
  if (!on) { if (rain) { cancelAnimationFrame(rain.raf); rain.cv.remove(); rain = null; } return; }
  if (rain) return;
  const start = () => {
    if (rain || !document.documentElement.classList.contains('matrix')) return;
    const cv = document.createElement('canvas');
    cv.id = 'matrix-rain'; cv.setAttribute('aria-hidden', 'true');
    document.body.prepend(cv);
    const ctx = cv.getContext('2d');
    const glyphs = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789KSL<>/=+*';
    const size = 16;
    let cols = [], w = 0, h = 0;
    const fit = () => {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      w = innerWidth; h = innerHeight;
      cv.width = w * dpr; cv.height = h * dpr; cv.style.width = w + 'px'; cv.style.height = h + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Array.from({ length: Math.ceil(w / size) }, () => (Math.random() * 1.3 - .3) * h / size);
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
    };
    const frame = () => {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.08)'; ctx.fillRect(0, 0, w, h);
      ctx.font = size + 'px "IBM Plex Mono", monospace';
      cols.forEach((y, i) => {
        const ch = glyphs[(Math.random() * glyphs.length) | 0];
        ctx.fillStyle = Math.random() < .04 ? '#d4ffe0' : '#00ff41';
        ctx.fillText(ch, i * size, y * size);
        cols[i] = (y * size > h && Math.random() > .975) ? 0 : y + 1;
      });
    };
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    rain = { cv, raf: 0 };
    fit(); addEventListener('resize', fit);
    if (still) { for (let i = 0; i < 60; i++) frame(); return; }
    let last = 0;
    const loop = ts => {
      if (!rain) return;
      rain.raf = requestAnimationFrame(loop);
      if (document.hidden || ts - last < 55) return;
      last = ts; frame();
    };
    rain.raf = requestAnimationFrame(loop);
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
}
function setTheme(t) {
  if (!THEMES.includes(t)) t = 'dark';
  paintTheme(t);
  try { localStorage.setItem('ksl-theme', t); } catch (ignore) {}
  return t;
}
/* A colour mode is its own switch: on, it remembers whether the page was
   light or dark, and off, it goes back to that. Light/dark leaves it. */
function baseTheme() {
  let b = '';
  try { b = localStorage.getItem('ksl-theme-base') || ''; } catch (ignore) {}
  return b === 'light' ? 'light' : 'dark';
}
function toggleColour(c) {
  const t = savedTheme();
  if (t === c) return setTheme(baseTheme());
  if (!COLOURS.includes(t)) { try { localStorage.setItem('ksl-theme-base', t); } catch (ignore) {} }
  return setTheme(c);
}
const togglePink = () => toggleColour('pink');
const toggleDark = () => setTheme(savedTheme() === 'dark' ? 'light' : 'dark');

/* The colour buttons (data-colour="pink" / "matrix") and light/dark, on
   whichever page has them. */
function bindThemeButtons() {
  const colourBtns = [...document.querySelectorAll('[data-colour]')];
  const dark = document.getElementById('btn-theme');
  const paint = () => colourBtns.forEach(b => b.setAttribute('aria-pressed', String(getTheme() === b.dataset.colour)));
  colourBtns.forEach(b => b.addEventListener('click', () => { toggleColour(b.dataset.colour); paint(); }));
  if (dark) dark.addEventListener('click', () => { toggleDark(); paint(); });
  paint();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindThemeButtons);
else bindThemeButtons();
paintTheme(getTheme());

const db = firebase.firestore();
const FV = firebase.firestore.FieldValue;
const auth = firebase.auth ? firebase.auth() : null;
if (self.FIREBASE_EMULATOR) {              // local testing only; never set on the real site
  db.useEmulator('127.0.0.1', 8080);
  if (auth) auth.useEmulator('http://127.0.0.1:9099', { disableWarnings: true });
}

const pad = n => String(n).padStart(2, '0');
const isoOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayKey = d => isoOf(d).replace(/-/g, '');
const hhmm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const OPEN = ['Open', 'In Progress', 'On Hold'];

function humanDur(ms) {
  const mins = Math.max(0, Math.round(ms / 60000));
  if (mins < 1) return 'under a minute';
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}

/* ── one job, as the pages expect it ───────────────────────────────────
   Firestore cannot keep an array inside an array, so each hold is stored as
   { p: paused, r: resumed, f: 'finished' when the job was closed while held }
   and handed to the pages as [p, r, f]. */
function rowOf(doc) {
  const d = doc.data() || {};
  const created = d.createdAt && d.createdAt.toDate ? d.createdAt.toDate() : null;
  return {
    id: doc.id,
    ticket: d.ticket || '', date: d.date || '', time: d.time || '',
    name: d.name || '', department: d.department || '', category: d.category || '',
    priority: d.priority || 'Medium', request: d.request || '', status: d.status || 'Open',
    hasSignature: !!d.hasSignature, hasPhoto: !!d.hasPhoto, hasFixPhoto: !!d.hasFixPhoto,
    device: d.device || '',
    created: d.created || (created ? created.toISOString() : ''),
    createdMs: created ? created.getTime() : Date.parse(d.created || '') || 0,
    timeOut: d.timeOut || '', timeReturned: d.timeReturned || '', duration: d.duration || '',
    startedAt: d.startedAt || '', finishedAt: d.finishedAt || '', resolution: d.resolution || '',
    pausedAt: d.pausedAt || '', heldMs: Number(d.heldMs || 0),
    holds: (Array.isArray(d.holds) ? d.holds : []).map(h => [h.p || '', h.r || '', h.f || '']),
    signature: '', photo: '', fixPhoto: ''
  };
}
const holdsOut = list => list.map(h => ({ p: h[0] || '', r: h[1] || '', f: h[2] || '' }));
const newestFirst = (a, b) => (b.createdMs - a.createdMs) || String(b.ticket).localeCompare(String(a.ticket));

/* ── reading the queue (staff only) ────────────────────────────────────
   Two live queries, merged: every job still open, however old, and every
   job filed within the last `days` (0 = all of them). A phone only ever
   downloads what changed since it last looked, so this stays cheap. */
function watchJobs(days, onRows, onError) {
  const open = new Map(), recent = new Map();
  let ready = 0;
  const emit = () => {
    if (ready < 2) return;
    const all = new Map(recent);
    open.forEach((v, k) => all.set(k, v));
    onRows([...all.values()].sort(newestFirst));
  };
  const into = (map, first) => snap => {
    map.clear();
    snap.forEach(doc => map.set(doc.id, rowOf(doc)));
    if (first.done !== true) { first.done = true; ready++; }
    emit();
  };
  const fail = err => onError && onError(err);
  const a = {}, b = {};
  const stopA = db.collection('jobs').where('status', 'in', OPEN).onSnapshot(into(open, a), fail);
  let q = db.collection('jobs');
  if (days) q = q.where('createdAt', '>=', firebase.firestore.Timestamp.fromMillis(Date.now() - days * 86400000));
  const stopB = q.orderBy('createdAt', 'desc').onSnapshot(into(recent, b), fail);
  return () => { stopA(); stopB(); };
}

/* ── departments ───────────────────────────────────────────────────────
   Reports group departments: a short or differently-typed name counts with
   its department, and every vendor ("Vendor · <company>") counts as Vendor. */
const DEPARTMENTS = ['IT', 'Finance', 'F&B', 'Sales', 'Kitchen', 'Marketing', 'Reservation',
                     'Front Office', 'Housekeeping', 'Security', 'Onsen Spa', 'HR', 'Maintenance', 'Receiving'];
const DEPT_ALIAS  = { hsk: 'Housekeeping', 'house keeping': 'Housekeeping' };
/* A company name typed in as the department (from before the Vendor
   choice existed) is a vendor: "Impact Arrow Solution Sdn Bhd". */
const isCompany = t => /\b(sdn\.?\s*bhd|bhd|berhad|plt|enterprise)\.?$/i.test(t);
function deptGroup(d) {
  const t = String(d || '').trim();
  if (/^vendor\b/i.test(t) || isCompany(t)) return 'Vendor';
  const k = t.toLowerCase();
  return DEPT_ALIAS[k] || DEPARTMENTS.find(x => x.toLowerCase() === k) || t;
}
/* The name a job should be stored under: Hsk → Housekeeping, and a bare
   company name → "Vendor · <company>". Vendors already tagged stay as typed. */
function tidyDept(d) {
  const t = String(d || '').trim();
  if (!t || /^vendor\b/i.test(t)) return t;
  if (isCompany(t)) return 'Vendor · ' + t;
  return deptGroup(t);
}

/* ── every job once, however old (admins) ─────────────────────────────── */
async function allJobs() {
  const snap = await db.collection('jobs').get();
  return snap.docs.map(rowOf);
}

/* Give each job the department name it is grouped under (Hsk → Housekeeping).
   Vendors keep their company name. `changes` is [{id, to}]. */
async function renameDepartments(changes) {
  for (let i = 0; i < changes.length; i += 400) {
    const batch = db.batch();
    changes.slice(i, i + 400).forEach(c => batch.update(db.collection('jobs').doc(c.id), { department: c.to }));
    await batch.commit();
  }
  return changes.length;
}

/* ── reading one job by id (anyone, while it is recent) ────────────────── */
function watchJob(id, onRow, onError) {
  return db.collection('jobs').doc(id).onSnapshot(
    doc => onRow(doc.exists ? rowOf(doc) : null),
    err => onError && onError(err));
}

/* The pictures of a job: the staff's signature and photo (media/{id}), and
   the picture IT added when finishing (fixes/{id}). Given the row, only the
   ones it says exist are asked for. */
async function getMedia(id, r) {
  const wantMedia = !r || r.hasSignature || r.hasPhoto;
  const wantFix = !!(r && r.hasFixPhoto);
  const [m, f] = await Promise.all([
    wantMedia ? db.collection('media').doc(id).get() : null,
    wantFix ? db.collection('fixes').doc(id).get() : null
  ]);
  const d = m && m.exists ? m.data() : {};
  return { signature: d.signature || '', photo: d.photo || '',
           fixPhoto: f && f.exists ? f.data().photo || '' : '' };
}
/** True while a row says it has pictures that are not loaded yet. */
function needsMedia(r) {
  return ((r.hasSignature || r.hasPhoto) && !r.signature && !r.photo)
      || (r.hasFixPhoto && !r.fixPhoto);
}

/* A picture from the camera, made small enough to keep: about 45 KB. */
function shrinkPhoto(file, maxChars = 45000) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(img.src);
      const steps = [[900, .7], [760, .62], [640, .55], [520, .5], [420, .45], [340, .4]];
      let out = '';
      for (const [max, q] of steps) {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        out = c.toDataURL('image/jpeg', q);
        if (out.length <= maxChars) break;
      }
      resolve(out);
    };
    img.onerror = () => reject(new Error('That file is not a picture'));
    img.src = URL.createObjectURL(file);
  });
}

/* ── filing a job ──────────────────────────────────────────────────────
   The ticket number is handed out inside the same transaction that writes
   the job, so two phones filing at the same moment never get the same one. */
async function peekTicket() {
  const day = dayKey(new Date());
  try {
    const c = await db.collection('counters').doc(day).get();
    return `LOG-${day}-${pad3((c.exists ? c.data().n : 0) + 1)}`;
  } catch (ignore) { return `LOG-${day}-…`; }
}
const pad3 = n => String(n).padStart(3, '0');

async function createJob(entry) {
  const day = dayKey(new Date());
  const cRef = db.collection('counters').doc(day);
  const jRef = db.collection('jobs').doc(entry.id);
  const mRef = db.collection('media').doc(entry.id);
  const ticket = await db.runTransaction(async t => {
    const c = await t.get(cRef);
    const n = (c.exists ? Number(c.data().n) || 0 : 0) + 1;
    const ticket = `LOG-${day}-${pad3(n)}`;
    t.set(cRef, { n });
    t.set(jRef, {
      ticket, date: entry.date, time: entry.time,
      name: entry.name, department: entry.department, category: entry.category,
      priority: entry.priority, request: entry.request, status: 'Open',
      hasSignature: !!entry.signature, hasPhoto: !!entry.photo,
      device: entry.device || 'web', created: entry.created,
      createdAt: FV.serverTimestamp()
    });
    if (entry.signature || entry.photo) {
      t.set(mRef, { signature: entry.signature || '', photo: entry.photo || '', createdAt: FV.serverTimestamp() });
    }
    return ticket;
  });
  notifyNew(entry.id);
  return ticket;
}

/* Ask the script to ring the staff phones. It reads the job back from
   Firestore itself, so this call cannot be used to send anything made up. */
function notifyNew(id) {
  fetch(NOTIFY_URL, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'notifyJob', id })
  }).catch(() => {});                        // a missed alert must never cost the entry
}

/* ── the work clock (IT) ───────────────────────────────────────────────
   Each step reads the job first and refuses a move that makes no sense, so
   two people pressing at once cannot, say, finish a job twice. */
function step(id, fn, also) {
  const ref = db.collection('jobs').doc(id);
  return db.runTransaction(async t => {
    const doc = await t.get(ref);
    if (!doc.exists) throw new Error('This job no longer exists');
    const patch = fn(rowOf(doc), new Date());
    t.update(ref, patch);
    if (also) also(t, patch);
    return patch;
  });
}

const start = id => step(id, (r, now) => {
  if (r.finishedAt) throw new Error('This job is already finished');
  if (r.startedAt) throw new Error('This job is already started');
  return { status: 'In Progress', startedAt: now.toISOString(), timeOut: hhmm(now) };
});

const pause = id => step(id, (r, now) => {
  if (r.finishedAt) throw new Error('This job is already finished');
  if (!r.startedAt) throw new Error('Press Start before holding this job');
  if (r.pausedAt) throw new Error('This job is already on hold');
  return { status: 'On Hold', pausedAt: now.toISOString(), holds: holdsOut(r.holds.concat([[now.toISOString(), '', '']])) };
});

/* Close the open hold. A hold made before the log existed has no entry, so
   one is made from pausedAt. */
function closeHold(r, now, finished) {
  const list = r.holds.map(h => h.slice());
  const last = list[list.length - 1];
  if (last && !last[1]) { last[1] = now.toISOString(); if (finished) last[2] = 'finished'; }
  else list.push([r.pausedAt, now.toISOString(), finished ? 'finished' : '']);
  return list;
}

const resume = id => step(id, (r, now) => {
  if (r.finishedAt) throw new Error('This job is already finished');
  if (!r.pausedAt) throw new Error('This job is not on hold');
  const held = r.heldMs + (now.getTime() - Date.parse(r.pausedAt));
  return { status: 'In Progress', pausedAt: '', heldMs: held, holds: holdsOut(closeHold(r, now, false)) };
});

/* Finish, with an optional note and an optional picture of the fix. The
   picture is written in the same step, so a job is never left half-finished. */
const finish = (id, note, photo) => step(id, (r, now) => {
  if (r.finishedAt) throw new Error('This job is already finished');
  if (!r.startedAt) throw new Error('Press Start before finishing this job');
  let held = r.heldMs, holds = r.holds;
  if (r.pausedAt) {                          // finished from hold: it was never resumed
    held += now.getTime() - Date.parse(r.pausedAt);
    holds = closeHold(r, now, true);
  }
  const worked = Math.max(0, now.getTime() - Date.parse(r.startedAt) - held);
  const patch = {
    status: 'Resolved', finishedAt: now.toISOString(), timeReturned: hhmm(now),
    duration: humanDur(worked), pausedAt: '', heldMs: held, holds: holdsOut(holds)
  };
  const text = String(note == null ? '' : note).trim().slice(0, 2000);
  if (text) patch.resolution = text;
  if (photo) patch.hasFixPhoto = true;
  return patch;
}, photo ? t => t.set(db.collection('fixes').doc(id), { photo, createdAt: FV.serverTimestamp() }) : null);

/* ── one request in full ───────────────────────────────────────────────
   The details window every page opens when a request is tapped: who, what,
   when each step happened, what IT did, and every picture. `buttons` is
   extra HTML for the page's own actions (Edit, Delete, Share, Print). */
const escH = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const D_ST = { 'Open': 'st-open', 'In Progress': 'st-in-progress', 'On Hold': 'st-hold', 'Resolved': 'st-resolved' };
const D_PRI = { Low: 'var(--c-aqua)', Medium: 'var(--c-blue)', High: 'var(--c-orange)', Critical: 'var(--c-red)' };
const stampOf = iso => {
  const d = new Date(iso);
  return !iso || isNaN(d) ? '—' : d.toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
  });
};
function eventsOf(r) {
  const ev = [];
  if (r.created) ev.push(['Filed', r.created, 'var(--c-blue)']);
  if (r.startedAt) ev.push(['Started', r.startedAt, 'var(--c-orange)']);
  const log = Array.isArray(r.holds) ? r.holds : [];
  log.forEach(h => {
    if (h[0]) ev.push(['Paused', h[0], 'var(--c-yellow)']);
    if (h[1] && !h[2]) ev.push(['Resumed', h[1], 'var(--c-orange)']);
  });
  if (r.pausedAt && !log.some(h => !h[1])) ev.push(['Paused', r.pausedAt, 'var(--c-yellow)']);
  if (r.finishedAt) ev.push(['Finished', r.finishedAt, 'var(--c-aqua)']);
  return ev;
}
/* Start / Hold / Resume / Finish, for the top of the details window on the
   IT Desk and Admin: the same steps as the buttons on the card. */
const D_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor" class="inline-block h-[12px] w-[12px] align-[-1px]"><path d="M8 5.2v13.6L19 12z"/></svg>';
const D_PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor" class="inline-block h-[12px] w-[12px] align-[-1px]"><path d="M7 5h3.4v14H7zM13.6 5H17v14h-3.4z"/></svg>';
const D_TICK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" class="inline-block h-[14px] w-[14px] align-[-2px]"><path d="M4 13.5 9.8 19.5 20 5"/></svg>';
function clockButtons(r) {
  const done = !!(r.finishedAt || r.status === 'Resolved');
  if (done) return `<p class="text-[13px] font-semibold" style="color:var(--c-aqua)">${D_TICK} Finished${r.finishedAt ? ' ' + escH(stampOf(r.finishedAt)) : ''}</p>`;
  const big = 'flex-1 justify-center !py-2.5 !text-[14px]';
  const fin = `<button data-act="c-finish" class="btn-primary ${big}">Finish ${D_TICK}</button>`;
  if (!r.startedAt) return `<button data-act="c-start" class="btn-primary ${big}">Start ${D_PLAY}</button>`;
  if (r.pausedAt) return `<button data-act="c-resume" class="chip chip-ghost ${big}">Resume ${D_PLAY}</button>${fin}`;
  return `<button data-act="c-pause" class="chip chip-ghost ${big}">Hold ${D_PAUSE}</button>${fin}`;
}

/* How long each part took: waiting for IT, working, on hold, and the whole
   time from Start to Finish. Hold time is never counted as work. */
function timesOf(r) {
  const out = [], ms = t => Date.parse(t || '') || 0;
  const filed = r.createdMs || ms(r.created), start = ms(r.startedAt), end = ms(r.finishedAt) || Date.now();
  if (filed && start >= filed) out.push(['Waited for IT', humanDur(start - filed)]);
  if (!start) { if (filed) out.push(['Waiting for IT', humanDur(Date.now() - filed) + ' so far']); return out; }
  const held = Number(r.heldMs || 0) + (r.pausedAt && !r.finishedAt ? Date.now() - ms(r.pausedAt) : 0);
  out.push(['Time worked', r.finishedAt && r.duration ? r.duration : humanDur(Math.max(0, end - start - held))]);
  if (held >= 60000) out.push(['On hold', humanDur(held)]);
  out.push([r.finishedAt ? 'Start to finish' : 'Started', r.finishedAt ? humanDur(end - start) : humanDur(end - start) + ' ago']);
  return out;
}

function detailHTML(r, buttons = '', withClock = false) {
  const e = escH, pc = D_PRI[r.priority] || 'var(--accent)';
  const label = t => `<p class="mb-1 text-[11px] uppercase tracking-wider text-muted">${t}</p>`;
  const facts = [
    ['Name', r.name], ['Department', r.department], ['Category', r.category], ['Priority', r.priority],
    ['Status', r.status], ['Date', `${r.date} ${r.time}`],
    ...timesOf(r),
    r.device ? ['Sent from', r.device] : null
  ].filter(f => f && String(f[1] || '').trim());
  return `
    <div class="mb-4 flex items-start justify-between gap-3">
      <div class="min-w-0">
        <p class="font-mono text-[11px] font-semibold text-neon">${e(r.ticket)}</p>
        <h3 class="mt-1 font-display text-xl font-bold">${e(r.name)}</h3>
        <p class="text-[12px] text-muted">${e(r.department)} · ${e(r.date)} ${e(r.time)}</p>
      </div>
      <button data-act="close" class="icon-btn" aria-label="Close">✕</button>
    </div>
    <div class="mb-4 flex flex-wrap gap-2">
      <span class="pill ${D_ST[r.status] || 'st-open'}"><span class="pill-dot"></span>${e(r.status)}</span>
      ${r.category ? `<span class="chip">${e(r.category)}</span>` : ''}
      <span class="chip" style="border-color:${pc};color:${pc}">${e(r.priority)}</span>
    </div>
    ${withClock ? `<div class="detail-clock mb-4 flex gap-2">${clockButtons(r)}</div>` : ''}
    ${label('Request')}
    <p class="whitespace-pre-wrap rounded-xl border border-line bg-panel/60 p-3 text-[13px] leading-relaxed">${e(r.request)}</p>
    <dl class="detail-facts mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-xl border border-line bg-panel/60 p-3 text-[13px]">
      ${facts.map(([k, v]) => `<dt class="text-muted">${k}</dt><dd class="min-w-0 break-words font-medium">${e(v)}</dd>`).join('')}
    </dl>
    <div class="mt-3">${label('Timeline')}
      <ol class="space-y-1 rounded-xl border border-line bg-panel/60 p-3 text-[13px]">
        ${eventsOf(r).map(([k, t, c]) => `<li class="flex justify-between gap-3"><span style="color:${c}">${k}</span><span class="font-mono font-semibold">${e(stampOf(t))}</span></li>`).join('')}
        ${r.startedAt ? '' : '<li class="text-muted">Not started by IT yet</li>'}
      </ol>
    </div>
    ${r.resolution || r.fixPhoto ? `
    <div class="mt-3">${label('What IT did')}
      ${r.resolution ? `<p class="whitespace-pre-wrap rounded-xl border p-3 text-[13px] leading-relaxed" style="border-color:color-mix(in srgb, var(--c-aqua) 40%, transparent)">${e(r.resolution)}</p>` : ''}
      ${r.fixPhoto ? `<img src="${r.fixPhoto}" alt="picture from IT" class="detail-pic mt-2 rounded-xl border border-line" />` : ''}
    </div>` : ''}
    ${r.photo ? `<div class="mt-3">${label('Photo')}<img src="${r.photo}" alt="attached photo" class="detail-pic rounded-xl border border-line" /></div>` : ''}
    ${r.signature ? `<div class="mt-3">${label('Signature')}<img src="${r.signature}" alt="signature" class="detail-sig rounded-xl border border-line" /></div>` : ''}
    ${(r.hasSignature || r.hasPhoto || r.hasFixPhoto) && !r.signature && !r.photo && !r.fixPhoto
      ? '<p class="mt-3 text-[12px] text-muted">The pictures could not be loaded.</p>' : ''}
    ${buttons ? `<div class="mt-5 flex flex-wrap gap-2">${buttons}</div>` : ''}`;
}

/* ── admin ─────────────────────────────────────────────────────────── */
const updateJob = (id, patch) => db.collection('jobs').doc(id).update(patch);

/* Removes the job and only the pictures it has, so a delete never touches a
   collection it does not need (and still works under rules published before
   IT pictures existed). Given only an id, it clears both picture stores. */
function deleteJob(id, r) {
  const b = db.batch();
  b.delete(db.collection('jobs').doc(id));
  if (!r || r.hasSignature || r.hasPhoto) b.delete(db.collection('media').doc(id));
  if (!r || r.hasFixPhoto) b.delete(db.collection('fixes').doc(id));
  return b.commit();
}

async function getSettings() {
  try {
    const doc = await db.collection('config').doc('settings').get();
    return Object.assign({ logo: '', appName: '', logoPos: 'left' }, doc.exists ? doc.data() : {});
  } catch (ignore) { return { logo: '', appName: '', logoPos: 'left' }; }
}
async function saveSettings(s) {
  const clean = { logo: s.logo || '', appName: s.appName || '', logoPos: s.logoPos === 'center' ? 'center' : 'left' };
  await db.collection('config').doc('settings').set(clean);
  return clean;
}

async function getStaff() {
  const doc = await db.collection('config').doc('staff').get();
  const d = doc.exists ? doc.data() : {};
  return { admins: (d.admins || []).map(lower), it: (d.it || []).map(lower) };
}
const lower = s => String(s || '').trim().toLowerCase();
const saveStaff = s => db.collection('config').doc('staff').set({
  admins: [...new Set(s.admins.map(lower).filter(Boolean))],
  it: [...new Set(s.it.map(lower).filter(Boolean))]
});

/* ── signing in (IT Desk and Admin) ────────────────────────────────────
   Google sign-in, remembered on the phone until someone signs out. The
   staff list decides what the account may do; an account not on it sees
   nothing at all, because the database refuses it too. */
async function roleOf(user) {
  if (!user || !user.email) return '';
  try {
    const s = await getStaff();
    const e = lower(user.email);
    return s.admins.includes(e) ? 'admin' : s.it.includes(e) ? 'it' : '';
  } catch (ignore) { return ''; }             // not on the list: the rules refuse the read
}

async function signIn() {
  const p = new firebase.auth.GoogleAuthProvider();
  p.setCustomParameters({ prompt: 'select_account' });
  try { await auth.signInWithPopup(p); }
  catch (err) {
    if (/popup-blocked|operation-not-supported|web-storage-unsupported/.test(err.code || '')) return auth.signInWithRedirect(p);
    if (/popup-closed|cancelled-popup/.test(err.code || '')) return;
    throw err;
  }
}
const signOut = () => auth.signOut();

/**
 * Hold the page behind the #gate overlay until someone with the right role
 * is signed in. `need` is 'it' (IT or admin) or 'admin'.
 */
function gate(need, onReady) {
  const g = document.getElementById('gate');
  const msg = document.getElementById('gate-msg');
  const btnIn = document.getElementById('gate-signin');
  const btnSwitch = document.getElementById('gate-switch');
  let started = false;

  btnIn.addEventListener('click', async () => {
    btnIn.disabled = true; msg.textContent = 'Opening Google sign-in…';
    try { await signIn(); }
    catch (err) { msg.textContent = 'Sign-in failed: ' + (err.message || err.code); }
    finally { btnIn.disabled = false; }
  });
  btnSwitch.addEventListener('click', async () => { await signOut(); });

  auth.getRedirectResult().catch(err => { msg.textContent = 'Sign-in failed: ' + (err.message || err.code); });

  auth.onAuthStateChanged(async user => {
    if (started && !user) return location.reload();   // signed out from the header
    if (!user) {
      g.style.display = '';
      msg.textContent = 'Sign in with the Google account the admin added to the staff list.';
      btnIn.hidden = false; btnSwitch.hidden = true;
      return;
    }
    msg.textContent = 'Checking ' + user.email + '…';
    btnIn.hidden = true;
    const role = await roleOf(user);
    if (!role || (need === 'admin' && role !== 'admin')) {
      g.style.display = '';
      msg.textContent = need === 'admin' && role
        ? `${user.email} is IT staff, not an admin. Ask an admin to change that, or use the IT Desk.`
        : `${user.email} is not on the staff list. Ask an admin to add it on the Admin page.`;
      btnSwitch.hidden = false;
      return;
    }
    started = true;
    g.style.display = 'none';
    onReady(user, role);
  });
}

/* Push-alert settings live in Apps Script; each call proves who is asking
   with a fresh Firebase sign-in token, which the script checks with Google. */
async function callScript(payload) {
  const user = auth && auth.currentUser;
  const idToken = user ? await user.getIdToken() : '';
  const res = await fetch(NOTIFY_URL, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(Object.assign({ idToken }, payload)), redirect: 'follow'
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { throw new Error('Unexpected reply from Apps Script'); }
  if (!data.ok) throw new Error(data.error || 'Rejected');
  return data;
}

/** A plain-language reason for a Firebase error. */
function why(err) {
  const c = (err && err.code) || '';
  if (/permission-denied/.test(c)) return 'not allowed — check you are signed in with a staff account';
  if (/unavailable/.test(c)) return 'no connection to the database';
  if (/failed-precondition/.test(c)) return 'the database is not set up yet';
  return (err && err.message) || String(err);
}

window.KSL = {
  db, auth, isoOf, dayKey, humanDur,
  getTheme, setTheme, togglePink, toggleColour, toggleDark,
  DEPARTMENTS, deptGroup, tidyDept, allJobs, renameDepartments,
  watchJobs, watchJob, getMedia, detailHTML, stamp: stampOf, needsMedia, shrinkPhoto, peekTicket, createJob,
  start, pause, resume, finish, updateJob, deleteJob,
  getSettings, saveSettings, getStaff, saveStaff,
  gate, signOut, callScript, why
};
})();
