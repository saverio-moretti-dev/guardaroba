import crypto from 'node:crypto';
import { readDb } from './_lib.js';

// Calendario in abbonamento per la ripubblicazione assistita (modo «segue le conferme»).
// Niente cookie (i calendari non li mandano): entra solo chi ha il token di settings.calToken, revocabile dall'app.
// Il telefono ricarica il calendario ogni 15 min circa: dopo un «Ripubblicato ✓» gli avvisi si spostano da soli.

const TZ = 'Europe/Rome'; // Vercel gira in UTC: fasce e giorni si contano sull'orologio italiano
const DEF = { repostDays: '6,0', repostHours: '9-24', repostEvery: '30', repostMax: '', repostGap: '14' }; // = REPOST_DEF in public/app1.js
const MIN = 60e3, DAY = 864e5;

const fmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
function romeParts(ts) {
  const p = Object.fromEntries(fmt.formatToParts(ts).map((x) => [x.type, +x.value]));
  return { y: p.year, m: p.month, d: p.day, h: p.hour, mi: p.minute, s: p.second };
}
// Ora italiana «di muro» → istante; due giri bastano anche nei giorni del cambio d'ora
export function romeTime(y, m, d, h = 0, mi = 0) {
  const want = Date.UTC(y, m - 1, d, h, mi);
  let t = want;
  for (let i = 0; i < 2; i++) { const p = romeParts(t); t += want - Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s); }
  return t;
}
const romeDay = (ts) => { const p = romeParts(ts); return { ...p, wd: new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay() }; };
function weekStart(ts) { const p = romeDay(ts); return romeTime(p.y, p.m, p.d - (p.wd + 6) % 7); } // lunedì 00:00

// Avvisi da mettere nel calendario: [{at, title}], al massimo per il primo giorno ammesso con avvisi e il successivo.
export function repostAlerts(db, now = Date.now()) {
  const st = db.settings || {};
  const c = {}; for (const k in DEF) c[k] = st[k] != null && st[k] !== '' ? st[k] : DEF[k];
  const every = Math.max(5, +c.repostEvery || 30) * MIN, gap = (+c.repostGap || 0) * DAY, max = +c.repostMax || 0;
  const days = new Set(String(c.repostDays).split(',').map(Number));
  const ranges = String(c.repostHours).split(',').map((r) => r.split('-').map(Number)).filter(([a, b]) => a >= 0 && a < b && b <= 24);
  const items = Object.values(db.items || {});
  const fresh = (i) => Math.max(+i.repostedAt || 0, +i.priceDropAt || 0, +i.publishedAt || 0);
  const queue = items.filter((i) => i.status === 'online' && now - fresh(i) >= gap).sort((a, b) => fresh(a) - fresh(b));
  if (!queue.length || !days.size || !ranges.length) return [];
  const last = Math.max(0, ...items.map((i) => Math.max(+i.repostedAt || 0, +i.priceDropAt || 0)));
  const from = Math.max(last + every, +st.repostPauseUntil || 0);
  const title = `Vinted: ripubblica ${String(queue[0].title || 'il prossimo capo').slice(0, 60)}`;
  const thisWeek = weekStart(now), doneThisWeek = items.filter((i) => (+i.repostedAt || 0) >= thisWeek).length;
  const out = []; let daysWith = 0;
  const p0 = romeDay(now);
  for (let k = 0; k < 8 && daysWith < 2; k++) {
    const day = romeDay(romeTime(p0.y, p0.m, p0.d + k, 12)); // mezzogiorno: niente sorprese col cambio d'ora
    if (!days.has(day.wd)) continue;
    if (max && doneThisWeek >= max && weekStart(romeTime(day.y, day.m, day.d)) === thisWeek) continue; // tetto del weekend raggiunto
    let n = 0;
    for (const [a, b] of ranges) {
      const open = romeTime(day.y, day.m, day.d, a), close = romeTime(day.y, day.m, day.d, b);
      // Griglia ancorata all'attesa dopo l'ultima conferma (se cade in fascia), altrimenti all'apertura: orari fissi tra un ricarico e l'altro
      const anchor = from > open && from < close ? from : open;
      for (let t = anchor; t < close; t += every) if (t >= from && t > now - every) { out.push({ at: t, title }); n++; }
    }
    if (n) daysWith++;
  }
  return out;
}

const icsDate = (ts) => new Date(ts).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsText = (s) => String(s).replace(/[\\;,]/g, (c) => '\\' + c).replace(/\r?\n/g, '\\n');
export function ics(alerts, appUrl, now = Date.now()) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//guardaroba//ripubblica//IT', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:Guardaroba · ripubblica', 'REFRESH-INTERVAL;VALUE=DURATION:PT15M', 'X-PUBLISHED-TTL:PT15M'];
  for (const a of alerts) L.push('BEGIN:VEVENT', `UID:rp-${a.at}@guardaroba`, `DTSTAMP:${icsDate(now)}`, `DTSTART:${icsDate(a.at)}`, `DTEND:${icsDate(a.at + 10 * MIN)}`,
    `SUMMARY:${icsText(a.title)}`, `URL:${appUrl}`, `DESCRIPTION:${icsText('Apri l\'app → Pubblica → Da ripubblicare. ' + appUrl)}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(a.title)}`, 'TRIGGER:PT0S', 'END:VALARM', 'END:VEVENT');
  L.push('END:VCALENDAR');
  return L.join('\r\n') + '\r\n';
}

const tokenOk = (given, saved) => {
  const a = Buffer.from(String(given || '')), b = Buffer.from(String(saved || ''));
  return b.length >= 16 && a.length === b.length && crypto.timingSafeEqual(a, b);
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const { db } = await readDb({ fresh: true }); // fresco: dopo un «Ripubblicato ✓» gli avvisi devono spostarsi
  const k = req.query.k;
  if (!tokenOk(k, (db.settings || {}).calToken)) return res.status(404).send('');
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.status(200).send(ics(repostAlerts(db), `https://${req.headers.host}/`));
}
