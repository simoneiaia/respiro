/**
 * Logica pura della retention GDPR di Respiro (privacy v3.2).
 * Nessun accesso a rete o Firebase: usata da retention-audit.mjs e dai test.
 *
 * Ultima attività di un account = la data più recente tra:
 * - ultimo accesso registrato dall'app (users.last_login_at)
 * - altre date del documento users (updated_at, created_at, ...)
 * - ultimo risultato salvato dall'utente (assessments.created_at)
 * - metadati Firebase Auth (lastSignInTime, lastRefreshTime, creationTime), se disponibili
 */

const USER_DOC_DATE_FIELDS = [
  "last_login_at",
  "last_access_at",
  "updated_at",
  "created_at",
  "reminder_enabled_at",
];

const AUTH_DATE_FIELDS = ["lastSignInTime", "lastRefreshTime", "creationTime"];

export function addMonths(date, months) {
  const d = new Date(date);
  d.setMonth(d.getMonth() + months);
  return d;
}

/** Accetta stringa ISO/RFC, Date o Timestamp Firestore. Ritorna Date valida o null. */
export function parseDate(value) {
  if (value == null || value === "") return null;
  let d;
  if (value instanceof Date) d = value;
  else if (typeof value?.toDate === "function") d = value.toDate();
  else d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function maxDate(dates) {
  const valid = dates.filter(Boolean);
  if (valid.length === 0) return null;
  return new Date(Math.max(...valid.map((d) => d.getTime())));
}

/**
 * Converte un utente dell'API REST Identity Toolkit (accounts:batchGet)
 * nel formato { uid, metadata } usato da findInactiveUsers.
 * lastLoginAt e createdAt sono millisecondi in stringa, lastRefreshAt è ISO.
 */
export function authUserFromRest(u) {
  const ms = (v) => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
  return {
    uid: u.localId,
    metadata: {
      lastSignInTime: ms(u.lastLoginAt),
      creationTime: ms(u.createdAt),
      lastRefreshTime: u.lastRefreshAt ?? null,
    },
  };
}

/**
 * @param {{id: string, data: object}[]} assessments
 * @param {Date} cutoff
 */
export function classifyAssessments(assessments, cutoff) {
  const expired = [];
  const invalidDate = [];
  for (const { id, data } of assessments) {
    const created = parseDate(data?.created_at);
    if (!created) {
      invalidDate.push({ id, user_id: data?.user_id ?? null });
      continue;
    }
    if (created < cutoff) {
      expired.push({ id, user_id: data?.user_id ?? null, created_at: created.toISOString() });
    }
  }
  return { expired, invalidDate };
}

/** Mappa user_id -> data dell'ultimo risultato salvato. */
export function latestAssessmentByUser(assessments) {
  const out = new Map();
  for (const { data } of assessments) {
    const uid = data?.user_id;
    const created = parseDate(data?.created_at);
    if (!uid || !created) continue;
    const prev = out.get(uid);
    if (!prev || created > prev) out.set(uid, created);
  }
  return out;
}

export function lastActivity({ userData, authMetadata, latestAssessment }) {
  const dates = [];
  for (const f of USER_DOC_DATE_FIELDS) dates.push(parseDate(userData?.[f]));
  for (const f of AUTH_DATE_FIELDS) dates.push(parseDate(authMetadata?.[f]));
  dates.push(latestAssessment ?? null);
  return maxDate(dates);
}

/**
 * Trova gli account inattivi.
 *
 * @param {object} p
 * @param {{id: string, data: object}[]} p.users  documenti Firestore `users`
 * @param {{uid: string, metadata?: object}[] | null} p.authUsers  utenti Firebase Auth;
 *   null quando non leggibili (token CLI): in quel caso gli account senza documento
 *   `users` non sono valutati e lo si dichiara nel report.
 * @param {{id: string, data: object}[]} p.assessments
 * @param {Date} p.cutoff
 */
export function findInactiveUsers({ users, authUsers, assessments, cutoff }) {
  const latest = latestAssessmentByUser(assessments);
  const docs = new Map(users.map((u) => [u.id, u.data]));
  const auth = new Map((authUsers ?? []).map((u) => [u.uid, u.metadata ?? {}]));
  const ids = new Set([...docs.keys(), ...auth.keys()]);

  const inactive = [];
  const undetermined = [];
  for (const id of ids) {
    const activity = lastActivity({
      userData: docs.get(id),
      authMetadata: auth.get(id),
      latestAssessment: latest.get(id),
    });
    const sources = { firestore_doc: docs.has(id), auth_user: auth.has(id) };
    if (!activity) {
      // Nessuna data affidabile: mai cancellare alla cieca.
      undetermined.push({ id, ...sources });
      continue;
    }
    if (activity < cutoff) {
      inactive.push({ id, last_activity_at: activity.toISOString(), ...sources });
    }
  }
  return { inactive, undetermined };
}
