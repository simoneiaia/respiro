# Stato

Ultimo aggiornamento: 2026-12-12

## 2026-12-12 · Check retention, correzione inattività, deploy
Check mensile in dry-run: 1 risultato, 1 documento users, 0 scaduti, 0 inattivi. Nessuna cancellazione. Backup Firestore: nessuno programmato, PITR disattivato (coerente con la policy); regione `nam5`.

PR #14 unita a main e pubblicata su Firebase Hosting (solo hosting, regole Firestore invariate). Corregge: (1) inattività basata su `users.updated_at`, aggiornato solo dalle preferenze promemoria, che avrebbe cancellato utenti attivi; (2) account Auth senza documento `users` mai valutati e account Auth mai cancellati con token CLI. Ora l'app registra `last_login_at` (max 1 volta al giorno) e lo script usa la data più recente tra documento, ultimo risultato e Auth. Report senza email.

Verifiche: TypeScript, 30 test, build con config Firebase di produzione (stesso appId del sito precedente), dry-run sul progetto reale. Online: home e /accedi caricano, pulsante Google presente, nessun errore console, bundle pubblicato contiene `last_login_at`.

Copia locale per il job mensile: `~/Documents/respiro` (con `.env.production.local`, ignorato da git). Evento calendario mensile aggiornato con il nuovo percorso e i passi.

Build di deploy: serve `.env.production.local` con la config web (`firebase apps:sdkconfig WEB --project respiro-benessere`). Senza, la build esce senza login.

Dopo (stesso giorno): PR #15 (websocket-driver 0.8.3, avvisi Dependabot a zero) unita e ripubblicata. PR #16: lo script legge e cancella gli account Firebase Auth via REST con il token di `firebase login` (rinnovato in automatico): nessun service account necessario. Prima 3 account Auth su 4 erano fuori controllo perché senza documento `users`. Permesso di cancellazione provato su id inesistente, nessun dato toccato. 33 test.

Collaudo reale con account Google del proprietario: login riuscito, documento `users` creato con `last_login_at` e promemoria spenti, storico visibile in dashboard; ricaricando la pagina nessuna nuova scrittura (limite giornaliero ok). Audit dopo il collaudo: 1 risultato, 2 documenti users, 4 account Auth, 0 inattivi.

Note minori: in console compaiono avvisi Cross-Origin-Opener-Policy del popup Google (noti, non bloccano il login). `--apply` non ancora eseguito su casi reali: nessun dato scaduto o inattivo esistente.

## Progetto
Respiro è un self-check orientativo per maggiorenni, non una scala clinica validata. Frontend Next.js 16 / React 19 con export statico su Firebase Hosting; Google Sign-In e storico facoltativo Firestore. App: https://respiro-benessere.web.app.

## Integrazione PR #10 e #11
PR #10 e #11 unite a main su richiesta del proprietario. Conflitti risolti solo nei file di contesto, mantenendo entrambe le serie di decisioni. Il contenuto combinato su main coincide con quello verificato prima dei merge.

Verifiche finali passate: TypeScript, build frontend, 15 test frontend, build Functions, 12 test Functions, sintassi script retention, audit frontend di produzione e audit completo Functions senza vulnerabilità segnalate. Checkout main pulito e sincronizzato dopo la chiusura documentale.

- PR #10: messaggio sul benessere psicologico, nome Respiro mantenuto, link GitHub/MIT; affidabilità risultato, note ed export; UX e accessibilità della compilazione e respirazione. Frontend già pubblicato e percorso anonimo verificato anche online.
- PR #11: Node 22, Firebase Admin 14.5.1 e Functions 7.4.0; migrazione SDK anche nello script retention; log senza identificativi, test dei promemoria e dipendenze corrette. Audit functions passato a zero vulnerabilità.

## Email disattivate
Decisione esplicita: solo promemoria in app. Non abilitare API, distribuire lo scheduler o configurare invii email. La sola funzione nel codice è uno scheduler email, non un job di retention. Service Usage ha restituito DISABLED per Functions, Run e Scheduler; gli inventari 403 SERVICE_DISABLED non certificano l’assenza di risorse storiche. La configurazione Functions resta separata da Hosting e non ci sono workflow GitHub nel repository che la distribuiscano al merge. Stato DISABLED di tutte e tre le API riconfermato dopo i merge. Nessun deploy Functions eseguito.

## Verifiche e limiti
Frontend: 15 test, TypeScript, build e percorso anonimo collaudati. Functions: installazione pulita, build e 12 test sintetici, audit completo senza vulnerabilità. Nessuna email inviata e nessun dato reale letto o cancellato.

Restano fuori da questa chiusura il collaudo autenticato con account reale (login/storico/cancellazione) e la verifica operativa della retention. Non dichiararli verificati. Un’eventuale futura attivazione email richiede nuova indicazione esplicita.

Rapporti: `docs/VERIFICA-2026-11-27.md`, `docs/VERIFICA-FUNCTIONS-2026-11-27.md`.
