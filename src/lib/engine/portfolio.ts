/**
 * Portfolio maths (pure): mortgages, debt coverage, renewal at today's rate, refinance headroom,
 * Québec rent-increase notice windows, and vacancy.
 *
 * Canadian fixed-rate mortgages compound semi-annually ("not in advance"): the rate per payment is
 * (1 + r/2)^(2/n) − 1 for n payments a year.
 */

export const DAY = 86400000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const at = (s: string) => new Date(`${s}T00:00:00Z`);

/** Rate per payment period for an annual rate in basis points (343 = 3.43%). */
export function periodRate(rateBps: number, perYear = 12): number {
  return Math.pow(1 + rateBps / 10000 / 2, 2 / perYear) - 1;
}

/** Level payment (cents) that repays `balanceCents` over `periods` payments. */
export function payment(balanceCents: number, rateBps: number, periods: number, perYear = 12): number {
  if (periods <= 0) return balanceCents;
  const i = periodRate(rateBps, perYear);
  if (i === 0) return Math.round(balanceCents / periods);
  return Math.round((balanceCents * i) / (1 - Math.pow(1 + i, -periods)));
}

/** Balance left after `periods` payments of `paymentCents`. */
export function balanceAfter(balanceCents: number, rateBps: number, paymentCents: number, periods: number, perYear = 12): number {
  const i = periodRate(rateBps, perYear);
  let b = balanceCents;
  for (let k = 0; k < periods && b > 0; k++) b = b * (1 + i) - paymentCents;
  return Math.max(0, Math.round(b));
}

/** Largest loan a payment can carry (present value). */
export function loanFor(paymentCents: number, rateBps: number, periods: number, perYear = 12): number {
  const i = periodRate(rateBps, perYear);
  if (i === 0) return paymentCents * periods;
  return Math.round((paymentCents * (1 - Math.pow(1 + i, -periods))) / i);
}

/** Whole payment periods between two dates (monthly: calendar months; others: by days). */
export function periodsBetween(from: Date, to: Date, perYear = 12): number {
  if (to <= from) return 0;
  if (perYear === 12) return (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth()) - (to.getUTCDate() < from.getUTCDate() ? 1 : 0);
  return Math.floor(((to.getTime() - from.getTime()) / DAY) / (365.25 / perYear));
}

export interface MortgageInput {
  id: string; lender: string; balanceCents: number; balanceAsOf: Date; rateBps: number;
  /** Amortization left on balanceAsOf, in months. */
  amortizationMonths: number; paymentCents: number | null; paymentsPerYear: number; maturityDate: Date;
}
export interface MortgageView {
  id: string; lender: string; rateBps: number; maturityDate: string;
  /** Balance today (rolled forward from the balance you entered with the payments since). */
  balanceTodayCents: number; paymentCents: number; annualPaymentCents: number;
  monthsToMaturity: number; daysToMaturity: number;
  balanceAtMaturityCents: number; amortizationLeftAtMaturityMonths: number;
  /** At renewal, same amortization, at today's rate. */
  renewal: { rateBps: number; paymentCents: number; annualPaymentCents: number; changeAnnualCents: number } | null;
}

export function mortgageView(m: MortgageInput, today: Date, todayRateBps: number | null): MortgageView {
  const perYear = m.paymentsPerYear || 12;
  const periodsLeft = Math.round((m.amortizationMonths * perYear) / 12);
  const pay = m.paymentCents ?? payment(m.balanceCents, m.rateBps, periodsLeft, perYear);
  const elapsed = periodsBetween(m.balanceAsOf, today, perYear);
  const balanceToday = balanceAfter(m.balanceCents, m.rateBps, pay, elapsed, perYear);
  const toMaturity = periodsBetween(m.balanceAsOf, m.maturityDate, perYear);
  const balanceAtMaturity = balanceAfter(m.balanceCents, m.rateBps, pay, toMaturity, perYear);
  const amortLeftAtMaturity = Math.max(0, m.amortizationMonths - Math.round((toMaturity * 12) / perYear));
  const renewal = todayRateBps === null ? null : (() => {
    const p = payment(balanceAtMaturity, todayRateBps, Math.round((amortLeftAtMaturity * perYear) / 12), perYear);
    return { rateBps: todayRateBps, paymentCents: p, annualPaymentCents: p * perYear, changeAnnualCents: p * perYear - pay * perYear };
  })();
  return {
    id: m.id, lender: m.lender, rateBps: m.rateBps, maturityDate: iso(m.maturityDate),
    balanceTodayCents: balanceToday, paymentCents: pay, annualPaymentCents: pay * perYear,
    monthsToMaturity: periodsBetween(today, m.maturityDate, 12), daysToMaturity: Math.max(0, Math.round((m.maturityDate.getTime() - today.getTime()) / DAY)),
    balanceAtMaturityCents: balanceAtMaturity, amortizationLeftAtMaturityMonths: amortLeftAtMaturity, renewal,
  };
}

/** Debt coverage ratio: net operating income ÷ debt payments (null when there's no debt). */
export const dcr = (noiCents: number, debtServiceCents: number) => (debtServiceCents > 0 ? noiCents / debtServiceCents : null);

export interface RefiInput { valueCents: number | null; noiCents: number; balanceCents: number; rateBps: number; maxLtvBps: number; minDcr: number; amortYears: number }
/**
 * How much a refinance at today's rate could release: the new loan is the smaller of value × max LTV and
 * what the building's income carries at the minimum DCR (over the qualifying amortization); minus what's owed.
 */
export function refinance(r: RefiInput) {
  const byLtv = r.valueCents !== null ? Math.round((r.valueCents * r.maxLtvBps) / 10000) : null;
  const maxAnnualDebt = r.noiCents > 0 ? r.noiCents / r.minDcr : 0;
  const byDcr = loanFor(Math.floor(maxAnnualDebt / 12), r.rateBps, r.amortYears * 12, 12);
  const maxLoan = byLtv === null ? null : Math.min(byLtv, byDcr);
  const limitedBy: "LTV" | "DCR" | null = byLtv === null ? null : byLtv <= byDcr ? "LTV" : "DCR";
  return { byLtvCents: byLtv, byDcrCents: byDcr, maxLoanCents: maxLoan, limitedBy, releaseCents: maxLoan === null ? null : Math.max(0, maxLoan - r.balanceCents), shortfallCents: maxLoan === null ? null : Math.max(0, r.balanceCents - maxLoan) };
}

// ---------- rent increases (Civil Code of Québec, art. 1942)
const addMonthsDate = (d: Date, n: number) => { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)); x.setUTCDate(Math.min(d.getUTCDate(), new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate())); return x; };

/**
 * When the notice of a rent increase must reach the tenant: for a lease of 12 months or more, between
 * 6 and 3 months before it ends; for a shorter lease, between 2 and 1 months before. (Indeterminate
 * leases: 1 to 2 months before the change, so there's no fixed window from a lease end.)
 */
export function noticeWindow(leaseStart: Date | null, leaseEnd: Date | null): { opens: string; closes: string; months: 12 | 0 } | null {
  if (!leaseEnd) return null;
  const long = !leaseStart || (leaseEnd.getTime() - leaseStart.getTime()) / DAY >= 360;
  // The lease ends at the end of leaseEnd; the change takes effect the next day.
  const renew = new Date(leaseEnd.getTime() + DAY);
  return long ? { opens: iso(addMonthsDate(renew, -6)), closes: iso(new Date(addMonthsDate(renew, -3).getTime() - DAY)), months: 12 }
    : { opens: iso(addMonthsDate(renew, -2)), closes: iso(new Date(addMonthsDate(renew, -1).getTime() - DAY)), months: 0 };
}
export type NoticeStatus = "SENT" | "OPEN" | "UPCOMING" | "MISSED";
export function noticeStatus(w: { opens: string; closes: string }, sentAt: Date | null, today: Date): NoticeStatus {
  if (sentAt) return "SENT";
  const t = iso(today);
  return t < w.opens ? "UPCOMING" : t <= w.closes ? "OPEN" : "MISSED";
}
/** Next lease end on or after today (leases renew yearly when no notice ends them). */
export function nextLeaseEnd(leaseEnd: Date | null, today: Date): Date | null {
  if (!leaseEnd) return null;
  let e = leaseEnd;
  // A lease ending more than 3 months ago has renewed by itself.
  while (e.getTime() + 0 < today.getTime() - 90 * DAY) e = new Date(Date.UTC(e.getUTCFullYear() + 1, e.getUTCMonth(), e.getUTCDate()));
  return e;
}
/** New rent with the TAL percentage applied, rounded down to the dollar (never above the percentage). */
export const increasedRent = (rentCents: number, pctBps: number) => Math.floor((rentCents * (10000 + pctBps)) / 10000 / 100) * 100;

// ---------- vacancy
/** Days a unit has been empty and the rent lost so far (monthly rent × 12 / 365 per day). */
export function vacancy(since: Date | null, rentCents: number, today: Date) {
  if (!since) return { days: null as number | null, lostCents: null as number | null };
  const days = Math.max(0, Math.floor((today.getTime() - since.getTime()) / DAY));
  return { days, lostCents: Math.round((rentCents * 12 * days) / 365) };
}

/** Days between a tenant leaving and the next one starting, per unit (turnover gaps). */
export function turnoverGaps(history: { start: Date | null; end: Date | null }[]): number[] {
  const s = history.filter((h) => h.start).sort((a, b) => a.start!.getTime() - b.start!.getTime());
  const gaps: number[] = [];
  for (let k = 1; k < s.length; k++) if (s[k - 1].end) gaps.push(Math.max(0, Math.round((s[k].start!.getTime() - s[k - 1].end!.getTime()) / DAY) - 1));
  return gaps;
}

/** Next occurrence (on or after today) of a date that repeats every year. */
export function nextYearly(date: Date, today: Date): Date {
  let d = date;
  while (d.getTime() < today.getTime() - DAY / 2) d = new Date(Date.UTC(d.getUTCFullYear() + 1, d.getUTCMonth(), d.getUTCDate()));
  return d;
}
export { at as dateOf, iso as isoOf };

/**
 * Amortization left (months) for a balance, rate and payment — banks like Desjardins print the payment
 * but not the amortization. Null when the payment doesn't cover the interest.
 */
export function amortizationFromPayment(balanceCents: number, rateBps: number, paymentCents: number, perYear = 12): number | null {
  const i = periodRate(rateBps, perYear);
  if (paymentCents <= 0 || balanceCents <= 0) return null;
  if (i === 0) return Math.ceil(balanceCents / paymentCents);
  const x = 1 - (i * balanceCents) / paymentCents;
  if (x <= 0) return null;
  return Math.round((-Math.log(x) / Math.log(1 + i)) * (12 / perYear));
}
