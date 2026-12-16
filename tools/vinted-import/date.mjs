// Corregge la data di pubblicazione dei capi importati (publishedAt = giorno dell'import) con quella che mostra Vinted.
// Ingresso: vinted-articoli/date.json = {at, date: {idVinted: "3 mesi fa"}}: il campo «Caricato» delle pagine annuncio
// pubbliche (data-testid="item-attributes-upload_date"), letto a mano, solo lettura, una pagina ogni 8-12 s.
// Vinted dà solo «N giorni/settimane/mesi/anni fa» e il valore NON è sempre la creazione: annunci nati lo stesso giorno
// (id vicini) mostrano «3 settimane» e «4 mesi» (16/12: probabilmente modifiche fatte su Vinted). Quindi la stima è:
// età = la più alta tra la propria e quelle degli annunci con id più alto (l'id cresce nel tempo: un annuncio è vecchio
// almeno quanto uno nato dopo). Resta per difetto; nell'app a parità di data decide l'id Vinted.
// Uso (dalla cartella della repo):
//   node tools/vinted-import/date.mjs --dry   cosa cambierebbe
//   node tools/vinted-import/date.mjs         scrive (dati veri: lo lancia il SUPERAGENTE)
// Tocca solo capi «online» mai ripubblicati con publishedAt in uno dei giorni d'import (--giorni-import, gg/mm separati da
// virgola, predefinito 03/11,04/11: le date registrate dall'app dopo sono vere) e solo se Vinted li dà più vecchi di 2 giorni.
// Se la stima sugli id supera il doppio di quello che dice Vinted, si tiene Vinted e lo storico dice «incerta» (SUP 16/12).
// Prima di scrivere salva il DB in vinted-articoli/backup-<ora>.json.
import { readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHmac } from 'node:crypto';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
try { process.loadEnvFile(join(REPO, '.env.local')); } catch {}
const APP = process.env.APP_URL;
if (!APP) throw new Error('manca APP_URL in .env.local');
const COOKIE = `sess=${createHmac('sha256', process.env.APP_CODE || '').update('session-v1').digest('hex')}`;
const args = process.argv.slice(2), dry = args.includes('--dry');
const giorniImport = (args[args.indexOf('--giorni-import') + 1] && args.includes('--giorni-import') ? args[args.indexOf('--giorni-import') + 1] : '03/11,04/11').split(',');
const DAY = 864e5, UNIT = { minut: 0, or: 0, giorn: 1, settiman: 7, mes: 30, ann: 365 };

// «3 mesi fa» → giorni (per difetto); null se non si capisce
export function ago(s) {
  const m = String(s).trim().toLowerCase().match(/^(un|una|\d+)\s+(minut|or|giorn|settiman|mes|ann)[a-z]*\s+fa$/);
  if (m) return (/^\d+$/.test(m[1]) ? +m[1] : 1) * UNIT[m[2]];
  return /^(adesso|ora|oggi|ieri)$/.test(String(s).trim().toLowerCase()) ? (/ieri/i.test(s) ? 1 : 0) : null;
}

async function api(path, body) {
  const r = await fetch(APP + path, body ? { method: 'POST', headers: { 'content-type': 'application/json', cookie: COOKIE }, body: JSON.stringify(body) } : { headers: { cookie: COOKIE } });
  if (!r.ok) throw new Error(`${path} ${r.status} ${await r.text()}`);
  return r.json();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.assert(ago('3 mesi fa') === 90 && ago('2 settimane fa') === 14 && ago('un anno fa') === 365 && ago('5 ore fa') === 0 && ago('boh') === null, 'ago() sbagliata');
  const { at, date } = JSON.parse(await readFile(join(REPO, 'vinted-articoli', 'date.json'), 'utf8'));
  const t0 = new Date(Date.parse(at)).setHours(12, 0, 0, 0); // mezzogiorno: lontano dai cambi di giorno
  if (!Number.isFinite(t0)) throw new Error('date.json: manca «at»');
  const age = {}; let cur = 0;
  for (const v of Object.keys(date).sort((a, b) => b.length - a.length || (b > a ? 1 : -1))) { const d = ago(date[v]); if (d != null) age[v] = cur = Math.max(cur, d); }
  const db = await api('/api/db');
  const ops = [];
  let same = 0;
  for (const it of Object.values(db.items)) {
    if (it.status !== 'online') continue;
    const v = (String(it.vintedUrl || '').match(/items\/(\d+)/) || [])[1];
    const own = v ? ago(date[v]) : null, d = v ? age[v] : null;
    if (d == null || !(v in age)) { console.log(`SENZA DATA VINTED (${v ? date[v] ?? 'non letta' : 'senza link'}): ${it.title || it.id}`); continue; }
    if (+it.reposts) { console.log(`RIPUBBLICATO DALL'APP, non toccato: ${it.title || it.id}`); continue; }
    const dd = (x) => new Date(x).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' });
    if (!it.publishedAt || !giorniImport.includes(dd(it.publishedAt))) { console.log(`DATA REGISTRATA DALL'APP (${dd(it.publishedAt)}), non toccata: ${it.title || it.id}`); continue; }
    const unsure = d > 2 * own, days = unsure ? own : d;
    const t = t0 - days * DAY;
    if (it.publishedAt && it.publishedAt - t <= 2 * DAY) { same++; continue; }
    const show = (x) => x ? new Date(x).toLocaleDateString('it-IT') : '—';
    console.log(`${dry ? '[prova] ' : ''}${show(it.publishedAt)} → ${show(t)} (Vinted «${date[v]}», stima ${days} gg${unsure ? `, INCERTA: dagli id almeno ${d}` : ''}): ${it.title || it.id}`);
    const log = (it.log || []).filter((l) => l.e !== 'online');
    ops.push({ op: 'upsert', id: it.id, data: { publishedAt: t, log: [...log, { t, e: 'online', v: unsure ? `(data incerta: Vinted dice «${date[v]}», annunci vicini più vecchi)` : `(stima da Vinted: almeno ${days} giorni)` }].sort((a, b) => a.t - b.t).slice(-60) } });
  }
  if (!dry && ops.length) {
    const bk = join(REPO, 'vinted-articoli', `backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    await writeFile(bk, JSON.stringify(db)); console.log(`copia di sicurezza: ${bk}`);
    await api('/api/db', { by: 'date-vinted', ops });
  }
  console.log(`\nCambiati ${ops.length}, già giusti ${same}${dry ? ' (prova, nulla scritto)' : ''}`);
}
