// Collaudo dell'app contro test/mock-server.mjs (handler veri, archivio in memoria, finto Cloudinary).
// Gira su WebKit con iPhone 13 (come Safari sul telefono) e su Chromium 390 px, poi lancia reorder-check.
// Uso: npm run collaudo   (PW=<cartella playwright-core>, WEBKIT=<pw_run.sh>, CHROME=<eseguibile> per cambiarli)
// Il service worker è bloccato: qui si prova la pagina; la coda del service worker resta da provare a mano.
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = process.env.HOME;
const require = createRequire(import.meta.url);
const { webkit, chromium, devices } = require(process.env.PW || `${HOME}/.claude/skills/mobile-responsive/node_modules/playwright-core`);
const WEBKIT = process.env.WEBKIT || `${HOME}/Library/Caches/ms-playwright/webkit-2386/pw_run.sh`; // il playwright-core installato cerca 2388
const CHROME = process.env.CHROME || `${HOME}/Library/Caches/ms-playwright/chromium-1252/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;
const PORT = 8799, BASE = `http://localhost:${PORT}`, CODE = 'collaudo1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const results = [];
const check = (name, ok, info = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? ' — ' + info : ''}`); };
async function until(fn, ms = 8000) { const t = Date.now(); let v; while (Date.now() - t < ms) { if ((v = await fn())) return v; await sleep(150); } return v; }

const srv = spawn('node', ['test/mock-server.mjs', String(PORT)], { env: { ...process.env, APP_CODE: CODE }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => srv.stdout.once('data', r));
const state = async () => (await fetch(`${BASE}/__test/state`)).json();

// archivio di partenza: 30 schede (servono per reorder-check), una con una foto del vecchio Blob bloccato
const cookie = (await fetch(`${BASE}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: CODE }) })).headers.get('set-cookie').split(';')[0];
const ops = Array.from({ length: 30 }, (_, i) => ({ op: 'upsert', id: 'collaudo' + String(i).padStart(2, '0'), data: { title: `Capo di prova ${i}`, brand: 'Prova', status: 'compilare' } }));
// sette capi online per la ripubblicazione (servono due giri): sei fermi da tanto, uno pubblicato ieri (non va in coda)
const D = 864e5, now0 = Date.now();
[[10, 100, '15'], [11, 90, '12'], [12, 1, '20'], [13, 80, '15,50'], [14, 70, '15'], [15, 60, '12'], [16, 50, '15,50']].forEach(([n, days, price]) => ops.push({ op: 'upsert', id: 'collaudo' + n, data: { status: 'online', publishedAt: now0 - days * D, price, vintedUrl: `https://www.vinted.it/items/${n}-vecchio` } }));
ops.push({ op: 'addPhotos', id: 'collaudo29', photos: [{ url: `${BASE}/blob/photos/collaudo29/bloccata.jpg`, size: 22 }] });
const seed = await fetch(`${BASE}/api/db`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ ops, by: 'collaudo' }) });
if (!seed.ok) { console.log('archivio di prova non creato:', seed.status, await seed.text()); srv.kill(); process.exit(1); }

async function run(label, browserType, launch, ctxOpts, id) {
  console.log(`\n== ${label} ==`);
  const browser = await browserType.launch(launch);
  const ctx = await browser.newContext({ ...ctxOpts, serviceWorkers: 'block', acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  // Web Share finto (in headless non apre un vero menu): calcola l'impronta dei file ricevuti. Su Chromium non serve: «Salva» scarica.
  if (browserType === webkit) await page.addInitScript(() => {
    navigator.canShare = (d) => !!(d && d.files);
    navigator.share = async (d) => { window.__shared = await Promise.all(d.files.map(async (f) => ({ name: f.name, size: f.size, hash: [...new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('') }))); };
  });
  await page.route(`${BASE}/blob/photos/collaudo29/**`, (r) => r.fulfill({ status: 403, body: 'Store is blocked' })); // come lo store Blob sospeso
  const toasts = () => page.evaluate(() => window.__toasts || []);

  try {
    await page.goto(BASE + '/'); await sleep(800);
    await page.evaluate(() => { const t = toast; window.__toasts = []; window.toast = (m) => { window.__toasts.push(m); return t(m); }; });
    const locked = await page.evaluate(async () => ({ api: (await fetch('/api/db')).status, authed: S.authed }));
    check('senza codice resta bloccata', locked.api === 401 && locked.authed === false, `api ${locked.api}, authed ${locked.authed}`);

    await page.evaluate(() => settingsSheet());
    await page.fill('#s_code', 'sbagliato'); await page.tap('[data-a="activate"]'); await sleep(1500);
    const bad = await page.evaluate(() => ({ authed: S.authed, err: (document.querySelector('#s_err') || {}).textContent }));
    check('codice errato resta bloccata', bad.authed === false && !!bad.err, `authed ${bad.authed}, messaggio «${bad.err}»`);

    await page.fill('#s_code', CODE); await page.tap('[data-a="activate"]');
    const ok = await until(() => page.evaluate(() => S.authed && S.db.items.collaudo00 ? true : false));
    check('codice giusto sblocca e carica l\'archivio', !!ok);
    await page.evaluate(() => document.querySelectorAll('.sheet,.sheet-bg,[class*=sheet]').forEach((e) => e.remove()));

    // caricamento di una foto dalla galleria nella scheda
    const jpeg = Buffer.from(await page.evaluate(async () => {
      const c = Object.assign(document.createElement('canvas'), { width: 64, height: 48 }); const g = c.getContext('2d');
      g.fillStyle = '#3a6'; g.fillRect(0, 0, 64, 48); g.fillStyle = '#fff'; g.fillRect(8, 8, 20, 20);
      const b = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9)); return [...new Uint8Array(await b.arrayBuffer())];
    }));
    await page.evaluate((i) => openEdit(i), id); await sleep(300);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.tap('[data-act="gal-item"]')]);
    await chooser.setFiles({ name: 'prova.jpg', mimeType: 'image/jpeg', buffer: jpeg });
    const st = await until(async () => { const s = await state(); return (s.db.items[id].photos || []).length && s.files.some((f) => f.startsWith(`photos/${id}/`)) ? s : null; }, 15000);
    const photo = st && st.db.items[id].photos[0];
    const stored = photo && Buffer.from(await (await fetch(`${BASE}/__test/file?p=${encodeURIComponent(photo.url.replace(`${BASE}/blob/`, ''))}`)).arrayBuffer());
    check('foto caricata finisce nella scheda e nel deposito', !!(stored && stored.length > 100 && stored[0] === 0xff && stored[1] === 0xd8), photo ? `${photo.url.replace(BASE, '')}, ${stored.length} byte` : 'nessuna foto');
    await until(() => page.evaluate((i) => (S.db.items[i].photos || []).length > 0, id));

    // «Scarica tutto»: i file che arrivano al telefono sono identici alla foto in archivio
    await page.evaluate((i) => { go('items'); openEdit(i); }, id); await sleep(300);
    if (browserType === webkit) {
      await page.tap('[data-act="dl"]');
      const go = await until(() => page.$('[data-s="go"]'));
      if (go) await go.tap();
      const shared = await until(() => page.evaluate(() => window.__shared));
      check('Scarica tutto (iPhone): file uguali all\'archivio', !!(shared && shared.length === 1 && shared[0].hash === sha(stored)), shared ? `${shared[0].name}, ${shared[0].size} byte` : 'nessun file condiviso, avvisi: ' + (await toasts()).join(' / '));
    } else {
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }).catch(() => null), page.tap('[data-act="dl"]')]);
      const got = dl && fs.readFileSync(await dl.path());
      check('Scarica tutto (Chromium): file uguale all\'archivio', !!(got && sha(got) === sha(stored)), dl ? `${dl.suggestedFilename()}, ${got.length} byte` : 'nessun download');
    }

    // foto del vecchio Blob (403): messaggio chiaro, nessun file al telefono
    await page.evaluate(() => { window.__shared = null; window.__toasts = []; go('items'); openEdit('collaudo29'); }); await sleep(300);
    let dl403 = null; page.once('download', (d) => { dl403 = d; });
    await page.tap('[data-act="dl"]');
    const msg = await until(async () => (await toasts()).find((t) => /non disponibili/.test(t)) || '', 6000);
    await sleep(800);
    const sent = await page.evaluate(() => window.__shared);
    check('foto 403: messaggio e nessun file', !!msg && !sent && !dl403, `«${msg || (await toasts()).join(' / ')}»${sent ? ', file condivisi!' : ''}${dl403 ? ', download partito!' : ''}`);

    // scheda con i soli campi di base: un tasto porta a ⚙︎ → Campi della scheda (prova cieca 17/12: non li trovava)
    await page.evaluate(() => { LS.set('showFields', {}); go('items'); openEdit('collaudo05'); }); await sleep(300);
    const fb = await page.$('[data-act="fieldsettings"]'); if (fb) await fb.tap(); await sleep(300);
    const fs0 = await page.evaluate(() => { const e = document.querySelector('#s_fields'); if (!e) return null; const b = e.getBoundingClientRect(); return b.top >= 0 && b.top < innerHeight; });
    check('scheda di base: «Aggiungi brand, taglia, prezzo…» apre Campi della scheda', !!fb && fs0 === true, `tasto ${!!fb}, sezione visibile ${fs0}`);
    await page.evaluate(() => document.querySelectorAll('.sheet,.sheet-bg').forEach((e) => e.remove()));

    // modifica offline: resta in coda e si salva al ritorno della rete
    await page.evaluate(() => { go('items'); openEdit('collaudo05'); }); await sleep(300);
    await ctx.setOffline(true);
    const note = 'scritta offline ' + label;
    await page.fill('#f_description', note); await page.locator('#f_description').blur(); await sleep(1500);
    const before = (await state()).db.items.collaudo05.description;
    await ctx.setOffline(false); await page.evaluate(() => window.dispatchEvent(new Event('online')));
    const after = await until(async () => (await state()).db.items.collaudo05.description === note, 10000);
    check('modifica offline salvata al ritorno online', before !== note && !!after, `prima ${JSON.stringify(before || '')}, dopo ${after ? 'salvata' : 'non salvata'}`);

    // capi in vendita: elenco con giorni e cuori, ordinamento, scheda con Ripubblica, Ribassa e storico (niente coda)
    await page.evaluate(() => { history.replaceState(null, '', '/'); go('publish'); }); await sleep(300);
    check('Pubblica: niente riquadro «Da ripubblicare»', !(await page.$('#repost')) && !(await page.evaluate(() => document.body.textContent.includes('Da ripubblicare'))), '');
    await page.evaluate(() => go('items')); await sleep(200);
    await page.tap('[data-filter="online"]'); await sleep(200);
    await page.tap('[data-sort="giorni"]'); await sleep(200);
    const ls = await page.evaluate(() => ({ ids: [...document.querySelectorAll('.list [data-open]')].map((b) => b.dataset.open), oldest: items().filter((i) => i.status === 'online').sort((a, b) => onSince(a) - onSince(b))[0].id, txt: document.querySelector('[data-open="collaudo11"]')?.textContent || '', price: shown('price') }));
    check('Pubblicate: «Più vecchi» mette prima il più vecchio, riga con prezzo e giorni', ls.ids[0] === ls.oldest && /online da 90 giorni/.test(ls.txt) && /12 €/.test(ls.txt), `primo ${ls.ids[0]} (atteso ${ls.oldest}), «${ls.txt.replace(/\s+/g, ' ').trim()}»`);
    const giorni = await page.evaluate(() => [daysOn({ publishedAt: new Date().setHours(0, 0, 0, 0) - 1 }), daysOn({ publishedAt: Date.now() - 1000 })]);
    check('giorni online contati a calendario (ieri sera = 1, poco fa = 0)', giorni[0] === 1 && giorni[1] === 0, JSON.stringify(giorni));
    // cuori scritti a mano → salvati, nello storico, ordinamento «Più cuori»
    await page.evaluate(() => openEdit('collaudo13')); await sleep(300);
    await page.fill('#f_favs', '7'); await page.locator('#f_favs').blur(); await sleep(300);
    const fv = await until(async () => { const it = (await state()).db.items.collaudo13; return it.favs === '7' && (it.log || []).some((l) => l.e === 'favs' && l.v === '7') ? it : null; }, 10000);
    const hist13 = await page.evaluate(() => document.querySelector('.hist')?.textContent || '');
    check('scheda: cuori salvati e nello storico', !!fv && /Preferiti ♥ 7/.test(hist13) && /Pubblicato/.test(hist13), hist13.replace(/\s+/g, ' ').slice(0, 120));
    await page.evaluate(() => go('items')); await sleep(200); await page.tap('[data-sort="cuori"]'); await sleep(200);
    const first = await page.evaluate(() => document.querySelector('.list [data-open]')?.dataset.open);
    check('Pubblicate: «Più cuori» mette prima il capo con più cuori', first === 'collaudo13', `primo ${first}`);
    const warn = await page.evaluate(() => { go('copy', 'collaudo13'); const t = document.body.textContent; go('items'); return /riparte da 0 cuori/.test(t); });
    check('Ripubblica: avvisa che i cuori si perdono', warn, String(warn));
    // «Più vecchi» a parità di data: prima l'id Vinted più basso (modifica solo in pagina, poi ripristinata)
    await page.tap('[data-sort="giorni"]'); await sleep(200);
    const tie = await page.evaluate(() => {
      const a = S.db.items.collaudo13, b = S.db.items.collaudo14, F = ['publishedAt', 'repostedAt', 'vintedUrl'];
      const keep = [a, b].map((x) => F.map((f) => x[f]));
      Object.assign(a, { publishedAt: 1, repostedAt: 0, vintedUrl: 'https://www.vinted.it/items/200' });
      Object.assign(b, { publishedAt: 1, repostedAt: 0, vintedUrl: 'https://www.vinted.it/items/100' });
      go('items'); const ids = [...document.querySelectorAll('.list [data-open]')].map((x) => x.dataset.open).slice(0, 2);
      [a, b].forEach((x, i) => F.forEach((f, j) => { x[f] = keep[i][j]; })); go('items');
      return ids;
    });
    check('Pubblicate: «Più vecchi» a parità di data mette prima l\'id Vinted più basso', tie.join() === 'collaudo14,collaudo13', tie.join());
    // «Recenti» in Pubblicate = pubblicato da meno tempo, non ultima modifica
    await page.tap('[data-sort="recenti"]'); await sleep(200);
    const rec = await page.evaluate(() => ({ first: document.querySelector('.list [data-open]')?.dataset.open, newest: items().filter((i) => i.status === 'online').sort((a, b) => onSince(b) - onSince(a))[0].id }));
    check('Pubblicate: «Recenti» mette prima il pubblicato da meno tempo', rec.first === rec.newest, `primo ${rec.first} (atteso ${rec.newest})`);
    // Ripubblica dalla scheda (collaudo12 è recente: nessuna coda decide)
    const r0 = (await state()).db.items.collaudo12;
    await page.evaluate(() => openEdit('collaudo12')); await sleep(300);
    const eb = await page.evaluate(() => ({ rp: !!document.querySelector('[data-act="repost"][data-id="collaudo12"]'), copy: !!document.querySelector('[data-act="copymode"]') }));
    await page.tap('[data-act="repost"][data-id="collaudo12"]'); await sleep(300);
    const ev = await page.evaluate(() => ({ view: S.view, h: document.querySelector('.sub h2')?.textContent, old: !!document.querySelector('a[href$="-vecchio"]'), btn: !!document.querySelector('[data-act="reposted"]') }));
    await page.tap('[data-act="reposted"]'); await sleep(200);
    await page.fill('#rp_url', 'ftp://sbagliato'); await page.tap('.sheet [data-a="ok"]'); await sleep(200);
    const stillOpen = !!(await page.$('#rp_url'));
    const u12 = 'https://www.vinted.it/items/collaudo12-' + label.replace(/\W+/g, ''); // diverso per browser: il server è lo stesso
    await page.fill('#rp_url', u12); await page.tap('.sheet [data-a="ok"]');
    const r12 = await until(async () => { const it = (await state()).db.items.collaudo12; return it.vintedUrl === u12 ? it : null; }, 10000);
    check('scheda: «Ripubblica su Vinted» → copia → Ripubblicato salva link, conteggio, storico', eb.rp && !eb.copy && ev.view === 'copy' && ev.h === 'Ripubblica su Vinted' && ev.btn && stillOpen && !!r12 && r12.reposts === (+r0.reposts || 0) + 1 && r12.repostedAt > (r0.repostedAt || 0) && r12.log.some((l) => l.e === 'repost'), JSON.stringify({ ...eb, ...ev, stillOpen, reposts: r12?.reposts }));
    // Ribassa di 1 € dalla scheda
    await page.evaluate(() => openEdit('collaudo14')); await sleep(300);
    const p0 = (await state()).db.items.collaudo14.price, exp = await page.evaluate((p) => minusOne(p), p0);
    await page.tap('[data-act="pricedrop"][data-id="collaudo14"]'); await sleep(200); await page.tap('.sheet [data-a="si"]');
    const ds = await until(async () => { const it = (await state()).db.items.collaudo14; return it.price === exp ? it : null; }, 10000);
    check('scheda: Ribassa di 1 € salva prezzo e storico', !!ds && ds.priceDropAt && ds.log.some((l) => l.e === 'drop' && l.v === exp), ds ? `${p0} → ${ds.price}` : 'non salvato');
    await page.evaluate(() => go('items')); await sleep(200);

    // avvisi: calendario in abbonamento con token
    const tok0 = (await state()).db.settings.calToken;
    await page.evaluate(() => settingsSheet()); await sleep(300);
    await page.tap('[data-a="calnew"]'); await sleep(200);
    if (await page.$('.sheet [data-a="si"]')) await page.tap('.sheet [data-a="si"]'); // il secondo browser rigenera: conferma revoca
    const tok = await until(async () => { const t = (await state()).db.settings.calToken; return t && t !== tok0 ? t : null; }, 10000);
    const link = await page.evaluate(() => document.querySelector('#s_cal a')?.getAttribute('href') || '');
    const cal = tok ? await (await fetch(`${BASE}/api/calendario?k=${tok}`)).text() : '';
    const oldCode = tok0 ? (await fetch(`${BASE}/api/calendario?k=${tok0}`)).status : 404;
    check('avvisi: token nuovo, link webcal, calendario con avvisi, vecchio link revocato', !!tok && link === `webcal://localhost:${PORT}/calendario.ics?k=${tok}` && /BEGIN:VCALENDAR[\s\S]*TRIGGER:PT0S/.test(cal) && oldCode === 404 && (await fetch(`${BASE}/api/calendario?k=sbagliato`)).status === 404, `${(cal.match(/BEGIN:VEVENT/g) || []).length} avvisi, vecchio ${oldCode}`);
    await page.evaluate(() => { document.querySelectorAll('.sheet-bg').forEach((b) => b.remove()); go('publish'); }); await sleep(300);
    check('nessun errore JavaScript', !errors.length, errors.join(' | '));
  } catch (e) {
    check('esecuzione', false, e.message.split('\n')[0]);
  }
  await browser.close();
}

await run('WebKit · iPhone 13', webkit, { executablePath: WEBKIT }, devices['iPhone 13'], 'collaudo01');
await run('Chromium · 390 px', chromium, { executablePath: CHROME }, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, 'collaudo02');

// lista ferma e ritorno allo stesso punto, sull'archivio di prova
const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'collaudo-')), 'db.json');
fs.writeFileSync(dbFile, JSON.stringify((await state()).db));
srv.kill();
console.log('\n== reorder-check ==');
const rc = spawnSync('node', ['test/reorder-check.mjs'], { env: { ...process.env, DB: dbFile, CHROME }, stdio: 'inherit' });
results.push(rc.status === 0);

const fails = results.filter((r) => !r).length;
console.log(`\n${fails ? 'FAIL' : 'PASS'}: ${results.length - fails}/${results.length}`);
process.exit(fails ? 1 : 0);
