/* ══════════════════════════════════════════════════════════════════════
   KSL IT Service Request Form — admin console
   Only admins get past the gate, and the database refuses everyone else
   too. This is the one page where a job can be edited or deleted, the
   staff list changed, or the app rebranded.
   ════════════════════════════════════════════════════════════════════ */
(() => {
'use strict';

const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const { DEPARTMENTS, deptGroup } = KSL;
const CATEGORIES  = ['Hardware', 'Software', 'System', 'Network', 'Access', 'Maintenance', 'Other'];
const PRIORITIES  = ['Low', 'Medium', 'High', 'Critical'];
const STATUSES    = ['Open', 'In Progress', 'On Hold', 'Resolved'];
const PRI_COLOR   = { Low: 'var(--c-aqua)', Medium: 'var(--c-blue)', High: 'var(--c-orange)', Critical: 'var(--c-red)' };
const ST_CLASS    = { 'Open': 'st-open', 'In Progress': 'st-in-progress', 'On Hold': 'st-hold', 'Resolved': 'st-resolved' };

let rows = [], me = '';

/* Drawn marks rather than emoji: they take the surrounding colour and stay
   crisp at any size, and every platform renders them identically. */
const TICK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" class="inline-block h-[14px] w-[14px] align-[-2px]"><path d="M4 13.5 9.8 19.5 20 5"/></svg>';
const CLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" class="inline-block h-[13px] w-[13px] align-[-2px]"><circle cx="12" cy="12" r="9"/><path d="M12 7v5.4l3.3 2"/></svg>';

/** The IT Desk keeps the clock; this only formats it. */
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

/* ── toast ─────────────────────────────────────────────────────────── */
function toast(msg, kind = 'ok', ms = 3200) {
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.innerHTML = `<span>${kind === 'ok' ? '✅' : '⚠️'}</span><span>${esc(msg)}</span>`;
  $('#toast-wrap').append(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 240); }, ms);
}

/* ── load + render ─────────────────────────────────────────────────────
   Live: every open job, plus everything filed in the chosen period. */
let stopWatch = null;
function load() {
  if (stopWatch) stopWatch();
  const days = +$('#f-period').value;
  $('#state').textContent = 'Loading…';
  stopWatch = KSL.watchJobs(days, list => {
    rows = list;
    $('#count').textContent = rows.length;
    $('#s-total-foot').textContent = days ? `last ${days} days + open jobs` : 'all time';
    $('#state').textContent = `${rows.length} jobs`;
    const keep = $('#f-dept').value;
    const depts = [...new Set(rows.map(r => deptGroup(r.department)).filter(Boolean))].sort();
    $('#f-dept').innerHTML = '<option value="">All departments</option>' +
      depts.map(d => `<option${d === keep ? ' selected' : ''}>${esc(d)}</option>`).join('');
    render();
    renderStats();
  }, err => {
    $('#state').textContent = '';
    toast('Load failed: ' + KSL.why(err), 'err', 6000);
  });
}
$('#f-period').addEventListener('change', () => { page = 1; load(); });

/* ── export ────────────────────────────────────────────────────────────
   What the filters show, as a CSV that opens in Excel. The pictures stay
   in the database; the timeline is written out in words. */
/* One-time clean-up: give old jobs the department name they are grouped
   under (Hsk → Housekeeping). Looks at every job, whatever the period. */
$('#btn-tidy').addEventListener('click', async () => {
  const btn = $('#btn-tidy');
  btn.disabled = true;
  try {
    const all = await KSL.allJobs();
    const changes = all.filter(r => r.department)
      .map(r => ({ id: r.id, from: r.department, to: KSL.tidyDept(r.department) }))
      .filter(c => c.to && c.to !== c.from);
    if (!changes.length) { toast('All department names are already tidy'); return; }
    const sum = {};
    changes.forEach(c => { const k = `“${c.from}” → ${c.to}`; sum[k] = (sum[k] || 0) + 1; });
    const lines = Object.entries(sum).map(([k, n]) => `${k}  (${n} job${n > 1 ? 's' : ''})`).join('\n');
    if (!confirm(`Rename the department in ${changes.length} job(s)?\n\n${lines}`)) return;
    await KSL.renameDepartments(changes);
    toast(`Renamed ${changes.length} job(s)`);
  } catch (e) {
    toast('Could not tidy: ' + KSL.why(e), 'err', 6000);
  } finally { btn.disabled = false; }
});

$('#btn-export').addEventListener('click', () => {
  const list = visible();
  if (!list.length) return toast('Nothing to export.', 'err');
  const cols = ['ticket', 'date', 'time', 'name', 'department', 'category', 'priority', 'status',
                'request', 'resolution', 'startedAt', 'finishedAt', 'duration', 'created'];
  const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const fmt = (c, v) => /At$/.test(c) && v ? stamp(v) : v;
  const csv = [cols.concat(['timeline']).join(',')].concat(list.map(r =>
    cols.map(c => cell(fmt(c, r[c])))
      .concat([cell(events(r).map(([k, t]) => `${k} ${stamp(t)}`).join(' > '))]).join(','))).join('\r\n');
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `ksl-logbook-${isoOf(new Date())}.csv`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast(`Exported ${list.length} jobs.`);
});

/* ── export with pictures ──────────────────────────────────────────────
   One ZIP file: requests.csv (with the picture file names), every signature
   and photo as its own image file under pictures/, and report.html, which
   shows each request with its pictures and prints cleanly to PDF. It takes
   the jobs the filters show, like Export CSV. Unzip it before opening the
   report, so the report can find its pictures. */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
/** A ZIP of [name, Uint8Array] pairs, stored as they are (pictures are already compressed). */
function makeZip(files) {
  const enc = new TextEncoder(), parts = [], dir = [];
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  let offset = 0;
  for (const [name, data] of files) {
    const nm = enc.encode(name), crc = crc32(data);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x0800, true);
    head.setUint16(8, 0, true); head.setUint16(10, dosTime, true); head.setUint16(12, dosDate, true);
    head.setUint32(14, crc, true); head.setUint32(18, data.length, true); head.setUint32(22, data.length, true);
    head.setUint16(26, nm.length, true); head.setUint16(28, 0, true);
    parts.push(head, nm, data);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, 0, true); cd.setUint16(12, dosTime, true); cd.setUint16(14, dosDate, true);
    cd.setUint32(16, crc, true); cd.setUint32(20, data.length, true); cd.setUint32(24, data.length, true);
    cd.setUint16(28, nm.length, true); cd.setUint32(42, offset, true);
    dir.push(cd, nm);
    offset += 30 + nm.length + data.length;
  }
  const dirSize = dir.reduce((n, p) => n + (p.byteLength ?? p.length), 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, dirSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...dir, end], { type: 'application/zip' });
}
function dataUrlBytes(url) {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url || '');
  if (!m) return null;
  const bin = m[2] ? atob(m[3]) : decodeURIComponent(m[3]);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return { bytes: out, ext: /png/.test(m[1] || '') ? 'png' : 'jpg' };
}
const safeName = s => String(s || 'job').replace(/[^A-Za-z0-9._-]+/g, '-');

$('#btn-export-zip').addEventListener('click', async () => {
  const list = visible();
  if (!list.length) return toast('Nothing to export.', 'err');
  const btn = $('#btn-export-zip'), label = btn.textContent;
  btn.disabled = true;
  try {
    // 1. the pictures, ten jobs at a time
    const pics = new Map();
    for (let i = 0; i < list.length; i += 10) {
      btn.textContent = `Collecting pictures ${Math.min(i + 10, list.length)}/${list.length}…`;
      const part = list.slice(i, i + 10);
      const got = await Promise.all(part.map(r =>
        (r.hasSignature || r.hasPhoto || r.hasFixPhoto) ? KSL.getMedia(r.id, r).catch(() => ({})) : {}));
      part.forEach((r, k) => pics.set(r.id, got[k]));
    }
    btn.textContent = 'Making the ZIP…';
    // 2. one file per picture
    const files = [], enc = new TextEncoder(), used = new Set(), names = new Map();
    for (const r of list) {
      let base = safeName(r.ticket || r.id);
      if (used.has(base)) base += '-' + r.id.slice(-6);
      used.add(base);
      const m = pics.get(r.id) || {}, own = {};
      for (const [key, tag] of [['signature', 'signature'], ['photo', 'photo'], ['fixPhoto', 'it-photo']]) {
        const d = dataUrlBytes(m[key]);
        if (d) { own[key] = `pictures/${base}-${tag}.${d.ext}`; files.push([own[key], d.bytes]); }
      }
      names.set(r.id, own);
    }
    // 3. the spreadsheet
    const cols = ['ticket', 'date', 'time', 'name', 'department', 'category', 'priority', 'status',
                  'request', 'resolution', 'startedAt', 'finishedAt', 'duration', 'created'];
    const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const fmt = (c, v) => /At$/.test(c) && v ? stamp(v) : v;
    const csv = [cols.concat(['timeline', 'signature file', 'photo file', 'IT photo file']).join(',')].concat(list.map(r => {
      const n = names.get(r.id);
      return cols.map(c => cell(fmt(c, r[c])))
        .concat([cell(events(r).map(([k, t]) => `${k} ${stamp(t)}`).join(' > ')),
                 cell(n.signature), cell(n.photo), cell(n.fixPhoto)]).join(',');
    })).join('\r\n');
    files.unshift(['requests.csv', enc.encode('﻿' + csv)]);
    // 4. the printable report
    const row = (k, v) => v ? `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>` : '';
    const img = (src, cap) => src ? `<figure><img src="${esc(src)}" alt="${esc(cap)}"><figcaption>${esc(cap)}</figcaption></figure>` : '';
    const report = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>KSL IT Service Requests — ${esc(isoOf(new Date()))}</title>
<style>
 body{font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;color:#0f172a;margin:24px;max-width:900px}
 h1{font-size:20px;margin:0 0 4px} .sub{color:#64748b;margin:0 0 20px}
 article{border:1px solid #cbd5e1;border-radius:8px;padding:16px;margin:0 0 16px;break-inside:avoid;page-break-inside:avoid}
 h2{font-size:16px;margin:0 0 8px} h2 small{font-weight:400;color:#64748b}
 table{border-collapse:collapse;width:100%} th{text-align:left;color:#64748b;font-weight:600;width:130px;vertical-align:top;padding:3px 8px 3px 0} td{padding:3px 0;white-space:pre-wrap}
 .pics{display:flex;flex-wrap:wrap;gap:12px;margin-top:10px} figure{margin:0} figure img{max-width:260px;max-height:220px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;display:block}
 figcaption{font-size:12px;color:#64748b;margin-top:3px}
 @media print{body{margin:0} article{border-color:#999}}
</style></head><body>
<h1>KSL IT Service Requests</h1>
<p class="sub">${list.length} request(s) · exported ${esc(stamp(new Date().toISOString()))}</p>
${list.map(r => { const n = names.get(r.id); return `<article>
<h2>${esc(r.ticket)} <small>· ${esc(r.status)} · ${esc(r.priority)}</small></h2>
<table>${row('Filed', `${r.date} ${r.time}`)}${row('Name', r.name)}${row('Department', r.department)}${row('Category', r.category)}
${row('Request', r.request)}${row('What IT did', r.resolution)}${row('Timeline', events(r).map(([k, t]) => `${k} ${stamp(t)}`).join(' → '))}${row('Time spent', r.duration)}</table>
<div class="pics">${img(n.signature, 'Signature')}${img(n.photo, 'Photo from staff')}${img(n.fixPhoto, 'Picture from IT')}</div>
</article>`; }).join('\n')}
</body></html>`;
    files.splice(1, 0, ['report.html', enc.encode(report)]);
    // 5. download
    const blob = makeZip(files);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); const f = $('#f-from').value, t = $('#f-to').value;
    const span = f || t ? (f === t ? f : `${f || 'start'}-to-${t || 'now'}`) : `all-${isoOf(new Date())}`;
    a.download = `ksl-requests-with-pictures-${span}.zip`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    const n = files.length - 2;
    toast(`Exported ${list.length} jobs with ${n} picture${n === 1 ? '' : 's'}.`);
  } catch (err) {
    toast('Could not export: ' + KSL.why(err), 'err', 6000);
  } finally {
    btn.disabled = false; btn.textContent = label;
  }
});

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

/* ── dashboard ─────────────────────────────────────────────────────────
   One series per chart, so no legend is needed except on the status stack,
   where the segments are value-labelled as well. Numbers come from the
   database, so every admin sees the same figures. */
const pad = n => String(n).padStart(2, '0');
const isoOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ST_COLOR = { 'Open': 'var(--c-yellow)', 'In Progress': 'var(--c-blue)', 'On Hold': 'var(--c-orange)', 'Resolved': 'var(--c-aqua)' };

function renderStats() {
  const total = rows.length;
  const res = rows.filter(r => r.status === 'Resolved').length;
  const today = isoOf(new Date());

  $('#s-total').textContent = total;
  $('#s-open').textContent = total - res;
  $('#s-res').textContent = res;
  $('#s-today').textContent = rows.filter(r => r.date === today).length;
  $('#s-open').style.color = 'var(--c-yellow)';
  $('#s-res').style.color = 'var(--c-aqua)';
  $('#s-today').style.color = 'var(--c-blue)';
  $('#s-rate').textContent = total ? `${Math.round(res / total * 100)}% closed` : '0% closed';

  const days = [...Array(7)].map((_, i) => {
    const d = new Date(); d.setDate(d.getDate() - (6 - i));
    const iso = isoOf(d);
    return { iso, label: d.toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 3), n: rows.filter(r => r.date === iso).length };
  });
  const peak = Math.max(1, ...days.map(d => d.n));
  $('#chart-week').innerHTML = days.map((d, i) => `
    <div class="wk-col" title="${d.label} ${d.iso} · ${d.n} ${d.n === 1 ? 'entry' : 'entries'}">
      <span class="wk-val">${d.n || ''}</span>
      <div class="wk-bar" style="height:${(d.n / peak) * 100}%;animation-delay:${i * 45}ms;${d.iso === today ? 'background:var(--accent)' : ''}"></div>
      <div class="wk-axis w-full"></div>
      <span class="wk-lab">${d.label}</span>
    </div>`).join('');

  const byDept = {};
  rows.forEach(r => { const d = deptGroup(r.department); byDept[d] = (byDept[d] || 0) + 1; });
  const dRows = Object.entries(byDept).sort((a, b) => b[1] - a[1]);
  const dMax = Math.max(1, ...dRows.map(r => r[1]));
  $('#chart-dept').innerHTML = dRows.length ? dRows.map(([d, n], i) => `
    <div class="bar-row" title="${esc(d)} · ${n}">
      <span class="text-[12.5px] text-subink">${esc(d)}</span>
      <span class="font-mono text-[12.5px] font-semibold">${n}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${(n / dMax) * 100}%;animation-delay:${i * 60}ms"></div></div>
    </div>`).join('') : '<p class="text-[13px] text-muted">No data yet.</p>';

  const counts = STATUSES.map(k => ({ k, n: rows.filter(r => r.status === k).length }));
  const sum = counts.reduce((a, c) => a + c.n, 0);
  $('#chart-status').innerHTML = sum
    ? `<div class="stack">${counts.filter(c => c.n).map(c =>
        `<span style="flex:${c.n};background:${ST_COLOR[c.k]}" title="${c.k} · ${c.n} (${Math.round(c.n / sum * 100)}%)"></span>`).join('')}</div>`
    : '<p class="text-[13px] text-muted">No data yet.</p>';
  $('#legend-status').innerHTML = counts.map(c =>
    `<span class="lg-item"><span class="lg-swatch" style="background:${ST_COLOR[c.k]}"></span>${c.k} <b class="font-mono text-ink">${c.n}</b></span>`).join('');

  $('#stat-table').innerHTML = dRows.length ? dRows.map(([d, n]) => {
    const o = rows.filter(r => deptGroup(r.department) === d && r.status !== 'Resolved').length;
    return `<tr class="border-b border-line/60">
      <td class="py-2 pr-4">${esc(d)}</td><td class="py-2 pr-4 font-mono">${n}</td>
      <td class="py-2 pr-4 font-mono">${o}</td><td class="py-2 font-mono">${n - o}</td></tr>`;
  }).join('') : '<tr><td colspan="4" class="py-3 text-muted">No data yet.</td></tr>';
}

/* ── pages ─────────────────────────────────────────────────────────────
   The log only grows, so the list is drawn one page at a time — the
   browser is never asked to lay out hundreds of cards, and only the cards
   on screen ask for their pictures. The page is a slice of
   whatever the filters already narrowed down, so changing a filter returns
   to page one: page seven of the old result means nothing against the new. */
let perPage = 10, page = 1;

/** Cut the filtered list down to the page on screen, and redraw the bar. */
function paginate(list) {
  const total = list.length;
  const size = perPage || total || 1;          // "All" puts everything on one page
  const pages = Math.max(1, Math.ceil(total / size));
  page = Math.min(Math.max(1, page), pages);   // a refresh or a delete can shrink the list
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
  scrollTo({ top: Math.max(0, $('#work').offsetTop - 80), behavior: 'smooth' });
});

function visible() {
  const q = $('#search').value.trim().toLowerCase();
  const st = $('#f-status').value, dp = $('#f-dept').value;
  const from = $('#f-from').value, to = $('#f-to').value;   // yyyy-mm-dd sorts as text
  return rows.filter(r =>
    (!st || r.status === st) && (!dp || deptGroup(r.department) === dp) &&
    (!from || (r.date && r.date >= from)) && (!to || (r.date && r.date <= to)) &&
    (!q || [r.ticket, r.name, r.department, r.request, r.category].join(' ').toLowerCase().includes(q))
  );
}

function render() {
  const list = visible();
  const shown = paginate(list);
  hydrateVisible(shown);
  $('#empty').classList.toggle('hidden', list.length > 0);
  $('#list').innerHTML = shown.map((r, i) => `
    <article class="entry compact" data-id="${esc(r.id)}" title="Tap for all details" style="--pri-c:${PRI_COLOR[r.priority] || 'var(--accent)'};animation-delay:${Math.min(i * 14, 160)}ms">
      <div class="ent-top">
        <span class="font-mono text-[11px] font-semibold text-neon">${esc(r.ticket)}</span>
        <span class="pill ${ST_CLASS[r.status] || 'st-open'}"><span class="pill-dot"></span>${esc(r.status)}</span>
        <span class="truncate font-display text-[13.5px] font-semibold">${esc(r.name)}</span>
        <span class="truncate text-[12px] text-muted">· ${esc(r.department)}</span>
        <span class="ml-auto shrink-0 font-mono text-[11px] text-muted">${esc(r.date)} ${esc(r.time)}</span>
      </div>
      <div class="ent-sub">
        <span class="ent-req">${esc(r.request)}${r.resolution ? ` <span style="color:var(--c-aqua)">· ${esc(r.resolution)}</span>` : ''}</span>
        <span class="shrink-0 text-[11px]" style="color:${PRI_COLOR[r.priority]}">${esc(r.priority)}</span>
        <button class="chip chip-ghost shrink-0 !py-0.5 !px-2 !text-[11px]" data-act="edit" data-id="${esc(r.id)}">Edit</button>
        <button class="chip chip-danger shrink-0 !py-0.5 !px-2 !text-[11px]" data-act="delete" data-id="${esc(r.id)}">Delete</button>
      </div>
      ${timelineRow(r)}
    </article>`).join('');
}

[$('#search'), $('#f-status'), $('#f-dept'), $('#f-from'), $('#f-to')]
  .forEach(el => el.addEventListener('input', () => { page = 1; render(); }));
$('#btn-today').addEventListener('click', () => {
  const t = isoOf(new Date());
  $('#f-from').value = t; $('#f-to').value = t; page = 1; render();
});
// Week runs Monday to today; month from the 1st to today.
$('#btn-week').addEventListener('click', () => {
  const d = new Date(), back = (d.getDay() + 6) % 7;
  $('#f-from').value = isoOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() - back));
  $('#f-to').value = isoOf(d); page = 1; render();
});
$('#btn-month').addEventListener('click', () => {
  const d = new Date();
  $('#f-from').value = isoOf(new Date(d.getFullYear(), d.getMonth(), 1));
  $('#f-to').value = isoOf(d); page = 1; render();
});
$('#btn-dates-clear').addEventListener('click', () => {
  $('#f-from').value = ''; $('#f-to').value = ''; page = 1; render();
});
$('#btn-reload').addEventListener('click', () => load());

/* ── how the app looks ─────────────────────────────────────────────────
   The logo and the name are kept in the database, not in the code, so the app
   can be rebranded from this page without a redeploy. This is the only page
   that writes them; every other page just reads. */
const LOGO_LIMIT = 44000;                  // small enough to load fast on every page
let brand = { logo: '', appName: '', logoPos: 'left' };

/** A logo small enough for a cell. PNG first, so a cut-out stays cut out. */
function encodeLogo(img) {
  const steps = [[256, 'image/png', 1], [192, 'image/png', 1], [256, 'image/jpeg', .85], [160, 'image/jpeg', .7]];
  let out = '';
  for (const [max, type, q] of steps) {
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * scale));
    c.height = Math.max(1, Math.round(img.height * scale));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    out = c.toDataURL(type, q);
    if (out.length <= LOGO_LIMIT) return out;
  }
  return out;
}

function paintBrand(s) {
  const badge = $('#brand-badge'), name = $('#brand-name');
  const row = $('#brand') && $('#brand').parentElement;
  if (badge) badge.innerHTML = s.logo ? `<img src="${s.logo}" alt="" />` : 'K';
  if (name && s.appName) name.textContent = s.appName;
  if (row) row.classList.toggle('brand-center', s.logoPos === 'center');
}

/** The panel's own controls, which are not the header. */
function paintPanel() {
  $('#logo-preview').innerHTML = brand.logo ? `<img src="${brand.logo}" alt="" class="h-full w-full object-contain" />` : 'none';
  $('#set-name').value = brand.appName || '';
  $$('#pos-group button').forEach(b => b.classList.toggle('is-on', b.dataset.pos === (brand.logoPos || 'left')));
}

async function loadBrand() {
  brand = await KSL.getSettings();          // falls back to the app's own badge
  paintBrand(brand); paintPanel();
}

$('#logo-input').addEventListener('change', e => {
  const file = e.target.files[0]; if (!file) return;
  const img = new Image();
  img.onload = () => {
    brand.logo = encodeLogo(img);
    URL.revokeObjectURL(img.src);
    e.target.value = '';                   // so the same file can be picked again
    if (brand.logo.length > LOGO_LIMIT) {
      brand.logo = '';
      return toast('That picture will not shrink enough — try a smaller one.', 'err', 5000);
    }
    paintPanel();
    toast('Logo ready. Press Save appearance to keep it.');
  };
  img.onerror = () => toast('That file could not be read as a picture.', 'err');
  img.src = URL.createObjectURL(file);
});

$('#logo-clear').addEventListener('click', () => { brand.logo = ''; paintPanel(); });
$('#pos-group').addEventListener('click', e => {
  const b = e.target.closest('[data-pos]'); if (!b) return;
  brand.logoPos = b.dataset.pos; paintPanel();
});

$('#brand-save').addEventListener('click', async () => {
  const btn = $('#brand-save');
  btn.disabled = true; $('#brand-state').textContent = 'Saving…';
  try {
    brand = await KSL.saveSettings({ logo: brand.logo, appName: $('#set-name').value.trim(), logoPos: brand.logoPos || 'left' });
    paintBrand(brand); paintPanel();
    $('#brand-state').textContent = 'Saved';
    toast('Appearance saved.');
  } catch (err) {
    $('#brand-state').textContent = '';
    toast('Could not save: ' + KSL.why(err), 'err', 5000);
  } finally {
    btn.disabled = false;
    setTimeout(() => { $('#brand-state').textContent = ''; }, 2500);
  }
});

/* ── notifications + install: shared with the IT Desk (push.js) ───── */
const alerts = KSL.mountPush(toast);

/* ── edit + delete ─────────────────────────────────────────────────── */
$('#list').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  if (!b) {                                    // anywhere else on the card: the details
    const card = e.target.closest('.entry');
    if (card) openDetail(card.dataset.id);
    return;
  }
  const row = rows.find(r => r.id === b.dataset.id); if (!row) return;
  if (b.dataset.act === 'edit') return openEdit(row);
  if (b.dataset.act === 'delete') return removeJob(row, b);
});

async function removeJob(row, b) {
  if (!confirm(`Delete ${row.ticket} — ${row.name}?\n\nThis removes the job, its signature and photos for everyone. It cannot be undone.`)) return;
  b.disabled = true;
  try {
    await KSL.deleteJob(row.id, row);
    rows = rows.filter(r => r.id !== row.id);
    $('#count').textContent = rows.length;
    closeModal(); render(); renderStats();
    toast(`Deleted ${row.ticket}`);
  } catch (err) {
    b.disabled = false;
    toast('Delete failed: ' + KSL.why(err), 'err', 6000);
  }
}

/* ── the whole request, with its pictures ──────────────────────────── */
async function openDetail(id) {
  const r = rows.find(x => x.id === id); if (!r) return;
  if (KSL.needsMedia(r)) { await fetchMedia([r.id]); applyMedia([r]); }
  $('#modal-card').innerHTML = KSL.detailHTML(r, `
    <button data-act="d-edit" class="btn-primary !py-2 !px-4">Edit</button>
    <button data-act="d-delete" class="chip chip-danger">Delete</button>
    <button data-act="d-print" class="chip chip-ghost">Print</button>`, true);
  $('#modal').classList.add('is-open');
  $('#modal').dataset.id = r.id;
}

/* ── the work clock, from the details window ───────────────────────────
   Admins can do everything the IT Desk does: Start, Hold, Resume and Finish
   (with an optional note and picture), stamped the same way. */
const HOLDS = h => (h || []).map(x => Array.isArray(x) ? x : [x.p, x.r, x.f]);
let finPic = '';
$('#modal').addEventListener('click', async e => {
  const b = e.target.closest('[data-act^="c-"]'); if (!b) return;
  const r = rows.find(x => x.id === $('#modal').dataset.id); if (!r) return;
  const what = b.dataset.act.slice(2);
  if (what === 'finish') return askFinish(r);
  b.disabled = true;
  try {
    const res = await (what === 'start' ? KSL.start(r.id) : what === 'pause' ? KSL.pause(r.id) : KSL.resume(r.id));
    Object.assign(r, res, res.holds ? { holds: HOLDS(res.holds) } : {});
    toast(`${r.ticket} ${what === 'start' ? 'started' : what === 'pause' ? 'on hold' : 'resumed'} ${stamp(new Date().toISOString())}`);
    render(); renderStats(); openDetail(r.id);
  } catch (err) {
    b.disabled = false;
    toast('Could not change that: ' + KSL.why(err), 'err', 5000);
  }
});

function askFinish(r) {
  finPic = '';
  $('#modal-card').innerHTML = `
    <div class="mb-4">
      <p class="font-mono text-[11px] font-semibold text-neon">${esc(r.ticket)}</p>
      <h3 class="mt-1 font-display text-xl font-bold">Finish this job</h3>
      <p class="mt-1 text-[13px] text-subink">${esc(r.name)} · ${esc(r.department)}</p>
    </div>
    <form id="afin-form" class="space-y-3">
      <label class="fl block">
        <textarea id="afin-note" rows="4" maxlength="2000" placeholder=" " class="input peer"></textarea>
        <span class="fl-label">What was it, and how was it fixed?</span>
      </label>
      <label class="chip chip-ghost inline-flex cursor-pointer items-center gap-1.5">Add picture
        <input id="afin-photo" type="file" accept="image/*" class="hidden" /></label>
      <img id="afin-preview" alt="picture of the fix" class="hidden max-h-32 rounded-lg border border-line" />
      <p class="text-[11px] text-muted">Both optional. The time is stamped now and the job is marked Resolved.</p>
      <div class="flex gap-2 pt-1">
        <button type="submit" class="btn-primary flex-1 !py-2.5">Finish</button>
        <button type="button" data-act="afin-back" class="btn-ghost !py-2.5">Cancel</button>
      </div>
    </form>`;
  setTimeout(() => { const t = $('#afin-note'); if (t) t.focus(); }, 60);
}
$('#modal').addEventListener('change', async e => {
  if (e.target.id !== 'afin-photo') return;
  const file = e.target.files[0]; if (!file) return;
  try {
    finPic = await KSL.shrinkPhoto(file);
    $('#afin-preview').src = finPic; $('#afin-preview').classList.remove('hidden');
  } catch (err) { toast(KSL.why(err), 'err'); }
});
$('#modal').addEventListener('click', e => {
  if (e.target.closest('[data-act="afin-back"]')) openDetail($('#modal').dataset.id);
});
$('#modal').addEventListener('submit', async e => {
  if (e.target.id !== 'afin-form') return;
  e.preventDefault();
  const r = rows.find(x => x.id === $('#modal').dataset.id); if (!r) return;
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true; btn.textContent = 'Finishing…';
  try {
    const res = await KSL.finish(r.id, $('#afin-note').value, finPic);
    Object.assign(r, res, { holds: HOLDS(res.holds) });
    if (finPic) r.fixPhoto = finPic;
    toast(`${r.ticket} finished ${stamp(res.finishedAt)}`);
    render(); renderStats(); openDetail(r.id);
  } catch (err) {
    btn.disabled = false; btn.textContent = 'Finish';
    toast('Could not finish: ' + KSL.why(err), 'err', 5000);
  }
});
$('#modal').addEventListener('click', e => {
  const b = e.target.closest('[data-act^="d-"]'); if (!b) return;
  const r = rows.find(x => x.id === $('#modal').dataset.id); if (!r) return;
  if (b.dataset.act === 'd-edit') openEdit(r);
  if (b.dataset.act === 'd-delete') removeJob(r, b);
  if (b.dataset.act === 'd-print') print();
});

/* A row may carry a department typed in by hand, so the current value is
   always offered even when it is not one of the standard ones. */
const opts = (arr, val) => {
  const list = val && arr.indexOf(val) === -1 ? [val].concat(arr) : arr;
  return list.map(o => `<option${o === val ? ' selected' : ''}>${esc(o)}</option>`).join('');
};

async function openEdit(r) {
  if (KSL.needsMedia(r)) {
    await fetchMedia([r.id]);
    applyMedia([r]);
  }
  $('#modal-card').innerHTML = `
    <div class="mb-4 flex items-start justify-between gap-3">
      <div>
        <p class="font-mono text-[11px] font-semibold text-neon">${esc(r.ticket)}</p>
        <h3 class="mt-1 font-display text-xl font-bold">Edit entry</h3>
      </div>
      <button data-act="close" class="icon-btn">✕</button>
    </div>

    <form id="edit-form" class="space-y-3">
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="fl"><input name="date" type="date" value="${esc(r.date)}" class="input" /><span class="fl-label fl-static">Date</span></label>
        <label class="fl"><input name="time" type="time" value="${esc(r.time)}" class="input" /><span class="fl-label fl-static">Time</span></label>
      </div>
      <label class="fl block"><input name="name" value="${esc(r.name)}" placeholder=" " class="input peer" /><span class="fl-label">Name</span></label>
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="fl"><select name="department" class="input">${opts(DEPARTMENTS, r.department)}</select><span class="fl-label fl-static">Department</span></label>
        <label class="fl"><select name="category" class="input">${opts(CATEGORIES, r.category)}</select><span class="fl-label fl-static">Category</span></label>
      </div>
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="fl"><select name="priority" class="input">${opts(PRIORITIES, r.priority)}</select><span class="fl-label fl-static">Priority</span></label>
        <label class="fl"><select name="status" class="input">${opts(STATUSES, r.status)}</select><span class="fl-label fl-static">Status</span></label>
      </div>
      <label class="fl block"><textarea name="request" rows="4" placeholder=" " class="input peer">${esc(r.request)}</textarea><span class="fl-label">Request</span></label>
      <label class="fl block"><textarea name="resolution" rows="3" maxlength="2000" placeholder=" " class="input peer">${esc(r.resolution || '')}</textarea><span class="fl-label">Resolution — what IT did</span></label>

      ${r.photo ? `<div><p class="mb-1 text-[11px] uppercase tracking-wider text-muted">Photo</p><img src="${r.photo}" alt="" class="w-full rounded-xl border border-line" /></div>` : ''}
      ${r.fixPhoto ? `<div><p class="mb-1 text-[11px] uppercase tracking-wider text-muted">Picture from IT</p><img src="${r.fixPhoto}" alt="" class="w-full rounded-xl border border-line" /></div>` : ''}
      ${r.signature ? `<div><p class="mb-1 text-[11px] uppercase tracking-wider text-muted">Signature</p><img src="${r.signature}" alt="" class="w-full rounded-xl border border-line bg-white" /></div>` : ''}
      <p class="text-[11px] text-muted">Signature, photo and the job clock are kept as they are — an edit never rewrites them. Times are stamped on the <a href="it.html" class="text-neon underline">IT Desk</a>.</p>

      <div class="flex gap-2 pt-1">
        <button type="submit" class="btn-primary flex-1 !py-2.5">Save</button>
        <button type="button" data-act="close" class="btn-ghost !py-2.5">Cancel</button>
      </div>
    </form>`;
  $('#modal').classList.add('is-open');
  $('#modal').dataset.id = r.id;

  $('#edit-form').addEventListener('submit', async ev => {
    ev.preventDefault();
    const f = ev.target, btn = f.querySelector('button[type=submit]');
    const patch = {
      date: f.date.value, time: f.time.value,
      name: f.name.value.trim(),
      department: f.department.value, category: f.category.value,
      priority: f.priority.value, status: f.status.value, request: f.request.value.trim(),
      resolution: f.resolution.value.trim()
    };
    if (!patch.name || !patch.request) return toast('Name and request cannot be empty.', 'err');

    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      // only the fields on this form; the pictures and the clock are untouched
      await KSL.updateJob(r.id, patch);
      Object.assign(r, patch);
      render(); closeModal();
      toast(`Saved ${r.ticket}`);
    } catch (err) {
      btn.disabled = false; btn.textContent = 'Save';
      toast('Save failed: ' + KSL.why(err), 'err', 5000);
    }
  });
}

function closeModal() { $('#modal').classList.remove('is-open'); }
$('#modal').addEventListener('click', e => {
  if (e.target === $('#modal') || e.target.closest('[data-act="close"]')) closeModal();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });


/* ── staff access ──────────────────────────────────────────────────────
   The list of Google accounts the database lets in. An admin cannot take
   themselves off it here, so the page can never lock out its last admin. */
let staff = { admins: [], it: [] };

function paintStaff() {
  const line = (email, role) => `
    <div class="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-panel/60 px-3 py-2">
      <span class="min-w-0 flex-1 truncate font-mono text-[12.5px]">${esc(email)}</span>
      <span class="chip !py-0.5 !px-2 !text-[11px]">${role === 'admins' ? 'Admin' : 'IT staff'}</span>
      ${email === me ? '<span class="text-[11px] text-muted">you</span>'
        : `<button class="chip chip-danger !py-0.5 !px-2 !text-[11px]" data-staff-del="${esc(email)}">Remove</button>`}
    </div>`;
  $('#staff-list').innerHTML = staff.admins.map(e => line(e, 'admins')).join('') +
    staff.it.filter(e => !staff.admins.includes(e)).map(e => line(e, 'it')).join('');
}

async function loadStaff() {
  try { staff = await KSL.getStaff(); paintStaff(); }
  catch (err) { $('#staff-list').textContent = 'Could not load the staff list: ' + KSL.why(err); }
}

async function writeStaff(next, done) {
  try { await KSL.saveStaff(next); staff = await KSL.getStaff(); paintStaff(); toast(done); }
  catch (err) { toast('Could not save the staff list: ' + KSL.why(err), 'err', 6000); }
}

$('#staff-form').addEventListener('submit', async e => {
  e.preventDefault();
  const email = $('#staff-email').value.trim().toLowerCase();
  const role = $('#staff-role').value;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast('That does not look like an email address.', 'err');
  if (email === me && role !== 'admins') return toast('You cannot take away your own admin access.', 'err');
  const next = { admins: staff.admins.filter(x => x !== email), it: staff.it.filter(x => x !== email) };
  next[role].push(email);
  await writeStaff(next, `${email} added as ${role === 'admins' ? 'admin' : 'IT staff'}.`);
  $('#staff-email').value = '';
});

$('#staff-list').addEventListener('click', async e => {
  const b = e.target.closest('[data-staff-del]'); if (!b) return;
  const email = b.dataset.staffDel;
  if (!confirm(`Remove ${email}? They lose access to the IT Desk at once.`)) return;
  await writeStaff({ admins: staff.admins.filter(x => x !== email), it: staff.it.filter(x => x !== email) }, `${email} removed.`);
});

$('#btn-signout').addEventListener('click', () => { if (confirm('Sign out of Admin on this phone?')) KSL.signOut(); });

/* ── boot ──────────────────────────────────────────────────────────── */
KSL.gate('admin', user => {
  me = user.email.toLowerCase();
  $('#who').textContent = user.email;
  loadBrand();
  loadStaff();
  alerts.load();
  load();
});
})();
