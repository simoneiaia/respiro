#!/usr/bin/env node
/**
 * Audit (e opzionale purge) retention GDPR per Respiro.
 *
 * Policy (privacy v3.2):
 * - assessments: max 24 mesi dalla created_at
 * - account inattivi: 24 mesi senza attività (vedi scripts/retention-core.mjs)
 * - --apply cancella assessment scaduti + account inattivi, senza preavviso email
 *   (la privacy v3.2 è il preavviso generale art. 13)
 *
 * Uso:
 *   npm run retention:audit              # dry-run
 *   npm run retention:apply              # purge automatica
 *   node scripts/retention-audit.mjs --json
 *
 * Credenziali (in ordine):
 *   1. GOOGLE_APPLICATION_CREDENTIALS (service account), via Admin SDK.
 *   2. Token da `firebase login` (~/.config/configstore/firebase-tools.json), via REST.
 *      Se scaduto viene rinnovato in automatico eseguendo la CLI firebase.
 * Entrambe le modalità leggono Firestore e Firebase Auth e cancellano anche l'account Auth
 * degli inattivi.
 */

import { createRequire } from "module";
import { execSync } from "child_process";
import { writeFileSync, mkdirSync, readFileSync, existsSync } from "fs";
import { dirname, join } from "path";
import { homedir } from "os";
import { fileURLToPath } from "url";
import {
  addMonths,
  authUserFromRest,
  classifyAssessments,
  findInactiveUsers,
} from "./retention-core.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

const APPLY = process.argv.includes("--apply");
const AS_JSON = process.argv.includes("--json");
const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || "respiro-benessere";
const ASSESSMENT_MONTHS = Number(process.env.RETENTION_ASSESSMENT_MONTHS || 24);
const INACTIVITY_MONTHS = Number(process.env.RETENTION_INACTIVITY_MONTHS || 24);

const CLI_CONFIG = join(homedir(), ".config/configstore/firebase-tools.json");

function readCliTokens() {
  if (!existsSync(CLI_CONFIG)) return null;
  try {
    return JSON.parse(readFileSync(CLI_CONFIG, "utf8"))?.tokens ?? null;
  } catch {
    return null;
  }
}

/** Token di `firebase login`; se scade entro 2 minuti lo rinnova lanciando la CLI. */
function loadFirebaseCliToken() {
  let tokens = readCliTokens();
  if (!tokens?.access_token) return null;
  const expiresAt = Number(tokens.expires_at || 0);
  if (!expiresAt || expiresAt - Date.now() < 120_000) {
    try {
      execSync("npx --yes firebase-tools projects:list", { stdio: "ignore" });
      tokens = readCliTokens();
    } catch {
      /* se il rinnovo fallisce la chiamata REST restituirà 401 con messaggio chiaro */
    }
  }
  return tokens?.access_token || null;
}

function firestoreValue(v) {
  if (v == null) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("booleanValue" in v) return v.booleanValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("nullValue" in v) return null;
  if ("mapValue" in v) {
    const out = {};
    for (const [k, val] of Object.entries(v.mapValue.fields || {})) {
      out[k] = firestoreValue(val);
    }
    return out;
  }
  if ("arrayValue" in v) {
    return (v.arrayValue.values || []).map(firestoreValue);
  }
  return null;
}

function docToObject(doc) {
  const data = {};
  for (const [k, v] of Object.entries(doc.fields || {})) data[k] = firestoreValue(v);
  return { id: doc.name.split("/").pop(), data };
}

/** Backend REST con token CLI: Firestore + Firebase Auth (Identity Toolkit). */
function restBackend(accessToken) {
  const base = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
  const headers = { Authorization: `Bearer ${accessToken}` };
  const idt = `https://identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts`;
  return {
    name: "firebase-cli-token",
    async list(collectionId) {
      const docs = [];
      let pageToken = "";
      do {
        const url = new URL(`${base}/${collectionId}`);
        url.searchParams.set("pageSize", "300");
        if (pageToken) url.searchParams.set("pageToken", pageToken);
        const res = await fetch(url, { headers });
        if (!res.ok) {
          throw new Error(`Firestore REST ${collectionId}: ${res.status} ${await res.text()}`);
        }
        const json = await res.json();
        for (const doc of json.documents || []) docs.push(docToObject(doc));
        pageToken = json.nextPageToken || "";
      } while (pageToken);
      return docs;
    },
    async remove(collectionId, id) {
      const res = await fetch(`${base}/${collectionId}/${id}`, { method: "DELETE", headers });
      if (!res.ok) {
        throw new Error(`Delete ${collectionId}/${id}: ${res.status} ${await res.text()}`);
      }
    },
    async listAuthUsers() {
      const out = [];
      let pageToken = "";
      do {
        const url = new URL(`${idt}:batchGet`);
        url.searchParams.set("maxResults", "1000");
        if (pageToken) url.searchParams.set("nextPageToken", pageToken);
        const res = await fetch(url, { headers });
        if (!res.ok) throw new Error(`Auth REST batchGet: ${res.status} ${await res.text()}`);
        const json = await res.json();
        for (const u of json.users || []) out.push(authUserFromRest(u));
        pageToken = json.nextPageToken || "";
      } while (pageToken);
      return out;
    },
    async deleteAuthUser(uid) {
      const res = await fetch(`${idt}:delete`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ localId: uid }),
      });
      if (!res.ok) throw new Error(`Auth REST delete: ${res.status} ${await res.text()}`);
    },
  };
}

/** Backend Admin SDK con service account: Firestore + Firebase Auth. */
function adminBackend() {
  const functionsRequire = createRequire(join(ROOT, "functions/package.json"));
  const { getApps, initializeApp } = functionsRequire("firebase-admin/app");
  const { getFirestore } = functionsRequire("firebase-admin/firestore");
  const { getAuth } = functionsRequire("firebase-admin/auth");
  if (!getApps().length) initializeApp({ projectId: PROJECT_ID });
  const db = getFirestore();
  const auth = getAuth();
  return {
    name: "firebase-admin",
    async list(collectionId) {
      const snap = await db.collection(collectionId).get();
      return snap.docs.map((d) => ({ id: d.id, data: d.data() }));
    },
    async remove(collectionId, id) {
      await db.collection(collectionId).doc(id).delete();
    },
    async listAuthUsers() {
      const out = [];
      let pageToken;
      do {
        const page = await auth.listUsers(1000, pageToken);
        for (const u of page.users) out.push({ uid: u.uid, metadata: u.metadata });
        pageToken = page.pageToken;
      } while (pageToken);
      return out;
    },
    async deleteAuthUser(uid) {
      await auth.deleteUser(uid);
    },
  };
}

async function run(backend) {
  const now = new Date();
  const cutoffAssessments = addMonths(now, -ASSESSMENT_MONTHS);
  const cutoffInactivity = addMonths(now, -INACTIVITY_MONTHS);

  const assessments = await backend.list("assessments");
  const users = await backend.list("users");
  const authUsers = backend.listAuthUsers ? await backend.listAuthUsers() : null;

  const { expired, invalidDate } = classifyAssessments(assessments, cutoffAssessments);
  const { inactive, undetermined } = findInactiveUsers({
    users,
    authUsers,
    assessments,
    cutoff: cutoffInactivity,
  });

  const warnings = [];
  if (!authUsers) {
    warnings.push(
      "Firebase Auth non letto (token CLI): account senza documento users non valutati; " +
        "gli account Auth degli inattivi vanno eliminati in Console. Usa GOOGLE_APPLICATION_CREDENTIALS.",
    );
  }
  if (invalidDate.length) {
    warnings.push(`${invalidDate.length} risultati con created_at mancante o non valida: controlla a mano.`);
  }
  if (undetermined.length) {
    warnings.push(`${undetermined.length} account senza alcuna data di attività: non cancellati, controlla a mano.`);
  }

  // Report minimizzato: solo identificativi tecnici, nessuna email o contenuto.
  const report = {
    generated_at: now.toISOString(),
    project_id: PROJECT_ID,
    mode: APPLY ? "apply" : "dry-run",
    auth: backend.name,
    auth_users_checked: Boolean(authUsers),
    policy: {
      assessment_max_months: ASSESSMENT_MONTHS,
      inactivity_months: INACTIVITY_MONTHS,
      assessment_cutoff: cutoffAssessments.toISOString(),
      inactivity_cutoff: cutoffInactivity.toISOString(),
      prior_notice_required: false,
    },
    counts: {
      assessments_scanned: assessments.length,
      assessments_expired: expired.length,
      assessments_invalid_date: invalidDate.length,
      users_docs_scanned: users.length,
      auth_users_scanned: authUsers ? authUsers.length : null,
      users_inactive: inactive.length,
      users_undetermined: undetermined.length,
    },
    expired_assessments: expired,
    invalid_date_assessments: invalidDate,
    inactive_users: inactive,
    undetermined_users: undetermined,
    warnings,
    actions_taken: [],
  };

  if (APPLY) {
    const deleted = new Set();
    const removeAssessment = async (id, type, extra = {}) => {
      if (deleted.has(id)) return;
      await backend.remove("assessments", id);
      deleted.add(id);
      report.actions_taken.push({ type, id, ...extra });
    };
    for (const item of expired) {
      await removeAssessment(item.id, "deleted_assessment");
    }
    for (const user of inactive) {
      for (const a of assessments.filter((x) => x.data?.user_id === user.id)) {
        await removeAssessment(a.id, "deleted_assessment_for_inactive_user", { user_id: user.id });
      }
      if (user.firestore_doc) {
        await backend.remove("users", user.id);
        report.actions_taken.push({ type: "deleted_user_doc", id: user.id });
      }
      if (backend.deleteAuthUser && user.auth_user) {
        try {
          await backend.deleteAuthUser(user.id);
          report.actions_taken.push({ type: "deleted_auth_user", id: user.id });
        } catch (e) {
          report.actions_taken.push({
            type: "auth_delete_failed",
            id: user.id,
            reason: e instanceof Error ? e.message : String(e),
          });
        }
      } else if (!backend.deleteAuthUser) {
        report.actions_taken.push({ type: "auth_delete_pending_manual", id: user.id });
      }
    }
  }
  return report;
}

function printReport(report) {
  const reportsDir = join(ROOT, "scripts/reports");
  mkdirSync(reportsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outPath = join(reportsDir, `retention-${stamp}.json`);
  writeFileSync(outPath, JSON.stringify(report, null, 2));
  report.report_path = outPath;

  if (AS_JSON) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  const c = report.counts;
  const p = report.policy;
  console.log(`Respiro retention audit (${report.mode})`);
  console.log(`Progetto: ${report.project_id} · auth: ${report.auth}`);
  console.log(`Risultati scansionati: ${c.assessments_scanned}`);
  console.log(`Risultati scaduti (>${p.assessment_max_months} mesi): ${c.assessments_expired}`);
  console.log(`Documenti users: ${c.users_docs_scanned}`);
  console.log(`Account Firebase Auth: ${c.auth_users_scanned ?? "non letti"}`);
  console.log(`Account inattivi (>${p.inactivity_months} mesi): ${c.users_inactive}`);
  for (const w of report.warnings) console.log(`ATTENZIONE: ${w}`);
  if (report.mode === "apply") {
    console.log(`Azioni eseguite: ${report.actions_taken.length}`);
  } else {
    console.log("Dry-run: nessuna cancellazione. Usa npm run retention:apply per la purge.");
  }
  console.log(`Report: ${outPath}`);
}

async function main() {
  let backend;
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    backend = adminBackend();
  } else {
    const token = process.env.FIREBASE_ACCESS_TOKEN || loadFirebaseCliToken();
    if (!token) {
      throw new Error(
        "Nessuna credenziale. Imposta GOOGLE_APPLICATION_CREDENTIALS oppure esegui firebase login.",
      );
    }
    backend = restBackend(token);
  }
  printReport(await run(backend));
}

main().catch((err) => {
  console.error("Retention audit fallito:", err.message || err);
  process.exit(1);
});
