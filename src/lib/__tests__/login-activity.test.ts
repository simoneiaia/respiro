import { describe, expect, it } from "vitest";
import { shouldRecordLogin } from "../login-activity";

const NOW = new Date("2026-12-12T10:00:00Z");

describe("shouldRecordLogin", () => {
  it("registra se manca o non è valida", () => {
    expect(shouldRecordLogin(undefined, NOW)).toBe(true);
    expect(shouldRecordLogin(123, NOW)).toBe(true);
    expect(shouldRecordLogin("boh", NOW)).toBe(true);
  });
  it("non riscrive entro 24 ore", () => {
    expect(shouldRecordLogin("2026-12-12T08:00:00Z", NOW)).toBe(false);
  });
  it("riscrive dopo 24 ore", () => {
    expect(shouldRecordLogin("2026-12-11T09:59:59Z", NOW)).toBe(true);
  });
  it("riscrive se la data salvata è nel futuro", () => {
    expect(shouldRecordLogin("2027-01-01T00:00:00Z", NOW)).toBe(true);
  });
});
