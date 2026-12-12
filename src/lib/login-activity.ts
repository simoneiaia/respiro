/**
 * Ultimo accesso dell'account, usato solo per la retention per inattività (privacy v3.2).
 * Si aggiorna al massimo una volta ogni 24 ore per non scrivere a ogni pagina.
 */
export const LOGIN_RECORD_INTERVAL_MS = 24 * 60 * 60 * 1000;

export function shouldRecordLogin(lastLoginAt: unknown, now: Date = new Date()): boolean {
  if (typeof lastLoginAt !== "string") return true;
  const last = new Date(lastLoginAt);
  if (Number.isNaN(last.getTime())) return true;
  // Data nel futuro (orologio sbagliato): riscrivi con quella corrente.
  if (last.getTime() > now.getTime()) return true;
  return now.getTime() - last.getTime() >= LOGIN_RECORD_INTERVAL_MS;
}
