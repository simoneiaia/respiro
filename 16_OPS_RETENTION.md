# 16 · Ops retention Respiro

Promemoria operativo per il titolare.

## Cosa fare ogni mese

1. Apri la cartella locale del progetto (clone di `github.com/simoneiaia/respiro`, aggiornato con `git pull`).
2. Esegui dry-run:
   ```bash
   npm run retention:audit
   ```
3. Controlla il report in `scripts/reports/retention-*.json`
4. Se ci sono scaduti / inattivi, applica:
   ```bash
   npm run retention:apply
   ```

Niente email di preavviso individuale: la privacy (v3.2) è già l’informazione art. 13.

## Policy (privacy v3.2)

| Dato | Retention | Azione |
|------|-----------|--------|
| Risultati salvati | max 24 mesi dalla creazione | delete automatico con `--apply` |
| Account inattivo | 24 mesi senza attività | delete automatico doc utente + risultati (Auth se service account) |

**Attività dell'account** = data più recente tra: ultimo accesso registrato dall'app (`users.last_login_at`, aggiornato al massimo una volta al giorno), altre date del documento `users`, ultimo risultato salvato, metadati Firebase Auth (`lastSignInTime`, `lastRefreshTime`, `creationTime`). Account senza nessuna data: mai cancellati, segnalati nel report. Logica in `scripts/retention-core.mjs`, testata in `scripts/__tests__/`.

Il report contiene solo identificativi tecnici (nessuna email). Resta in `scripts/reports/`, escluso da git: cancellalo dopo il controllo.

## Credenziali script

- Basta `firebase login` (token CLI, rinnovato in automatico se scaduto). Lo script legge Firestore e Firebase Auth via REST e, con `--apply`, cancella anche l'account Auth degli inattivi. Nessun service account necessario.
- In alternativa: service account in `GOOGLE_APPLICATION_CREDENTIALS` (Admin SDK), stesso comportamento.
- Se Auth non è leggibile il report lo dice con una riga ATTENZIONE.

Verificato il 2026-12-12: lettura di 4 account Auth e permesso di cancellazione su Auth e Firestore (prova su id inesistente, nessun dato toccato).

## Backup

Verificato il 2026-12-12: nessun backup programmato, Point In Time Recovery disattivato, version retention 1 ora. I dati cancellati non sopravvivono in copie: coerente con la policy. Se in futuro attivi backup o PITR, aggiorna privacy e questa pagina.

## App

- URL: https://respiro-benessere.web.app
- Progetto Firebase: `respiro-benessere`
