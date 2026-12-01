/**
 * Loans and mortgages printed on a bank statement, e.g. Desjardins:
 *
 *   PR 1      PRET HYPOTHECAIRE (MULTILOGEMENTS)
 *             Solde reporté                                                   1 200 000.00
 *   16 OCT CT Remboursement automatique / de EOP: 4 200.00 $   3 460.00   740.00   1 199 260.00
 *   Date d'échéance du terme: 7 octobre 2030    Taux d'intérêt en vigueur: 3.460 % l'an
 *
 * Pure: works on the statement's text lines.
 */
import { parseAmountToCents } from "../money";
import type { LoanFact } from "../types";
import { parseLooseDate, resolveYear } from "./pdf";

const AMT = /\d{1,3}(?:[   ]\d{3})*[.,]\d{2}|\d+[.,]\d{2}/g;
const cents = (s: string) => parseAmountToCents(s.replace(/[   ]/g, ""));
const LOAN_HEAD = /^(PR\s?\d+|P\d+|PRET\s?\d+|LOAN\s?\d+)\s+(.*\b(PR[EÊ]T|HYPOTH|MORTGAGE|LOAN)\b.*)$/i;
const OPENING = /\b(solde report[eé]|solde pr[eé]c[eé]dent|balance forward|opening balance|previous balance)\b/i;
const MATURITY = /(date d'[eé]ch[eé]ance du terme|[eé]ch[eé]ance du terme|date d'[eé]ch[eé]ance|maturity date|term (?:end|expiry|maturity)(?: date)?|renewal date)\s*:?\s*([0-9]{1,2}(?:er)?\s+[A-Za-zÀ-ÿ]+\.?\s+\d{4}|[A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4}|\d{4}-\d{2}-\d{2})/i;
const RATE = /(taux d'int[eé]r[eê]t(?: en vigueur)?|interest rate|taux)\s*:?\s*(\d{1,2}[.,]\d{1,4})\s*%/i;
const PAYMENT = /(remboursement|paiement|versement|payment)[^:]*:\s*(\d{1,3}(?:[   ]\d{3})*[.,]\d{2})\s*\$?/i;
const DATE_START = /^(\d{1,2}\s+[A-Za-zÀ-ÿ]{3,9}\.?|[A-Za-z]{3}\.?\s+\d{1,2}|\d{4}-\d{2}-\d{2})\b/;

export function readLoans(lines: string[], period: { start: Date | null; end: Date | null }, fallbackYear?: number): LoanFact[] {
  const out: LoanFact[] = [];
  let cur: (LoanFact & { seen: boolean }) | null = null;
  const finish = () => { if (cur && cur.seen) out.push({ ...cur, seen: undefined } as unknown as LoanFact); cur = null; };
  const end = period.end ?? new Date();
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, " ").trim();
    const head = line.match(LOAN_HEAD);
    if (head) {
      finish();
      cur = { key: head[1].replace(/\s+/g, " ").toUpperCase(), name: head[2].trim(), openingCents: null, balanceCents: 0, balanceDate: end, paymentCents: null, interestCents: null, principalCents: null, paymentDate: null, maturityDate: null, rateBps: null, seen: false };
      continue;
    }
    if (!cur) continue;
    const c = cur as LoanFact & { seen: boolean };
    const mat = line.match(MATURITY), rate = line.match(RATE);
    if (mat || rate) {
      if (mat) { const d = parseLooseDate(mat[2].replace(/(\d)er\b/, "$1")); c.maturityDate = d ? resolveYear(d, period, fallbackYear) : null; }
      if (rate) c.rateBps = Math.round(Number(rate[2].replace(",", ".")) * 100);
      // The terms line closes the loan's block.
      if (c.seen && mat && rate) finish();
      continue;
    }
    const amounts = line.match(AMT) ?? [];
    if (OPENING.test(line) && amounts.length) { c.openingCents = cents(amounts[amounts.length - 1]); c.balanceCents = c.openingCents ?? 0; c.seen = true; continue; }
    const dm = line.match(DATE_START);
    if (dm && amounts.length) {
      const ld = parseLooseDate(dm[1]);
      const date = ld ? resolveYear(ld, period, fallbackYear) : null;
      const pay = line.match(PAYMENT);
      // Amounts after the description: [interest, principal, balance] (the payment itself may be in the description).
      const tail = pay ? (line.slice(line.indexOf(pay[0]) + pay[0].length).match(AMT) ?? []) : amounts;
      const bal = cents(tail[tail.length - 1] ?? amounts[amounts.length - 1]);
      if (bal !== null) { c.balanceCents = bal; c.seen = true; if (date) c.balanceDate = date; }
      if (tail.length >= 3) { c.interestCents = cents(tail[tail.length - 3]); c.principalCents = cents(tail[tail.length - 2]); }
      c.paymentCents = pay ? cents(pay[2]) : c.interestCents !== null && c.principalCents !== null ? c.interestCents + c.principalCents : c.paymentCents;
      if (date) c.paymentDate = date;
      continue;
    }
    // A new section of the statement ends the loan block.
    if (/^(date|compte|account|relev[eé])\b/i.test(line) && c.seen && !amounts.length && line.length > 40) finish();
  }
  finish();
  return out.filter((l) => l.balanceCents > 0);
}
