# Strumenti Vinted → Guardaroba

Piccoli script per tenere l'app allineata agli annunci **attivi** del proprio profilo Vinted, che restano la
versione di riferimento: titolo, descrizione, foto e prezzo si copiano da Vinted verso l'app, mai al contrario.
I venduti e le bozze di Vinted non si riportano.

**Fuori dal lavoro di tutti i giorni (dal 04/12/2026).** Gli annunci nuovi nascono nell'app e si copiano su
Vinted a mano, anche quando si ripubblicano («Pubblica → Da ripubblicare»): l'app ha già tutto. Questi script
leggono il proprio profilo Vinted in modo semi-automatico, cosa che le condizioni di Vinted non ammettono alla
lettera: si usano solo per casi rari, lanciati a mano, mai programmati.

## Cosa serve
- Chrome con il proprio account Vinted già aperto. Gli script di raccolta girano nella pagina, nel browser
  dell'utente: nessuna password viene letta o salvata.
- Un file `.env.local` nella radice della repo (escluso da git) con l'indirizzo dell'app (`APP_URL`) e quello
  del proprio profilo Vinted (`VINTED_PROFILE`), più il codice d'accesso dell'app (`APP_CODE`, lo stesso impostato su
  Vercel): senza, le API dell'archivio rispondono 401. Tutti restano fuori dalla repo pubblica.
- La cartella `vinted-articoli/` (esclusa da git) dove finiscono testi e foto scaricati.

## Allineamento in cinque passi
1. **Elenco**: con il profilo aperto, eseguire `elenco.js` nella console della pagina. Attiva il filtro «Attivi»,
   scorre la pagina a passi e scarica `vinted-elenco.json`. Il numero letto deve coincidere con quello dichiarato
   dal profilo; altrimenti si rilancia.
2. **Differenze**: `node tools/vinted-import/allinea.mjs --diff` stampa gli annunci nuovi o con titolo cambiato.
   Una descrizione cambiata a titolo uguale non si vede: quell'id si passa a mano al passo 3.
3. **Scaricamento**: mettere gli id in `IDS` dentro `estrai.js` (al massimo 5 per volta) ed eseguirlo nella
   pagina Vinted; scarica un json per annuncio, uno ogni 5 secondi. Poi, per ogni file scaricato:
   `python3 -I tools/vinted-import/salva_articolo.py <file>` crea `vinted-articoli/<id>-<titolo>/` con
   `testo.txt` e le foto `01.jpg…`. Ripetere 2–3 finché non resta niente da scaricare.
4. **App**: `node tools/vinted-import/allinea.mjs --dry` mostra cosa cambierebbe; senza `--dry` applica,
   prima su un solo articolo e poi su tutti. Abbina gli articoli per link Vinted (la prima volta per titolo),
   aggiorna testi, prezzo e stato «Pubblicata»; le foto si ricaricano solo se il numero è diverso e le vecchie
   vanno nel cestino dell'app per 30 giorni. Gli articoli pubblicati nell'app ma non più attivi su Vinted
   vengono solo elencati: venduti o ritirati lo decide una persona.
5. **Verifica**: rilanciare `--dry`, che deve dire «Nuovi 0, aggiornati 0».

**Senza login (vista pubblica, dal 13/12/2026).** `elenco.js` ed `estrai.js` funzionano anche sul profilo pubblico, ma
Vinted dà solo foto ridotte (f800). In quel caso `allinea.mjs` va lanciato **sempre** con `--foto-ridotte` (non
sostituisce le foto già nell'app, segna le schede nuove); senza, rimpiazzerebbe con le ridotte le foto originali di
ogni scheda con un numero di foto diverso. Gli abbinamenti decisi guardando le foto si passano con
`--abbina <idVinted>=<idApp>`. Flag sempre scritti per intero (in zsh `$VAR` non si spezza in più argomenti) e
prova a vuoto con la stessa identica riga più `--dry`.

## Spostare le foto su Cloudinary
`foto-cloudinary.mjs` ricarica su Cloudinary le foto degli articoli Vinted usando le copie in `vinted-articoli/`
(gli stessi file caricati la prima volta) e sostituisce gli indirizzi nell'app. Tocca un articolo solo se numero,
dimensione e ordine delle foto coincidono; senza `--go` è solo una prova. Prima di ogni modifica salva una mappa
vecchio → nuovo, che `--undo <mappa>` usa per tornare indietro entro i 30 giorni del cestino.
`verifica-cloudinary.py` controlla poi ordine, numero e contenuto di ogni foto spostata.

## Cuori (preferiti ♥)
1. Dal proprio Chrome, anche senza login, aprire `vinted.it/member/<id profilo>`, scorrere fino in fondo e leggere
   da ogni card `data-testid="product-item-id-<id>--favourite"` il numero in `favourite-count-text` (assente = 0).
   Salvarlo in `vinted-articoli/cuori.json` come `{"at": "<ISO>", "cuori": {"<idVinted>": "N"}}`. Solo lettura.
2. `node tools/vinted-import/cuori.mjs --dry`, poi senza `--dry` (dati veri). Scrive `favs` e una voce «Preferiti ♥»
   nello storico solo se il numero è cambiato; elenca i capi «Pubblicata» che non sono più sul profilo.

## Date di pubblicazione
1. Per ogni annuncio attivo leggere il campo «Caricato» della pagina pubblica (`data-testid="item-attributes-upload_date"`,
   senza login, una pagina ogni 8-12 s) in `vinted-articoli/date.json` = `{"at": "<ISO>", "date": {"<idVinted>": "3 mesi fa"}}`.
2. `node tools/vinted-import/date.mjs --dry`, poi senza `--dry`. È una stima per difetto: vedi il commento in testa allo script.

## Export dati Vinted (offerte, chat, storico) — formato ancora da vedere
1. Vinted (loggati) → Impostazioni → Privacy → «Scarica i miei dati». Arriva una mail con un link a uno zip
   (può volerci tempo; il link scade).
2. Salvare lo zip in `vinted-articoli/export/` (fuori da git) e scompattarlo lì.
3. Solo allora si scrive l'import: prima si guardano i file veri (nomi, campi, date, come compaiono offerte e
   id degli annunci), poi uno script come `cuori.mjs` con `--dry`. Il formato non va indovinato prima.

## Cose imparate
- Nella pagina di un annuncio sono visibili solo le prime 5 foto: l'elenco completo sta nei dati dell'annuncio.
- I dati si scaricano come file json invece di copiarli dalla console: i testi lunghi e gli URL firmati si
  troncano.
- Il filtro «Attivi» è un interruttore: cliccarlo da acceso lo spegne. `elenco.js` controlla `aria-pressed`.
- Saltare in fondo alla pagina non carica tutti gli annunci: bisogna scorrere a passi.
- Alcuni annunci non hanno il blocco `ld+json`: `estrai.js` ripiega su `<title>` e sui dati della pagina.
- Le foto arrivano in webp alla risoluzione caricata in origine e diventano JPG con `sips` (macOS).
- Vinted non ammette la raccolta automatica: solo il proprio profilo, dal proprio browser, a ritmo umano, mai
  chiamate dirette alle sue API.
- Il numero di cuori sta anche nei dati della pagina annuncio (`favourite_count` vicino a `item_id`), ma la
  griglia del profilo li dà tutti in una pagina sola. Gli annunci venduti spariscono dalla griglia.
- «Caricato» non è sempre la data di creazione: annunci con id vicini (nati insieme) mostrano «3 settimane» e
  «4 mesi». L'id dell'annuncio invece cresce nel tempo ed è affidabile per l'ordine.
- Sul piano gratuito di Vercel Blob ogni foto costava una scrittura (limite 2.000 al mese): è uno dei motivi per
  cui le foto ora stanno su Cloudinary.
