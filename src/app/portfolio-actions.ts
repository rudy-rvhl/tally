"use server";
/** Portfolio forms: settings, building value, mortgages, vacancies, rent increases, TAL files, capex, reserves, rebates, fixed dates. */
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/services/audit";
import { parseAmountToCents } from "@/lib/engine/money";
import type { ActionState } from "./actions";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const money = (f: FormData, k: string) => { const v = str(f, k); return v ? parseAmountToCents(v.replace(/[$\s]/g, "")) : null; };
const date = (f: FormData, k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(str(f, k)) ? new Date(`${str(f, k)}T00:00:00Z`) : null);
/** "3.43", "3,43 %" → 343 basis points. */
const bps = (f: FormData, k: string) => { const v = str(f, k).replace(",", ".").replace(/[%\s]/g, ""); if (!v) return null; const n = Number(v); return Number.isFinite(n) && n >= 0 && n < 100 ? Math.round(n * 100) : NaN; };
const refresh = () => revalidatePath("/portfolio", "layout");
const ok = (message: string): ActionState => ({ ok: true, message });

async function ownBuilding(userId: string, id: string) {
  return id ? prisma.building.findFirst({ where: { id, userId }, select: { id: true, name: true } }) : null;
}

export async function savePortfolioSettingsAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const rate = bps(f, "fiveYearRate"), tal = bps(f, "talGuideline"), ltv = bps(f, "maxLtv");
  const minDcr = Number(str(f, "minDcr").replace(",", ".")), amort = Number(str(f, "amortYears"));
  if (Number.isNaN(rate) || Number.isNaN(tal) || Number.isNaN(ltv)) return { error: "Enter rates as percentages, e.g. 4.89." };
  if (!(minDcr >= 1 && minDcr <= 2)) return { error: "Minimum debt coverage is usually between 1.10 and 1.30." };
  if (!(amort >= 5 && amort <= 50)) return { error: "Qualifying amortization is in years, e.g. 25." };
  const data = { fiveYearRateBps: rate, talGuidelineBps: tal, talGuidelineYear: tal !== null ? new Date().getUTCFullYear() : null, maxLtvBps: ltv ?? 7500, minDcrX100: Math.round(minDcr * 100), qualifyingAmortYears: Math.round(amort) };
  await prisma.portfolioSettings.upsert({ where: { userId: u.id }, update: data, create: { userId: u.id, ...data } });
  await audit(prisma, u.id, "PortfolioSettings", u.id, "portfolio.settings", undefined, data);
  // New TAL percentage: the notice agent prepares (or updates) the notices coming due.
  if (tal !== null) { const { prepareRentNotices } = await import("@/lib/services/noticeAgent"); await prepareRentNotices(u.id).catch(() => undefined); }
  refresh();
  return ok("Saved. Every building is recalculated with these numbers.");
}

export async function saveBuildingFinanceAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const b = await ownBuilding(u.id, str(f, "buildingId"));
  if (!b) return { error: "Building not found." };
  const data = { marketValueCents: money(f, "value"), valueAsOf: date(f, "valueAsOf") ?? (money(f, "value") !== null ? new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`) : null), noiOverrideCents: money(f, "noi") };
  await prisma.building.update({ where: { id: b.id }, data });
  await audit(prisma, u.id, "Building", b.id, "building.finance", undefined, data);
  refresh();
  return ok(`Saved for ${b.name}.`);
}

export async function saveMortgageAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const b = await ownBuilding(u.id, str(f, "buildingId"));
  if (!b) return { error: "Choose the building." };
  const balance = money(f, "balance"), rate = bps(f, "rate"), asOf = date(f, "balanceAsOf"), maturity = date(f, "maturityDate");
  const years = Number(str(f, "amortYears").replace(",", "."));
  if (!str(f, "lender")) return { error: "Enter the lender, e.g. Desjardins." };
  if (balance === null || balance <= 0) return { error: "Enter the balance owed." };
  if (rate === null || Number.isNaN(rate) || rate <= 0) return { error: "Enter the interest rate, e.g. 3.43." };
  if (!asOf || !maturity) return { error: "Enter the date of the balance and the renewal date." };
  if (!(years > 0 && years <= 50)) return { error: "Enter the amortization left, in years (e.g. 22.5)." };
  const data = {
    buildingId: b.id, lender: str(f, "lender").slice(0, 80), balanceCents: balance, balanceAsOf: asOf, rateBps: rate!, amortizationMonths: Math.round(years * 12),
    paymentCents: money(f, "payment"), paymentsPerYear: [12, 26, 52, 24].includes(Number(str(f, "perYear"))) ? Number(str(f, "perYear")) : 12, maturityDate: maturity, notes: str(f, "notes") || null,
  };
  const id = str(f, "id");
  if (id) {
    const m = await prisma.mortgage.findFirst({ where: { id, userId: u.id } });
    if (!m) return { error: "Mortgage not found." };
    // Changing the amortization yourself: it's yours from now on (statements won't replace it).
    await prisma.mortgage.update({ where: { id }, data: { ...data, ...(Math.abs(m.amortizationMonths - data.amortizationMonths) > 1 ? { amortizationDerived: false } : {}) } });
  } else await prisma.mortgage.create({ data: { userId: u.id, ...data } });
  await audit(prisma, u.id, "Mortgage", id || "new", id ? "mortgage.update" : "mortgage.create", undefined, data);
  refresh();
  return ok(`Mortgage saved for ${b.name}.`);
}

export async function deleteMortgageAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const r = await prisma.mortgage.deleteMany({ where: { id: str(f, "id"), userId: u.id } });
  if (r.count) await audit(prisma, u.id, "Mortgage", str(f, "id"), "mortgage.delete", undefined, undefined);
  refresh();
  return ok("Mortgage removed.");
}

/** When an empty unit became empty (creates the unit's "vacant" row if there isn't one). */
export async function vacantSinceAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const since = date(f, "since");
  if (!since) return { error: "Enter the date the unit became empty." };
  const id = str(f, "vacancyId");
  if (id) {
    const t = await prisma.tenant.findFirst({ where: { id, userId: u.id, status: "VACANT" } });
    if (!t) return { error: "Unit not found." };
    await prisma.tenant.update({ where: { id }, data: { vacantSince: since, ...(money(f, "rent") ? { rentCents: money(f, "rent")! } : {}) } });
  } else {
    const b = await ownBuilding(u.id, str(f, "buildingId"));
    if (!b) return { error: "Building not found." };
    await prisma.tenant.create({ data: { userId: u.id, buildingId: b.id, unit: str(f, "unit") || null, name: "Vacant", status: "VACANT", rentCents: money(f, "rent") ?? 0, vacantSince: since, source: "Portfolio" } });
  }
  await audit(prisma, u.id, "Tenant", id || "new", "unit.vacant_since", undefined, { since: str(f, "since") });
  refresh();
  return ok("Saved.");
}

export async function saveRentIncreaseAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const t = await prisma.tenant.findFirst({ where: { id: str(f, "tenantId"), userId: u.id } });
  const leaseEnd = date(f, "leaseEnd"), proposed = money(f, "proposed");
  if (!t || !leaseEnd) return { error: "Tenant or lease end not found." };
  if (proposed === null || proposed <= 0) return { error: "Enter the new rent." };
  const response = ["PENDING", "ACCEPTED", "REFUSED"].includes(str(f, "response")) ? str(f, "response") : "PENDING";
  const sentAt = date(f, "sentAt");
  const data = { currentRentCents: t.rentCents, proposedRentCents: proposed, noticeSentAt: sentAt, response, notes: str(f, "notes") || null, status: response !== "PENDING" ? "ANSWERED" : sentAt ? "SENT" : "DRAFT" };
  await prisma.rentIncrease.upsert({ where: { tenantId_leaseEnd: { tenantId: t.id, leaseEnd } }, update: data, create: { userId: u.id, tenantId: t.id, leaseEnd, ...data } });
  await audit(prisma, u.id, "Tenant", t.id, "rent_increase.save", undefined, { leaseEnd: str(f, "leaseEnd"), ...data });
  refresh();
  return ok(data.noticeSentAt ? "Notice recorded." : "Saved.");
}

export async function saveTalFileAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const tenant = str(f, "tenantId") ? await prisma.tenant.findFirst({ where: { id: str(f, "tenantId"), userId: u.id } }) : null;
  const name = tenant?.name ?? str(f, "tenantName");
  if (!name) return { error: "Choose the tenant (or type their name)." };
  const hearing = str(f, "hearingAt");
  const data = {
    tenantId: tenant?.id ?? null, buildingId: tenant?.buildingId ?? ((await ownBuilding(u.id, str(f, "buildingId")))?.id ?? null), tenantName: name, unit: tenant?.unit ?? (str(f, "unit") || null),
    fileNo: str(f, "fileNo") || null, reason: str(f, "reason") || "NON_PAYMENT", amountClaimedCents: money(f, "claimed"), filedAt: date(f, "filedAt"),
    hearingAt: /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(hearing) ? new Date(hearing.length === 10 ? `${hearing}T09:00:00` : hearing) : null,
    decision: str(f, "decision") || null, settlementAmountCents: money(f, "settlement"), settlementDueAt: date(f, "settlementDueAt"), settlementPaidAt: date(f, "settlementPaidAt"),
    status: ["OPEN", "SETTLED", "CLOSED"].includes(str(f, "status")) ? str(f, "status") : "OPEN", notes: str(f, "notes") || null,
  };
  const id = str(f, "id");
  if (id) {
    if (!(await prisma.talFile.findFirst({ where: { id, userId: u.id } }))) return { error: "File not found." };
    await prisma.talFile.update({ where: { id }, data });
  } else await prisma.talFile.create({ data: { userId: u.id, ...data } });
  await audit(prisma, u.id, "TalFile", id || "new", id ? "tal.update" : "tal.create", undefined, { tenant: name, fileNo: data.fileNo });
  refresh();
  return ok("TAL file saved.");
}

export async function deleteTalFileAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  await prisma.talFile.deleteMany({ where: { id: str(f, "id"), userId: u.id } });
  refresh();
  return ok("Removed.");
}

export async function saveCapexAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const b = await ownBuilding(u.id, str(f, "buildingId"));
  if (!b) return { error: "Choose the building." };
  const estimate = money(f, "estimate");
  if (!str(f, "title")) return { error: "Describe the work, e.g. Roof replacement." };
  if (estimate === null) return { error: "Enter the estimated cost." };
  const status = ["PLANNED", "IN_PROGRESS", "DONE", "CANCELLED"].includes(str(f, "status")) ? str(f, "status") : "PLANNED";
  const data = { buildingId: b.id, title: str(f, "title").slice(0, 120), category: str(f, "category") || null, plannedFor: date(f, "plannedFor"), estimateCents: estimate, actualCents: money(f, "actual"), status, completedAt: status === "DONE" ? date(f, "completedAt") ?? new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`) : null, notes: str(f, "notes") || null };
  const id = str(f, "id");
  if (id) {
    if (!(await prisma.capexItem.findFirst({ where: { id, userId: u.id } }))) return { error: "Item not found." };
    await prisma.capexItem.update({ where: { id }, data });
  } else await prisma.capexItem.create({ data: { userId: u.id, ...data } });
  await audit(prisma, u.id, "CapexItem", id || "new", "capex.save", undefined, data);
  refresh();
  return ok("Saved.");
}

export async function deleteCapexAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  await prisma.capexItem.deleteMany({ where: { id: str(f, "id"), userId: u.id } });
  refresh();
  return ok("Removed.");
}

export async function addReserveAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const b = await ownBuilding(u.id, str(f, "buildingId"));
  const amount = money(f, "amount");
  if (!b) return { error: "Choose the building." };
  if (!amount) return { error: "Enter the amount (negative when money is taken out of the reserve)." };
  const signed = str(f, "direction") === "out" ? -Math.abs(amount) : Math.abs(amount);
  await prisma.reserveEntry.create({ data: { userId: u.id, buildingId: b.id, date: date(f, "date") ?? new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`), amountCents: signed, note: str(f, "note") || null } });
  await audit(prisma, u.id, "ReserveEntry", b.id, "reserve.add", undefined, { amountCents: signed });
  refresh();
  return ok("Reserve updated.");
}

export async function deleteReserveAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  await prisma.reserveEntry.deleteMany({ where: { id: str(f, "id"), userId: u.id } });
  refresh();
  return ok("Removed.");
}

export async function saveRebateAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const b = await ownBuilding(u.id, str(f, "buildingId"));
  const claim = money(f, "claim");
  if (!b) return { error: "Choose the building." };
  if (!str(f, "equipment")) return { error: "Describe the equipment, e.g. heat pump, unit 3." };
  if (claim === null) return { error: "Enter the rebate amount claimed." };
  const status = ["TO_SUBMIT", "SUBMITTED", "APPROVED", "RECEIVED", "REFUSED"].includes(str(f, "status")) ? str(f, "status") : "TO_SUBMIT";
  const data = {
    buildingId: b.id, unit: str(f, "unit") || null, program: str(f, "program") || "LogisVert", equipment: str(f, "equipment").slice(0, 120), installedAt: date(f, "installedAt"),
    costCents: money(f, "cost"), claimCents: claim, status, submittedAt: date(f, "submittedAt"), receivedAt: status === "RECEIVED" ? date(f, "receivedAt") ?? new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`) : date(f, "receivedAt"),
    receivedCents: money(f, "received") ?? (status === "RECEIVED" ? claim : null), reference: str(f, "reference") || null, notes: str(f, "notes") || null,
  };
  const id = str(f, "id");
  if (id) {
    if (!(await prisma.rebate.findFirst({ where: { id, userId: u.id } }))) return { error: "Rebate not found." };
    await prisma.rebate.update({ where: { id }, data });
  } else await prisma.rebate.create({ data: { userId: u.id, ...data } });
  await audit(prisma, u.id, "Rebate", id || "new", "rebate.save", undefined, data);
  refresh();
  return ok("Rebate saved.");
}

export async function deleteRebateAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  await prisma.rebate.deleteMany({ where: { id: str(f, "id"), userId: u.id } });
  refresh();
  return ok("Removed.");
}

export async function saveFixedDateAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const d = date(f, "date");
  if (!str(f, "title")) return { error: "Describe the date, e.g. Municipal taxes, 1st installment." };
  if (!d) return { error: "Enter the date." };
  const b = str(f, "buildingId") ? await ownBuilding(u.id, str(f, "buildingId")) : null;
  const kind = ["MUNICIPAL_TAX", "SCHOOL_TAX", "INSURANCE", "RATE_RESET", "OTHER"].includes(str(f, "kind")) ? str(f, "kind") : "OTHER";
  const data = { buildingId: b?.id ?? null, kind, title: str(f, "title").slice(0, 120), date: d, amountCents: money(f, "amount"), repeatsYearly: f.get("yearly") === "on", notes: str(f, "notes") || null };
  const id = str(f, "id");
  if (id) {
    if (!(await prisma.fixedDate.findFirst({ where: { id, userId: u.id } }))) return { error: "Date not found." };
    await prisma.fixedDate.update({ where: { id }, data });
  } else await prisma.fixedDate.create({ data: { userId: u.id, ...data } });
  await audit(prisma, u.id, "FixedDate", id || "new", "calendar.save", undefined, data);
  refresh();
  return ok("Added to the calendar.");
}

export async function deleteFixedDateAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  await prisma.fixedDate.deleteMany({ where: { id: str(f, "id"), userId: u.id } });
  refresh();
  return ok("Removed.");
}

/** Which building a mortgage read from a statement is on. */
export async function assignMortgageBuildingAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const m = await prisma.mortgage.findFirst({ where: { id: str(f, "id"), userId: u.id } });
  const b = await ownBuilding(u.id, str(f, "buildingId"));
  if (!m) return { error: "Mortgage not found." };
  if (!b) return { error: "Choose the building." };
  await prisma.mortgage.update({ where: { id: m.id }, data: { buildingId: b.id } });
  await audit(prisma, u.id, "Mortgage", m.id, "mortgage.building", { buildingId: m.buildingId }, { buildingId: b.id });
  refresh();
  return ok(`${m.lender} is on ${b.name}.`);
}

/** Read the loan sections of the statements already imported (each file once). */
export async function readMortgagesNowAction(_: ActionState, _f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const { readMortgagesFromStoredStatements } = await import("@/lib/services/mortgageSync");
  const r = await readMortgagesFromStoredStatements(u.id);
  refresh();
  return ok(r.created || r.updated ? `${r.created} mortgage${r.created === 1 ? "" : "s"} found, ${r.updated} updated, from ${r.statements} statement${r.statements === 1 ? "" : "s"}.` : "No new mortgage information in your imported statements. Statements you import from now on are read automatically.");
}

// ---------- rent increase notices (the notice agent)
const noticeIds = (f: FormData) => f.getAll("id").map(String).filter(Boolean);
async function ownNotices(userId: string, ids: string[]) {
  return prisma.rentIncrease.findMany({ where: { id: { in: ids }, userId }, include: { tenant: { select: { id: true, name: true, rentCents: true, building: { select: { company: { select: { address: true, phone: true, name: true } } } } } } } });
}
const noticesPath = () => revalidatePath("/portfolio", "layout");

export async function prepareNoticesNowAction(_: ActionState, _f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const s = await prisma.portfolioSettings.findUnique({ where: { userId: u.id }, select: { talGuidelineBps: true } });
  if (s?.talGuidelineBps == null) return { error: "Enter this year's TAL percentage on Portfolio → Financing first." };
  const { prepareRentNotices } = await import("@/lib/services/noticeAgent");
  const r = await prepareRentNotices(u.id);
  noticesPath();
  return ok(r.prepared || r.refreshed ? `${r.prepared} notice${r.prepared === 1 ? "" : "s"} prepared${r.refreshed ? `, ${r.refreshed} updated to the new percentage` : ""}.` : "Nothing new to prepare: every lease coming due already has its notice.");
}

/** Vetted: approve one or several notices (they must have the landlord's address and phone). */
export async function approveNoticesAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const list = await ownNotices(u.id, noticeIds(f));
  const missing = list.filter((r) => !r.tenant.building?.company.address || !r.tenant.building?.company.phone);
  if (missing.length) return { error: `Add the landlord's address and phone for ${[...new Set(missing.map((r) => r.tenant.building?.company.name))].join(", ")} (top of this page) before approving: they're printed on the notice.` };
  const ids = list.filter((r) => r.status === "DRAFT").map((r) => r.id);
  await prisma.rentIncrease.updateMany({ where: { id: { in: ids } }, data: { status: "APPROVED", approvedAt: new Date() } });
  for (const id of ids) await audit(prisma, u.id, "RentIncrease", id, "notice.approved", undefined, undefined);
  noticesPath();
  return ok(`${ids.length} notice${ids.length === 1 ? "" : "s"} approved, ready to send.`);
}

/** Change the new rent (or other conditions) of a notice; an approved one goes back to "to vet". */
export async function updateNoticeAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const [r] = await ownNotices(u.id, [str(f, "id")]);
  if (!r) return { error: "Notice not found." };
  if (r.status !== "DRAFT" && r.status !== "APPROVED") return { error: "This notice has already been sent." };
  const proposed = money(f, "proposed");
  if (proposed === null || proposed <= 0) return { error: "Enter the new rent." };
  await prisma.rentIncrease.update({ where: { id: r.id }, data: { proposedRentCents: proposed, otherChanges: str(f, "otherChanges") || null, edited: true, status: "DRAFT", approvedAt: null } });
  await audit(prisma, u.id, "RentIncrease", r.id, "notice.edited", { proposed: r.proposedRentCents }, { proposed });
  noticesPath();
  return ok("Saved. Approve it again when you're happy with it.");
}

export async function markNoticesSentAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const sentAt = date(f, "sentAt");
  if (!sentAt) return { error: "Enter the date the notices went out." };
  const list = (await ownNotices(u.id, noticeIds(f))).filter((r) => r.status === "APPROVED");
  if (!list.length) return { error: "Choose approved notices." };
  await prisma.rentIncrease.updateMany({ where: { id: { in: list.map((r) => r.id) } }, data: { status: "SENT", noticeSentAt: sentAt, sentVia: str(f, "via") || "Pronotif", proofRef: str(f, "proof") || null, response: "PENDING" } });
  for (const r of list) await audit(prisma, u.id, "RentIncrease", r.id, "notice.sent", undefined, { sentAt: str(f, "sentAt"), via: str(f, "via"), proof: str(f, "proof") });
  noticesPath();
  return ok(`${list.length} notice${list.length === 1 ? "" : "s"} recorded as sent. Tenants have one month to answer.`);
}

export async function recordNoticeAnswerAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const [r] = await ownNotices(u.id, [str(f, "id")]);
  if (!r) return { error: "Notice not found." };
  const response = ["ACCEPTED", "REFUSED", "LEAVING"].includes(str(f, "response")) ? str(f, "response") : null;
  const on = date(f, "responseAt") ?? new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  if (!response) return { error: "Choose the tenant's answer." };
  await prisma.rentIncrease.update({ where: { id: r.id }, data: { response, responseAt: on, status: "ANSWERED" } });
  const fmt = (c: number) => (c / 100).toLocaleString("en-CA", { style: "currency", currency: "CAD" });
  const { talApplicationBy } = await import("@/lib/engine/notice");
  if (response === "ACCEPTED" && r.renewalStart)
    await prisma.task.create({ data: { userId: u.id, title: `${r.tenant.name}: change the rent to ${fmt(r.proposedRentCents)} on their page (from ${r.renewalStart.toISOString().slice(0, 10)})`, dueDate: r.renewalStart } });
  if (response === "REFUSED")
    await prisma.task.create({ data: { userId: u.id, title: `${r.tenant.name} refused the increase: apply to the TAL (Demande de modification du bail) by ${talApplicationBy(on)}, or the lease renews at the same rent`, dueDate: new Date(`${talApplicationBy(on)}T00:00:00Z`) } });
  if (response === "LEAVING")
    await prisma.task.create({ data: { userId: u.id, title: `${r.tenant.name} is leaving at the end of the lease (${r.leaseEnd.toISOString().slice(0, 10)}): list the unit`, dueDate: new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`) } });
  await audit(prisma, u.id, "RentIncrease", r.id, "notice.answer", undefined, { response, on: on.toISOString().slice(0, 10) });
  noticesPath();
  return ok(response === "ACCEPTED" ? "Accepted. A task reminds you to change the rent on the renewal date." : response === "REFUSED" ? "Refused. A task reminds you of the deadline to apply to the TAL." : "Leaving. A task reminds you to list the unit.");
}

export async function withdrawNoticeAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  await prisma.rentIncrease.updateMany({ where: { id: str(f, "id"), userId: u.id, status: { in: ["DRAFT", "APPROVED"] } }, data: { status: "WITHDRAWN" } });
  noticesPath();
  return ok("Withdrawn: no notice for this lease.");
}

/** The landlord printed on the notices (per company). */
export async function saveLandlordAction(_: ActionState, f: FormData): Promise<ActionState> {
  const u = await requireUser();
  const co = await prisma.company.findFirst({ where: { id: str(f, "companyId"), userId: u.id } });
  if (!co) return { error: "Company not found." };
  if (!str(f, "address") || !str(f, "phone")) return { error: "The notice must show the landlord's address and phone number." };
  await prisma.company.update({ where: { id: co.id }, data: { address: str(f, "address"), phone: str(f, "phone"), signatory: str(f, "signatory") || null } });
  noticesPath();
  return ok(`Saved for ${co.name}.`);
}
