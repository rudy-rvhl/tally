/** Operations (daily ERP): work orders, bills, tasks. Pure helpers and labels shared by pages and services. */

export const WO_STATUS = {
  NEW: { label: "New", open: true }, SCHEDULED: { label: "Scheduled", open: true }, IN_PROGRESS: { label: "In progress", open: true },
  WAITING: { label: "Waiting (parts, tenant…)", open: true }, DONE: { label: "Done", open: false }, CANCELLED: { label: "Cancelled", open: false },
} as const;
export type WoStatus = keyof typeof WO_STATUS;
export const WO_PRIORITY = { URGENT: "Urgent (today)", HIGH: "High (this week)", NORMAL: "Normal", LOW: "Low" } as const;
export type WoPriority = keyof typeof WO_PRIORITY;
export const WO_CATEGORY = {
  PLUMBING: "Plumbing", ELECTRICAL: "Electrical", HEATING: "Heating / AC", APPLIANCE: "Appliance", ELEVATOR: "Elevator", PEST: "Pests",
  STRUCTURE: "Structure / roof / windows", CLEANING: "Cleaning / snow", OTHER: "Other",
} as const;
export const CONTACT_KIND = {
  CONTRACTOR: "Contractor", SUPPLIER: "Supplier", LENDER: "Lender", INSURER: "Insurer", PROFESSIONAL: "Professional (notary, accountant, lawyer)", GOVERNMENT: "City / government", OTHER: "Other",
} as const;
export const PAY_METHODS = ["Cheque", "E-transfer", "Pre-authorized debit", "Bill payment (online banking)", "Credit card", "Cash", "Wire"] as const;

export const isOpen = (s: string) => (WO_STATUS as Record<string, { open: boolean }>)[s]?.open ?? true;
const PRIORITY_RANK: Record<string, number> = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 };

/** Open work first; then urgent before low; then the oldest report first. */
export function sortWorkOrders<T extends { status: string; priority: string; reportedAt: Date | string; number: number }>(list: T[]): T[] {
  const t = (d: Date | string) => (typeof d === "string" ? Date.parse(d) : d.getTime());
  return [...list].sort((a, b) => Number(isOpen(b.status)) - Number(isOpen(a.status)) || (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2) || t(a.reportedAt) - t(b.reportedAt) || a.number - b.number);
}

/** Days a work order has been open (reported → done, or → today). */
export function daysOpen(reportedAt: Date, completedAt: Date | null, today: Date): number {
  return Math.max(0, Math.round(((completedAt ?? today).getTime() - reportedAt.getTime()) / 86400000));
}

export type DueBucket = "OVERDUE" | "TODAY" | "THIS_WEEK" | "LATER" | "NO_DATE";
/** Where a due date falls from today: overdue, today, within 7 days, later. Dates as YYYY-MM-DD. */
export function dueBucket(due: string | null, today: string): DueBucket {
  if (!due) return "NO_DATE";
  if (due < today) return "OVERDUE";
  if (due === today) return "TODAY";
  const week = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86400000).toISOString().slice(0, 10);
  return due <= week ? "THIS_WEEK" : "LATER";
}

/** Work order label: WO-12. */
export const woLabel = (n: number) => `WO-${n}`;
