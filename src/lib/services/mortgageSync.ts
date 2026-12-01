/**
 * Mortgages read from your bank statements: each loan section ("PR 1 PRÊT HYPOTHÉCAIRE …") becomes a
 * mortgage on the Financing page, and every newer statement updates its balance, payment, rate and term.
 * Your own edits (building, amortization you entered) are kept.
 */
import { prisma } from "../db";
import { audit } from "./audit";
import { amortizationFromPayment, periodsBetween } from "../engine/portfolio";
import type { LoanFact } from "../engine/types";

export async function syncMortgages(userId: string, accountId: string, loans: LoanFact[]): Promise<{ created: number; updated: number }> {
  const res = { created: 0, updated: 0 };
  if (!loans.length) return res;
  const account = await prisma.account.findFirst({ where: { id: accountId, userId }, select: { institution: true, buildingId: true, companyId: true, company: { select: { buildings: { select: { id: true } } } } } });
  if (!account) return res;
  for (const loan of loans) {
    if (!loan.maturityDate || loan.rateBps === null || loan.balanceCents <= 0) continue;
    // The same loan printed on statements of several accounts of the company (one PDF, several accounts) is one mortgage.
    const sourceKey = `${account.institution}|${account.companyId ?? accountId}|${loan.key}`;
    let existing = await prisma.mortgage.findUnique({ where: { userId_sourceKey: { userId, sourceKey } } });
    // A mortgage you typed in yourself for the same loan (same lender, balance within 5%): link it rather than add a second one.
    if (!existing) {
      const manual = await prisma.mortgage.findMany({ where: { userId, sourceKey: null } });
      const word = account.institution.split(/\s+/)[0].toLowerCase();
      existing = manual.find((m) => m.lender.toLowerCase().includes(word) && Math.abs(m.balanceCents - loan.balanceCents) <= loan.balanceCents * 0.05) ?? null;
    }
    if (existing?.sourceKey === sourceKey && existing.balanceAsOf > loan.balanceDate) continue; // an older statement
    const derived = loan.paymentCents ? amortizationFromPayment(loan.balanceCents, loan.rateBps, loan.paymentCents) : null;
    // Amortization you entered yourself is kept, less the months since it was entered.
    const keepOwnAmortization = !!existing && !existing.amortizationDerived;
    const monthsSince = existing ? Math.max(0, periodsBetween(existing.balanceAsOf, loan.balanceDate, 12)) : 0;
    const onlyBuilding = account.company?.buildings.length === 1 ? account.company.buildings[0].id : null;
    const data = {
      lender: `${account.institution} ${loan.key}`, loanName: loan.name, balanceCents: loan.balanceCents, balanceAsOf: loan.balanceDate, rateBps: loan.rateBps,
      maturityDate: loan.maturityDate, paymentCents: loan.paymentCents, paymentsPerYear: 12,
      amortizationMonths: keepOwnAmortization ? Math.max(1, existing!.amortizationMonths - monthsSince) : derived ?? existing?.amortizationMonths ?? 300,
      amortizationDerived: keepOwnAmortization ? false : derived !== null,
      lastInterestCents: loan.interestCents, lastPrincipalCents: loan.principalCents, lastPaymentDate: loan.paymentDate, sourceKey, accountId,
      buildingId: existing?.buildingId ?? account.buildingId ?? onlyBuilding,
    };
    if (existing) { await prisma.mortgage.update({ where: { id: existing.id }, data }); res.updated++; }
    else { await prisma.mortgage.create({ data: { userId, ...data } }); res.created++; }
    await audit(prisma, userId, "Mortgage", sourceKey, existing ? "mortgage.statement_update" : "mortgage.from_statement", undefined, { loan: loan.key, balanceCents: loan.balanceCents, rateBps: loan.rateBps, maturity: loan.maturityDate.toISOString().slice(0, 10) });
  }
  return res;
}

/**
 * Once, for statements imported before mortgages were read: read the loan sections of every stored PDF
 * statement again. Marked per import, so each file is read only once.
 */
const MARK = "mortgages.read.v1";
export async function readMortgagesFromStoredStatements(userId?: string) {
  const done = new Set((await prisma.auditLog.findMany({ where: { action: MARK, ...(userId ? { userId } : {}) }, select: { entityId: true } })).map((a) => a.entityId));
  const batches = await prisma.importBatch.findMany({ where: { fileType: "PDF", encryptedFile: { not: null }, ...(userId ? { userId } : {}) }, select: { id: true, userId: true, accountId: true }, orderBy: { createdAt: "asc" } });
  const { decrypt } = await import("../crypto");
  const { pdfWords, buildLines, findPeriod } = await import("../engine/parsers/pdf");
  const { readLoans } = await import("../engine/parsers/loans");
  const total = { statements: 0, created: 0, updated: 0 };
  for (const b of batches.filter((x) => !done.has(x.id))) {
    try {
      const row = await prisma.importBatch.findUnique({ where: { id: b.id }, select: { encryptedFile: true, periodEnd: true } });
      const words = row?.encryptedFile ? (await pdfWords(decrypt(row.encryptedFile)))?.words : null;
      if (words) {
        const lines = buildLines(words).map((l) => l.text);
        const period = findPeriod(lines.join("\n"));
        const loans = readLoans(lines, period.end ? period : { start: null, end: row?.periodEnd ?? null }, (period.end ?? row?.periodEnd ?? new Date()).getUTCFullYear());
        if (loans.length) { const r = await syncMortgages(b.userId, b.accountId, loans); total.statements++; total.created += r.created; total.updated += r.updated; }
      }
    } catch { /* unreadable file: skip it */ }
    await audit(prisma, b.userId, "ImportBatch", b.id, MARK, undefined, undefined);
  }
  if (total.created || total.updated) console.log(`  LedgerIQ: ${total.created} mortgage(s) found in your statements, ${total.updated} updated (Portfolio → Financing).`);
  return total;
}
