import { describe, expect, it } from "vitest";
import { balanceAfter, dcr, increasedRent, mortgageView, nextLeaseEnd, nextYearly, noticeStatus, noticeWindow, payment, refinance, turnoverGaps, vacancy } from "@/lib/engine/portfolio";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("mortgages (Canadian, compounded semi-annually)", () => {
  it("payment on $500,000 at 5% over 25 years is $2,908.02 a month", () => {
    expect(payment(50_000_000, 500, 300)).toBe(290_802);
  });
  it("a loan paid on schedule is repaid at the end of its amortization", () => {
    const p = payment(50_000_000, 343, 300);
    expect(balanceAfter(50_000_000, 343, p, 300)).toBeLessThan(500); // cents of rounding over 300 payments
    expect(balanceAfter(50_000_000, 343, p, 60)).toBeGreaterThan(40_000_000);
  });
  it("renewal at today's rate: balance at maturity, new payment and the change", () => {
    const v = mortgageView({ id: "m", lender: "Desjardins", balanceCents: 100_000_000, balanceAsOf: d("2025-07-01"), rateBps: 343, amortizationMonths: 300, paymentCents: null, paymentsPerYear: 12, maturityDate: d("2030-07-01") }, d("2026-11-15"), 500);
    expect(v.amortizationLeftAtMaturityMonths).toBe(240);
    expect(v.balanceAtMaturityCents).toBeGreaterThan(85_000_000);
    expect(v.balanceAtMaturityCents).toBeLessThan(90_000_000);
    expect(v.renewal!.annualPaymentCents).toBeGreaterThan(v.annualPaymentCents);
    expect(v.renewal!.changeAnnualCents).toBe(v.renewal!.annualPaymentCents - v.annualPaymentCents);
    expect(v.monthsToMaturity).toBe(43);
  });
  it("DCR and refinance headroom (the smaller of LTV and what the income carries)", () => {
    expect(dcr(110_000_00, 100_000_00)).toBeCloseTo(1.1);
    expect(dcr(1, 0)).toBeNull();
    const r = refinance({ valueCents: 2_000_000_00, noiCents: 120_000_00, balanceCents: 1_000_000_00, rateBps: 500, maxLtvBps: 7500, minDcr: 1.1, amortYears: 25 });
    expect(r.byLtvCents).toBe(1_500_000_00);
    expect(r.limitedBy).toBe("LTV");
    expect(r.releaseCents).toBe(500_000_00);
    const weak = refinance({ valueCents: 2_000_000_00, noiCents: 60_000_00, balanceCents: 1_000_000_00, rateBps: 500, maxLtvBps: 7500, minDcr: 1.1, amortYears: 25 });
    expect(weak.limitedBy).toBe("DCR");
    expect(weak.releaseCents).toBe(0);
    expect(weak.shortfallCents).toBeGreaterThan(0);
  });
});

describe("rent increase notices (Québec)", () => {
  it("12-month lease ending June 30: notice between Jan 1 and Mar 31", () => {
    expect(noticeWindow(d("2025-07-01"), d("2026-06-30"))).toEqual({ opens: "2026-01-01", closes: "2026-03-31", months: 12 });
  });
  it("6-month lease: between 2 and 1 months before", () => {
    expect(noticeWindow(d("2026-01-01"), d("2026-06-30"))).toEqual({ opens: "2026-05-01", closes: "2026-05-31", months: 0 });
  });
  it("status: upcoming, open, missed, sent", () => {
    const w = { opens: "2026-01-01", closes: "2026-03-31" };
    expect(["2025-12-15", "2026-02-01", "2026-04-02"].map((t) => noticeStatus(w, null, d(t)))).toEqual(["UPCOMING", "OPEN", "MISSED"]);
    expect(noticeStatus(w, d("2026-02-10"), d("2026-04-02"))).toBe("SENT");
  });
  it("a lease that ended months ago has renewed by itself", () => {
    expect(nextLeaseEnd(d("2025-06-30"), d("2026-11-15"))!.toISOString().slice(0, 10)).toBe("2027-06-30");
    expect(nextLeaseEnd(d("2026-10-31"), d("2026-11-15"))!.toISOString().slice(0, 10)).toBe("2026-10-31");
  });
  it("guideline applied and rounded to the dollar", () => {
    expect(increasedRent(1_235_00, 310)).toBe(1_273_00);
  });
});

describe("vacancy and dates", () => {
  it("days empty and rent lost", () => {
    expect(vacancy(d("2026-10-01"), 1_200_00, d("2026-11-15"))).toEqual({ days: 45, lostCents: 1_775_34 });
    expect(vacancy(null, 1_200_00, d("2026-11-15")).days).toBeNull();
  });
  it("turnover gaps between tenants", () => {
    expect(turnoverGaps([{ start: d("2024-07-01"), end: d("2025-06-30") }, { start: d("2025-09-01"), end: null }])).toEqual([62]);
  });
  it("yearly dates roll to the next year", () => {
    expect(nextYearly(d("2025-03-01"), d("2026-11-15")).toISOString().slice(0, 10)).toBe("2027-03-01");
  });
});

import { answerBy, coTenants, noticeFileName, renewalPeriod, talApplicationBy } from "@/lib/engine/notice";
describe("rent increase notices", () => {
  it("one notice per co-tenant", () => {
    expect(coTenants("Paul Roy & Lucie Roy")).toEqual(["Paul Roy", "Lucie Roy"]);
    expect(coTenants("Paul & Lucie Roy")).toEqual(["Paul Roy", "Lucie Roy"]);
    expect(coTenants("Marie Tremblay")).toEqual(["Marie Tremblay"]);
  });
  it("renewal period and deadlines", () => {
    expect(renewalPeriod(d("2026-07-01"), d("2027-06-30"))).toEqual({ start: "2027-07-01", end: "2028-06-30" });
    expect(renewalPeriod(d("2026-07-01"), d("2026-12-31"))).toEqual({ start: "2027-01-01", end: "2027-06-30" });
    expect(answerBy(d("2027-01-15"))).toBe("2027-02-15");
    expect(talApplicationBy(d("2027-02-10"))).toBe("2027-03-10");
  });
  it("the increase never goes over the TAL percentage", () => {
    expect(increasedRent(1_299_00, 310)).toBe(1_339_00); // 1,339.27 → 1,339
    expect(noticeFileName("12 rue Principale", "Unit 03", "Lucie Roy")).toBe("Avis-augmentation_12-rue-Principale_Unit-03_Lucie-Roy.pdf");
  });
});
