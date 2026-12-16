// Scrive nell'app i preferiti (♥) letti da Vinted: campo favs + una voce «favs» nello storico, solo se il numero è cambiato.
// Ingresso: vinted-articoli/cuori.json = {at, cuori: {idVinted: "N"}}, letto a mano (solo lettura) dalla griglia del
// profilo pubblico vinted.it/member/<id>: ogni card ha data-testid="product-item-id-<id>--favourite" e il numero in
// [data-testid="favourite-count-text"] (assente = 0). Funziona anche senza login.
// Uso (dalla cartella della repo):
//   node tools/vinted-import/cuori.mjs --dry   cosa cambierebbe, senza scrivere
//   node tools/vinted-import/cuori.mjs         scrive (dati veri: lo lancia il SUPERAGENTE)
// Tocca solo capi «online» con link Vinted presente in cuori.json; non cambia mai lo stato.
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHmac } from 'node:crypto';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
try { process.loadEnvFile(join(REPO, '.env.local')); } catch {}
const APP = process.env.APP_URL;
if (!APP) throw new Error('manca APP_URL in .env.local');
const COOKIE = `sess=${createHmac('sha256', process.env.APP_CODE || '').update('session-v1').digest('hex')}`;
const dry = process.argv.includes('--dry');

async function api(path, body) {
  const r = await fetch(APP + path, body ? { method: 'POST', headers: { 'content-type': 'application/json', cookie: COOKIE }, body: JSON.stringify(body) } : { headers: { cookie: COOKIE } });
  if (!r.ok) throw new Error(`${path} ${r.status} ${await r.text()}`);
  return r.json();
}

const { at, cuori } = JSON.parse(await readFile(join(REPO, 'vinted-articoli', 'cuori.json'), 'utf8'));
const t = Date.parse(at);
if (!Number.isFinite(t)) throw new Error('cuori.json: manca «at»');
console.log(`Cuori letti il ${at}: ${Object.keys(cuori).length} annunci`);

const db = await api('/api/db');
const ops = [];
let same = 0;
for (const it of Object.values(db.items)) {
  if (it.status !== 'online') continue;
  const v = (String(it.vintedUrl || '').match(/items\/(\d+)/) || [])[1];
  if (!v || !(v in cuori)) { console.log(`NON SUL PROFILO VINTED (venduto o tolto? non toccato): ${it.title || it.id}`); continue; }
  const n = String(+cuori[v] || 0);
  if (String(it.favs ?? '') === n) { same++; continue; }
  console.log(`${dry ? '[prova] ' : ''}♥ ${it.favs ?? '—'} → ${n}: ${it.title || it.id}`);
  ops.push({ op: 'upsert', id: it.id, data: { favs: n, log: [...(it.log || []), { t, e: 'favs', v: n }].slice(-60) } });
}
if (!dry && ops.length) await api('/api/db', { by: 'cuori-vinted', ops });
console.log(`\nCambiati ${ops.length}, già in pari ${same}${dry ? ' (prova, nulla scritto)' : ''}`);
