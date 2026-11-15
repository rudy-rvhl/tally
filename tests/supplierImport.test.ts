import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { buildLines, pdfWords } from "@/lib/engine/parsers/pdf";
import { classifyDoc } from "@/lib/engine/supplierDoc";

const lines = async (f: string) => buildLines((await pdfWords(readFileSync(path.join(__dirname, "..", "samples", "pdf", f))))!.words);

describe("bulk import for suppliers: statement or invoice?", () => {
  it.each([
    ["supplier-statement-pronto.pdf", "STATEMENT"], ["invoice-pronto-1015.pdf", "INVOICE"], ["invoice-pronto-1030.pdf", "INVOICE"],
    ["scotia-business-2026-10.pdf", "BANK"], ["wealthsimple-chequing.pdf", "BANK"], ["desjardins-francais.pdf", "BANK"],
    ["amex-style.pdf", "BANK"], ["credit-card-dec-jan.pdf", "BANK"], ["unusual-layout.pdf", "BANK"], ["rent-roll-stessa.pdf", "RENT_ROLL"],
  ])("%s → %s", async (f, kind) => {
    expect(classifyDoc(await lines(f), false).kind).toBe(kind);
  });
  it("a CSV of dated lines is a statement", () => {
    const rows = [["Date", "Description", "Amount", "Balance"], ["2026-01-02", "INV 1", "100.00", "100.00"], ["2026-01-20", "Payment", "-100.00", "0.00"]];
    expect(classifyDoc(rows.map((r) => ({ text: r.join(" "), cells: r.map((str) => ({ str })) })), true).kind).toBe("STATEMENT");
  });
});
