/**
 * Operations: the daily ERP layer — Today (what needs you now, from every part of the app),
 * work orders, bills to pay, contacts and tasks.
 */
import type { User } from "@prisma/client";
import { prisma } from "../db";
import { buildingsInScope, loadCalendar, loadUnits } from "./portfolio";
import { listInvoices } from "./invoices";
import { daysOpen, dueBucket, isOpen, sortWorkOrders, type DueBucket } from "../engine/ops";
import { nameWords, mentions } from "../engine/supplier";
import { GRACE_DAYS } from "../engine/rentroll";

const iso = (d: Date) => d.toISOString().slice(0, 10);
const todayIso = () => iso(new Date());
const at = (s: string) => new Date(`${s}T00:00:00Z`);

// ---------- work orders
export async function listWorkOrders(user: Pick<User, "id" | "baseCurrency">, f: { show?: "open" | "all"; building?: string } = {}) {
  const buildings = await buildingsInScope(user.id);
  const ids = buildings.map((b) => b.id);
  const rows = await prisma.workOrder.findMany({
    where: { userId: user.id, OR: [{ buildingId: { in: f.building ? [f.building] : ids } }, ...(f.building ? [] : [{ buildingId: null }])], ...(f.show === "all" ? {} : { status: { notIn: ["DONE", "CANCELLED"] } }) },
    include: { building: { select: { name: true } }, contact: { select: { id: true, name: true, phone: true } }, tenant: { select: { id: true, name: true, phone: true } }, invoice: { select: { id: true, supplier: true, invoiceNo: true, totalCents: true } }, files: { select: { id: true, fileName: true, mimeType: true } } },
  });
  const now = at(todayIso());
  const out = sortWorkOrders(rows).map((w) => ({
    ...w, reportedAt: iso(w.reportedAt), scheduledFor: w.scheduledFor ? iso(w.scheduledFor) : null, completedAt: w.completedAt ? iso(w.completedAt) : null,
    days: daysOpen(w.reportedAt, w.completedAt, now), open: isOpen(w.status),
  }));
  // Costs this year by building (done work: invoice total, else actual cost).
  const year = `${now.getUTCFullYear()}`;
  const doneThisYear = await prisma.workOrder.findMany({ where: { userId: user.id, status: "DONE", completedAt: { gte: at(`${year}-01-01`) } }, include: { invoice: { select: { totalCents: true } }, building: { select: { name: true } } } });
  const spent = new Map<string, number>();
  for (const w of doneThisYear) { const k = w.building?.name ?? "No building"; spent.set(k, (spent.get(k) ?? 0) + (w.invoice?.totalCents ?? w.costCents ?? 0)); }
  const closed = doneThisYear.filter((w) => w.completedAt);
  return {
    rows: out, buildings,
    stats: {
      open: out.filter((w) => w.open).length, urgent: out.filter((w) => w.open && w.priority === "URGENT").length,
      avgDaysToClose: closed.length ? Math.round(closed.reduce((a, w) => a + daysOpen(w.reportedAt, w.completedAt, now), 0) / closed.length) : null,
      spentThisYear: [...spent.entries()].sort((a, b) => b[1] - a[1]),
    },
  };
}

export async function nextWorkOrderNumber(userId: string) {
  const last = await prisma.workOrder.findFirst({ where: { userId }, orderBy: { number: "desc" }, select: { number: true } });
  return (last?.number ?? 0) + 1;
}

// ---------- bills
export async function loadBills(user: Pick<User, "id" | "baseCurrency">) {
  const [groups, buildings] = await Promise.all([listInvoices(user.id), buildingsInScope(user.id)]);
  const names = new Set(buildings.map((b) => b.name));
  const today = todayIso();
  const monthAgo = iso(new Date(Date.now() - 30 * 86400000));
  const flat = groups.flatMap((g) => g.invoices.filter((r) => !r.building || names.has(r.building)).map((r) => ({ ...r, supplier: g.supplier, supplierKey: g.key })));
  const unpaid = flat.filter((r) => ["UNPAID", "OVERDUE", "UNKNOWN"].includes(r.state.status)).map((r) => {
    const due = r.dueDate ?? iso(new Date(Date.parse(`${r.invoiceDate}T00:00:00Z`) + 30 * 86400000));
    return { ...r, due, bucket: dueBucket(due, today) as DueBucket };
  }).sort((a, b) => a.due.localeCompare(b.due));
  const paidRecently = flat.filter((r) => (r.state.status === "PAID" || r.state.status === "PAID_TOGETHER") && ((r.state.payment?.date ?? r.paidAt ?? "") >= monthAgo))
    .sort((a, b) => (b.state.payment?.date ?? b.paidAt ?? "").localeCompare(a.state.payment?.date ?? a.paidAt ?? ""));
  const sum = (b: DueBucket[]) => unpaid.filter((r) => b.includes(r.bucket)).reduce((a, r) => a + r.totalCents, 0);
  return {
    unpaid, paidRecently, suppliers: groups.map((g) => g.supplier), buildings,
    totals: { overdue: sum(["OVERDUE"]), thisWeek: sum(["TODAY", "THIS_WEEK"]), later: sum(["LATER", "NO_DATE"]), paid30: paidRecently.reduce((a, r) => a + r.totalCents, 0) },
  };
}

// ---------- contacts
export async function listContacts(userId: string, q?: string) {
  const contacts = await prisma.contact.findMany({
    where: { userId, ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { company: { contains: q, mode: "insensitive" } }, { trade: { contains: q, mode: "insensitive" } }] } : {}) },
    include: { workOrders: { select: { id: true, status: true } } }, orderBy: [{ kind: "asc" }, { name: "asc" }],
  });
  // Their bills on file (supplier invoices naming them).
  const invoices = await prisma.supplierInvoice.findMany({ where: { userId }, select: { supplier: true, tradeName: true, totalCents: true } });
  return contacts.map((c) => {
    const words = nameWords(c.company ?? c.name);
    const mine = words.length ? invoices.filter((i) => mentions(words, `${i.supplier} ${i.tradeName ?? ""}`)) : [];
    return { ...c, openWork: c.workOrders.filter((w) => isOpen(w.status)).length, totalWork: c.workOrders.length, invoices: mine.length, invoicedCents: mine.reduce((a, i) => a + i.totalCents, 0) };
  });
}

// ---------- tasks
export async function listTasks(userId: string, show: "open" | "all" = "open") {
  const rows = await prisma.task.findMany({ where: { userId, ...(show === "open" ? { done: false } : {}) }, include: { building: { select: { name: true } } }, orderBy: [{ done: "asc" }, { dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }] });
  const today = todayIso();
  return rows.map((t) => ({ ...t, dueDate: t.dueDate ? iso(t.dueDate) : null, bucket: t.done ? null : dueBucket(t.dueDate ? iso(t.dueDate) : null, today) }));
}

// ---------- today
export async function loadToday(user: Pick<User, "id" | "baseCurrency">) {
  const today = todayIso();
  const in14 = iso(new Date(Date.now() + 14 * 86400000));
  const { loadRentRoll, thisMonth } = await import("./rentroll");
  const [tasks, wo, bills, calendar, units, rent, review, tal] = await Promise.all([
    listTasks(user.id), listWorkOrders(user), loadBills(user), loadCalendar(user, 1), loadUnits(user), loadRentRoll(user, thisMonth()),
    prisma.reviewItem.count({ where: { userId: user.id, status: "OPEN" } }),
    prisma.talFile.findMany({ where: { userId: user.id, status: "OPEN" }, select: { id: true } }),
  ]);
  const names = new Set(units.units.map((u) => u.building));
  // Rent: this month's rent still not (fully) in, once its due date and grace days have passed.
  const graceOver = (due: Date) => due.getTime() + GRACE_DAYS * 86400000 < Date.parse(`${today}T00:00:00Z`);
  const rentLate = rent.rows.filter((r) => r.tenant.status === "ACTIVE" && r.thisMonth && ["UNPAID", "PARTIAL", "LATE"].includes(r.thisMonth.status) && r.thisMonth.paidCents < r.thisMonth.dueCents && graceOver(new Date(r.thisMonth.dueDate)) && (!r.building || names.has(r.building) || !names.size))
    .map((r) => ({ id: r.tenant.id, name: r.tenant.name, building: r.building, unit: r.tenant.unit, dueCents: r.thisMonth!.dueCents, paidCents: r.thisMonth!.paidCents, status: r.thisMonth!.status }));
  return {
    today,
    tasks: tasks.filter((t) => t.bucket === "OVERDUE" || t.bucket === "TODAY"), tasksLater: tasks.filter((t) => t.bucket !== "OVERDUE" && t.bucket !== "TODAY").slice(0, 5),
    workOrders: wo.rows.filter((w) => w.open && (w.priority === "URGENT" || w.priority === "HIGH" || w.scheduledFor === today || w.status === "NEW")).slice(0, 10), workStats: wo.stats,
    bills: bills.unpaid.filter((b) => b.bucket === "OVERDUE" || b.bucket === "TODAY" || b.bucket === "THIS_WEEK"), billTotals: bills.totals,
    rentLate, rentOwedCents: rentLate.reduce((a, r) => a + r.dueCents - r.paidCents, 0),
    calendar: calendar.filter((c) => c.kind !== "BILL" && (c.overdue || c.date <= in14)),
    notices: units.increases.filter((i) => i.status === "OPEN"),
    vacant: units.units.filter((u) => u.vacant), lostCents: units.totals.lostCents,
    reviewCount: review, talOpen: tal.length,
  };
}
