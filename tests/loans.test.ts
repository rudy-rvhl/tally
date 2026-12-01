import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parsePdf } from "@/lib/engine/parsers/pdf";
import { readLoans } from "@/lib/engine/parsers/loans";
import { amortizationFromPayment, payment } from "@/lib/engine/portfolio";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("mortgages read from statements", () => {
  it("Desjardins loan section: balance, payment split, rate and term end", async () => {
    const r = await parsePdf(readFileSync(path.join(__dirname, "..", "samples", "pdf", "desjardins-multicomptes.pdf")), "BUSINESS_CHEQUING");
    expect(r.loans).toHaveLength(1);
    expect(r.loans![0]).toMatchObject({ key: "PR 1", name: "PRET HYPOTHECAIRE (MULTILOGEMENTS)", balanceCents: 119926000, paymentCents: 420000, interestCents: 346000, principalCents: 74000, rateBps: 346 });
    expect(r.loans![0].maturityDate!.toISOString().slice(0, 10)).toBe("2030-10-07");
    expect(r.loans![0].balanceDate.toISOString().slice(0, 10)).toBe("2026-10-16");
  });
  it("reads the payment from the description and several loans", () => {
    const lines = [
      "PRET", "Date Code Description Intérêt Capital versé Remboursement Solde",
      "PR 1 PRET HYPOTHECAIRE (MULTILOGEMENTS)", "Solde reporté 500 000.00",
      "16 OCT CT Remboursement automatique / de EOP: 2 500.00 $ 1 400.00 1 100.00 498 900.00",
      "Date d'échéance du terme: 1er juillet 2030 Taux d'intérêt en vigueur: 3.430 % l'an",
      "PR 2 PRET HYPOTHECAIRE", "Solde reporté 200 000.00",
      "16 OCT CT Remboursement automatique / de EOP: 1 000.00 $ 600.00 400.00 199 600.00",
      "Date d'échéance du terme: 15 mars 2028 Taux d'intérêt en vigueur: 4.250 % l'an",
    ];
    const loans = readLoans(lines, { start: d("2026-10-01"), end: d("2026-10-31") }, 2026);
    expect(loans.map((l) => [l.key, l.balanceCents, l.paymentCents, l.rateBps, l.maturityDate!.toISOString().slice(0, 10)])).toEqual([
      ["PR 1", 49890000, 250000, 343, "2030-07-01"], ["PR 2", 19960000, 100000, 425, "2028-03-15"],
    ]);
  });
  it("amortization left, worked out from the payment", () => {
    const p = payment(50_000_000, 500, 300);
    expect(amortizationFromPayment(50_000_000, 500, p)).toBe(300);
    expect(amortizationFromPayment(50_000_000, 500, 100_000)).toBeNull(); // doesn't cover the interest
  });
});
