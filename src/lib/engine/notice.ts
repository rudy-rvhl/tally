/**
 * Rent increase notices (Québec, C.c.Q. art. 1942–1947; TAL model notice TAL-806 and reply TAL-810). Pure.
 */
const DAY = 86400000;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Each co-tenant gets their own notice: "Paul Roy & Lucie Roy" → ["Paul Roy", "Lucie Roy"]. */
export function coTenants(name: string): string[] {
  const parts = name.split(/\s*(?:&|\bet\b|\band\b|;|\/|,)\s*/i).map((s) => s.trim()).filter((s) => s.length > 1);
  if (parts.length < 2) return [name.trim()];
  // "Paul & Lucie Roy": the family name is written once, at the end.
  const last = parts[parts.length - 1].split(/\s+/);
  return parts.map((p) => (p.split(/\s+/).length === 1 && last.length > 1 ? `${p} ${last.slice(1).join(" ")}` : p));
}

/** The renewal: from the day after the lease ends, for the same length as the current lease (12 months if unknown). */
export function renewalPeriod(leaseStart: Date | null, leaseEnd: Date): { start: string; end: string } {
  const start = new Date(leaseEnd.getTime() + DAY);
  const months = leaseStart ? Math.max(1, Math.round((leaseEnd.getTime() + DAY - leaseStart.getTime()) / (DAY * 30.44))) : 12;
  const endExcl = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + months, start.getUTCDate()));
  return { start: iso(start), end: iso(new Date(endExcl.getTime() - DAY)) };
}

/** The tenant has one month from receiving the notice to answer; no answer = accepted. */
export const answerBy = (received: Date) => iso(new Date(Date.UTC(received.getUTCFullYear(), received.getUTCMonth() + 1, received.getUTCDate())));
/** After a refusal, the landlord has one month from receiving it to apply to the TAL; otherwise the lease renews unchanged. */
export const talApplicationBy = (refusalReceived: Date) => answerBy(refusalReceived);

/** The date fields of the TAL forms: "Année Mois Jour". */
export const ymd = (isoDate: string) => isoDate.split("-");

/** A file name for the notice (for the Pronotif upload). */
export function noticeFileName(building: string, unit: string | null, tenant: string): string {
  const s = (x: string) => x.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `Avis-augmentation_${s(building)}${unit ? `_${s(unit)}` : ""}_${s(tenant)}.pdf`;
}
