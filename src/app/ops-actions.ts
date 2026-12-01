"use server";
/** Operations forms: work orders, contacts, tasks, bills to pay. */
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/services/audit";
import { parseAmountToCents } from "@/lib/engine/money";
import { CONTACT_KIND, WO_CATEGORY, WO_PRIORITY, WO_STATUS } from "@/lib/engine/ops";
import type { ActionState } from "./actions";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const money = (f: FormData, k: string) => { const v = str(f, k); return v ? parseAmountToCents(v.replace(/[$\s]/g, "")) : null; };
const date = (f: FormData, k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(str(f, k)) ? new Date(`${str(f, k)}T00:00:00Z`) : null);
const todayDate = () => new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
const oneOf = <T extends Record<string, unknown>>(v: string, map: T, fallback: keyof T) => (v in map ? v : (fallback as string));
const refresh = () => { revalidatePath("/ops", "layout"); revalidatePath("/reports/suppliers"); revalidatePath("/portfolio/calendar"); };
const ok = (message: string): ActionState => ({ ok: true, message });

async function own<T>(find: () => Promise<T | null>, id: string) { return id ? find() : null; }

// ---------- work orders
export async function saveWorkOrderAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  if (!str(f, "title")) return { error: "Say what needs doing, e.g. Leaking tap in the kitchen." };
  const tenant = await own(() => prisma.tenant.findFirst({ where: { id: str(f, "tenantId"), userId: u.id } }), str(f, "tenantId"));
  const building = await own(() => prisma.building.findFirst({ where: { id: str(f, "buildingId"), userId: u.id } }), str(f, "buildingId"));
  const contact = await own(() => prisma.contact.findFirst({ where: { id: str(f, "contactId"), userId: u.id } }), str(f, "contactId"));
  const invoice = await own(() => prisma.supplierInvoice.findFirst({ where: { id: str(f, "invoiceId"), userId: u.id }, select: { id: true } }), str(f, "invoiceId"));
  const status = oneOf(str(f, "status"), WO_STATUS, "NEW");
  const data = {
    title: str(f, "title").slice(0, 160), description: str(f, "description") || null,
    buildingId: building?.id ?? tenant?.buildingId ?? null, unit: str(f, "unit") || tenant?.unit || null, tenantId: tenant?.id ?? null,
    category: oneOf(str(f, "category"), WO_CATEGORY, "OTHER"), priority: oneOf(str(f, "priority"), WO_PRIORITY, "NORMAL"), status,
    reportedAt: date(f, "reportedAt") ?? todayDate(), scheduledFor: date(f, "scheduledFor"),
    completedAt: status === "DONE" ? date(f, "completedAt") ?? todayDate() : null,
    contactId: contact?.id ?? null, estimateCents: money(f, "estimate"), costCents: money(f, "cost"), invoiceId: invoice?.id ?? null, notes: str(f, "notes") || null,
  };
  const id = str(f, "id");
  if (id) {
    const w = await prisma.workOrder.findFirst({ where: { id, userId: u.id } });
    if (!w) return { error: "Work order not found." };
    await prisma.workOrder.update({ where: { id }, data });
    await audit(prisma, u.id, "WorkOrder", id, "workorder.update", { status: w.status }, { status });
    refresh();
    return ok("Saved.");
  }
  // Numbered WO-1, WO-2… (retry once if two are created at the same moment).
  for (let attempt = 0; attempt < 2; attempt++) {
    const last = await prisma.workOrder.findFirst({ where: { userId: u.id }, orderBy: { number: "desc" }, select: { number: true } });
    try {
      const w = await prisma.workOrder.create({ data: { userId: u.id, number: (last?.number ?? 0) + 1, ...data } });
      await audit(prisma, u.id, "WorkOrder", w.id, "workorder.create", undefined, { number: w.number, title: w.title });
      refresh();
      return ok(`Work order WO-${w.number} created.`);
    } catch (e) { if (attempt) throw e; }
  }
  return { error: "The work order couldn't be created." };
}

/** One-click status change from a list (Scheduled, In progress, Done…). */
export async function setWorkOrderStatusAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const w = await prisma.workOrder.findFirst({ where: { id: str(f, "id"), userId: u.id } });
  if (!w) return { error: "Work order not found." };
  const status = oneOf(str(f, "status"), WO_STATUS, w.status as keyof typeof WO_STATUS);
  await prisma.workOrder.update({ where: { id: w.id }, data: { status, completedAt: status === "DONE" ? w.completedAt ?? todayDate() : null } });
  await audit(prisma, u.id, "WorkOrder", w.id, "workorder.status", { status: w.status }, { status });
  refresh();
  return ok(`WO-${w.number}: ${WO_STATUS[status as keyof typeof WO_STATUS].label}.`);
}

export async function deleteWorkOrderAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  await prisma.workOrder.deleteMany({ where: { id: str(f, "id"), userId: u.id } });
  refresh();
  return ok("Removed.");
}

// ---------- contacts
export async function saveContactAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  if (!str(f, "name")) return { error: "Enter a name." };
  const email = str(f, "email");
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "That email address doesn't look right." };
  const data = {
    name: str(f, "name").slice(0, 120), company: str(f, "company") || null, kind: oneOf(str(f, "kind"), CONTACT_KIND, "CONTRACTOR"), trade: str(f, "trade") || null,
    phone: str(f, "phone") || null, email: email || null, address: str(f, "address") || null, licence: str(f, "licence") || null, notes: str(f, "notes") || null,
  };
  const id = str(f, "id");
  if (id) {
    if (!(await prisma.contact.findFirst({ where: { id, userId: u.id } }))) return { error: "Contact not found." };
    await prisma.contact.update({ where: { id }, data });
  } else await prisma.contact.create({ data: { userId: u.id, ...data } });
  await audit(prisma, u.id, "Contact", id || "new", id ? "contact.update" : "contact.create", undefined, { name: data.name });
  refresh();
  return ok(`${data.name} saved.`);
}

export async function deleteContactAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  await prisma.contact.deleteMany({ where: { id: str(f, "id"), userId: u.id } });
  refresh();
  return ok("Removed. Their work orders are kept.");
}

// ---------- tasks
export async function saveTaskAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  if (!str(f, "title")) return { error: "What needs doing?" };
  const building = await own(() => prisma.building.findFirst({ where: { id: str(f, "buildingId"), userId: u.id } }), str(f, "buildingId"));
  const data = { title: str(f, "title").slice(0, 200), dueDate: date(f, "dueDate"), buildingId: building?.id ?? null, notes: str(f, "notes") || null };
  const id = str(f, "id");
  if (id) {
    if (!(await prisma.task.findFirst({ where: { id, userId: u.id } }))) return { error: "Task not found." };
    await prisma.task.update({ where: { id }, data });
  } else await prisma.task.create({ data: { userId: u.id, ...data } });
  refresh();
  return ok("Task saved.");
}

export async function toggleTaskAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const t = await prisma.task.findFirst({ where: { id: str(f, "id"), userId: u.id } });
  if (!t) return { error: "Task not found." };
  await prisma.task.update({ where: { id: t.id }, data: { done: !t.done, doneAt: t.done ? null : new Date() } });
  refresh();
  return ok(t.done ? "Reopened." : "Done.");
}

export async function deleteTaskAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  await prisma.task.deleteMany({ where: { id: str(f, "id"), userId: u.id } });
  refresh();
  return ok("Removed.");
}

// ---------- bills
/** Record a payment made outside your imported statements (cheque, cash, card…), or undo it. */
export async function markBillPaidAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const inv = await prisma.supplierInvoice.findFirst({ where: { id: str(f, "id"), userId: u.id }, select: { id: true, supplier: true, invoiceNo: true } });
  if (!inv) return { error: "Bill not found." };
  if (str(f, "undo")) {
    await prisma.supplierInvoice.update({ where: { id: inv.id }, data: { paidAt: null, paidMethod: null, paidRef: null } });
    await audit(prisma, u.id, "SupplierInvoice", inv.id, "bill.unpaid", undefined, undefined);
    refresh();
    return ok("Marked as not paid.");
  }
  const paidAt = date(f, "paidAt") ?? todayDate();
  await prisma.supplierInvoice.update({ where: { id: inv.id }, data: { paidAt, paidMethod: str(f, "method") || null, paidRef: str(f, "ref") || null } });
  await audit(prisma, u.id, "SupplierInvoice", inv.id, "bill.paid", undefined, { paidAt: str(f, "paidAt"), method: str(f, "method"), ref: str(f, "ref") });
  refresh();
  return ok(`${inv.supplier}${inv.invoiceNo ? ` no. ${inv.invoiceNo}` : ""} marked paid.`);
}

/** A bill that came by mail or email without a PDF to upload. */
export async function enterBillAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const total = money(f, "total"), invoiceDate = date(f, "invoiceDate");
  if (!str(f, "supplier")) return { error: "Who is the bill from?" };
  if (total === null || total <= 0) return { error: "Enter the total to pay." };
  if (!invoiceDate) return { error: "Enter the bill's date." };
  const building = await own(() => prisma.building.findFirst({ where: { id: str(f, "buildingId"), userId: u.id } }), str(f, "buildingId"));
  const due = date(f, "dueDate");
  const inv = await prisma.supplierInvoice.create({
    data: {
      userId: u.id, supplier: str(f, "supplier").slice(0, 120), invoiceNo: str(f, "invoiceNo") || null, invoiceDate, dueDate: due ?? new Date(invoiceDate.getTime() + 30 * 86400000),
      description: str(f, "description") || null, buildingId: building?.id ?? null, subtotalCents: money(f, "subtotal"), gstCents: money(f, "gst"), qstCents: money(f, "qst"), totalCents: total,
      fileName: "(entered by hand)",
    },
  });
  await audit(prisma, u.id, "SupplierInvoice", inv.id, "bill.enter", undefined, { supplier: inv.supplier, totalCents: total });
  refresh();
  return ok(`Bill from ${inv.supplier} added.`);
}

// ---------- website maintenance requests
export async function setWebsiteIntakeAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const on = str(f, "on") === "1";
  await prisma.portfolioSettings.upsert({ where: { userId: u.id }, update: { websiteIntake: on }, create: { userId: u.id, websiteIntake: on } });
  await audit(prisma, u.id, "PortfolioSettings", u.id, "website.intake", undefined, { on });
  if (on) {
    const { intakeConfigured, pullWebsiteRequests } = await import("@/lib/services/intake");
    if (intakeConfigured()) await pullWebsiteRequests().catch(() => undefined);
  }
  refresh();
  return ok(on ? "The website's maintenance requests now arrive here." : "Website requests turned off for this account.");
}

export async function checkWebsiteNowAction(_: ActionState, _f: FormData): Promise<ActionState> {
  await requireUser();
  const { intakeConfigured, pullWebsiteRequests } = await import("@/lib/services/intake");
  if (!intakeConfigured()) return { error: "The website's inbox isn't connected yet: run npm run connect-website in the LedgerIQ folder, then restart." };
  try {
    const r = await pullWebsiteRequests();
    refresh();
    return ok(r.created ? `${r.created} new request${r.created === 1 ? "" : "s"} from the website.` : "No new request from the website.");
  } catch (e) { refresh(); return { error: (e as Error).message }; }
}
