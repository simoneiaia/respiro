import { describe, expect, it } from "vitest";
import {
  addMonths,
  authUserFromRest,
  classifyAssessments,
  findInactiveUsers,
  lastActivity,
  parseDate,
} from "../retention-core.mjs";

const NOW = new Date("2026-12-12T10:00:00Z");
const CUTOFF = addMonths(NOW, -24); // 2024-12-12
const OLD = "2024-01-01T00:00:00.000Z";
const RECENT = "2026-11-01T00:00:00.000Z";

describe("parseDate", () => {
  it("accetta ISO, Date e Timestamp Firestore", () => {
    expect(parseDate(OLD)?.toISOString()).toBe(OLD);
    expect(parseDate(new Date(OLD))?.toISOString()).toBe(OLD);
    expect(parseDate({ toDate: () => new Date(OLD) })?.toISOString()).toBe(OLD);
    expect(parseDate("Mon, 01 Jan 2024 00:00:00 GMT")?.toISOString()).toBe(OLD);
  });
  it("rifiuta valori vuoti o non validi", () => {
    expect(parseDate(undefined)).toBeNull();
    expect(parseDate("")).toBeNull();
    expect(parseDate("non-una-data")).toBeNull();
  });
});

describe("classifyAssessments", () => {
  it("separa scaduti e date non valide senza perderli", () => {
    const { expired, invalidDate } = classifyAssessments(
      [
        { id: "a1", data: { user_id: "u1", created_at: OLD } },
        { id: "a2", data: { user_id: "u1", created_at: RECENT } },
        { id: "a3", data: { user_id: "u2" } },
        { id: "a4", data: { user_id: "u2", created_at: "boh" } },
      ],
      CUTOFF,
    );
    expect(expired.map((a) => a.id)).toEqual(["a1"]);
    expect(invalidDate.map((a) => a.id)).toEqual(["a3", "a4"]);
  });
});

describe("lastActivity", () => {
  it("usa la data più recente tra documento, Auth e risultati", () => {
    const d = lastActivity({
      userData: { updated_at: OLD },
      authMetadata: { lastSignInTime: "Sun, 01 Nov 2026 00:00:00 GMT" },
      latestAssessment: new Date("2025-06-01T00:00:00Z"),
    });
    expect(d?.toISOString()).toBe(RECENT);
  });
});

describe("findInactiveUsers", () => {
  it("non cancella chi è attivo ma non ha più toccato i promemoria (bug storico)", () => {
    const { inactive } = findInactiveUsers({
      users: [{ id: "u1", data: { reminder_enabled: false, updated_at: OLD } }],
      authUsers: null,
      assessments: [{ id: "a1", data: { user_id: "u1", created_at: RECENT } }],
      cutoff: CUTOFF,
    });
    expect(inactive).toEqual([]);
  });

  it("non cancella chi accede di recente anche senza nuovi risultati", () => {
    const { inactive } = findInactiveUsers({
      users: [{ id: "u1", data: { updated_at: OLD, last_login_at: RECENT } }],
      authUsers: null,
      assessments: [],
      cutoff: CUTOFF,
    });
    expect(inactive).toEqual([]);
  });

  it("usa lastSignInTime di Auth quando disponibile", () => {
    const { inactive } = findInactiveUsers({
      users: [{ id: "u1", data: { updated_at: OLD } }],
      authUsers: [{ uid: "u1", metadata: { creationTime: OLD, lastSignInTime: RECENT } }],
      assessments: [],
      cutoff: CUTOFF,
    });
    expect(inactive).toEqual([]);
  });

  it("valuta anche gli account Auth senza documento users", () => {
    const { inactive } = findInactiveUsers({
      users: [],
      authUsers: [{ uid: "u2", metadata: { creationTime: OLD, lastSignInTime: OLD } }],
      assessments: [],
      cutoff: CUTOFF,
    });
    expect(inactive).toEqual([
      { id: "u2", last_activity_at: OLD, firestore_doc: false, auth_user: true },
    ]);
  });

  it("segnala inattivo chi supera la soglia su ogni fonte", () => {
    const { inactive } = findInactiveUsers({
      users: [{ id: "u1", data: { updated_at: OLD, last_login_at: OLD } }],
      authUsers: [{ uid: "u1", metadata: { lastSignInTime: OLD } }],
      assessments: [{ id: "a1", data: { user_id: "u1", created_at: OLD } }],
      cutoff: CUTOFF,
    });
    expect(inactive.map((u) => u.id)).toEqual(["u1"]);
    expect(inactive[0]).toMatchObject({ firestore_doc: true, auth_user: true });
  });

  it("senza nessuna data non cancella e segnala da controllare", () => {
    const { inactive, undetermined } = findInactiveUsers({
      users: [{ id: "u3", data: { reminder_enabled: true } }],
      authUsers: null,
      assessments: [],
      cutoff: CUTOFF,
    });
    expect(inactive).toEqual([]);
    expect(undetermined).toEqual([{ id: "u3", firestore_doc: true, auth_user: false }]);
  });

  it("il report non contiene email", () => {
    const { inactive } = findInactiveUsers({
      users: [{ id: "u1", data: { email: "x@example.com", updated_at: OLD } }],
      authUsers: null,
      assessments: [],
      cutoff: CUTOFF,
    });
    expect(JSON.stringify(inactive)).not.toContain("@");
  });
});

describe("authUserFromRest", () => {
  it("converte i millisecondi di Identity Toolkit e alimenta il calcolo", () => {
    const u = authUserFromRest({
      localId: "u9",
      createdAt: String(Date.parse(OLD)),
      lastLoginAt: String(Date.parse(RECENT)),
      lastRefreshAt: OLD,
      email: "x@example.com",
    });
    expect(u.uid).toBe("u9");
    expect(JSON.stringify(u)).not.toContain("@");
    const { inactive } = findInactiveUsers({ users: [], authUsers: [u], assessments: [], cutoff: CUTOFF });
    expect(inactive).toEqual([]);
  });
  it("account vecchio senza altri segnali risulta inattivo", () => {
    const u = authUserFromRest({ localId: "u8", createdAt: String(Date.parse(OLD)), lastLoginAt: String(Date.parse(OLD)) });
    const { inactive } = findInactiveUsers({ users: [], authUsers: [u], assessments: [], cutoff: CUTOFF });
    expect(inactive.map((x) => x.id)).toEqual(["u8"]);
  });
  it("campi mancanti o non numerici diventano null", () => {
    expect(authUserFromRest({ localId: "u7", lastLoginAt: "boh" }).metadata).toEqual({
      lastSignInTime: null,
      creationTime: null,
      lastRefreshTime: null,
    });
  });
});
