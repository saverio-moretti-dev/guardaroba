// Da eseguire nella pagina del PROPRIO profilo Vinted (www.vinted.it/member/<id>), sessione aperta in Chrome.
// Seleziona il filtro «Attivi» (solo se c'è: nella vista pubblica, senza login, manca e la lista è già degli annunci
// visibili), scorre la pagina come farebbe una persona finché tutti gli annunci sono caricati,
// e scarica vinted-elenco.json in ~/Downloads: [{id, title, price, status}] (status = etichetta tipo «Riservato», o '').
const f = (k) => document.querySelector(`[data-testid="closet-seller-filters-${k}"]`);
const on = () => f('active').getAttribute('aria-pressed') === 'true'; // il filtro è un interruttore: un clic in più lo spegne
if (f('active')) {
  if (!on()) { f('active').click(); await new Promise((r) => setTimeout(r, 3000)); }
  if (!on()) throw new Error('filtro «Attivi» non selezionato: controllare la pagina');
}
const links = () => [...document.querySelectorAll('[data-testid^="product-item-id-"][data-testid$="--overlay-link"]')];
// scorrere a passi come una persona: il salto diretto in fondo non fa caricare le pagine successive (40 su 46)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let prev = -1;
for (let i = 0; i < 20 && links().length !== prev; i++) {
  prev = links().length;
  for (let y = 0; y < document.body.scrollHeight; y += 400) { window.scrollTo(0, y); await sleep(250); }
  await sleep(4000);
}
if ([...document.querySelectorAll('[data-testid$="--status-text"]')].some((x) => /bozza/i.test(x.innerText)))
  throw new Error('nella lista ci sono bozze: filtro «Attivi» non applicato');
const all = links().map((a) => {
  const id = a.dataset.testid.match(/product-item-id-(\d+)/)[1];
  const q = (s) => document.querySelector(`[data-testid="product-item-id-${id}--${s}"]`)?.innerText.trim() || '';
  // il titolo sta nel title del link o, nella vista pubblica, nell'alt della foto: «Titolo, brand: …, condizioni: …»
  const t = a.title || document.querySelector(`[data-testid="product-item-id-${id}--image--img"]`)?.alt || '';
  return { id, title: t.split(', brand:')[0].split(', condizioni:')[0], price: q('price-text'), status: q('status-text') };
});
// «Venduto» fuori; «Riservato» resta (ancora in vendita) ma si segnala
const sold = all.filter((x) => /vendut/i.test(x.status)), items = all.filter((x) => !sold.includes(x));
const held = items.filter((x) => /riservat/i.test(x.status));
// totale dichiarato dal profilo meno i venduti: se non torna, l'elenco è incompleto (allinea.mjs lo controlla)
const count = Number(document.documentElement.innerHTML.replace(/\\"/g, '"').match(/"item_count":(\d+)/)?.[1]) || null;
const tot = count && count - sold.length;
const a = document.createElement('a');
a.href = URL.createObjectURL(new Blob([JSON.stringify({ at: new Date().toISOString(), total: tot, items })], { type: 'application/json' }));
a.download = 'vinted-elenco.json';
a.click();
`${items.length} annunci attivi letti${tot ? ', attesi ' + tot + ' (profilo ' + count + ' meno ' + sold.length + ' venduti)' : ''}` +
  (held.length ? `\nRiservati (tenuti): ${held.map((x) => x.id + ' ' + x.title).join('; ')}` : '');
