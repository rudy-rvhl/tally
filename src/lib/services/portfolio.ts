/**
 * Portfolio: financing (DCR, renewal, refinance headroom), units (vacancy, rent increases),
 * arrears & TAL files, capex & reserves, rebates, and the fixed-date calendar — all by building.
 */
import type { User } from "@prisma/client";
import { prisma } from "../db";
import { resolveScope } from "../scope";
import { loadAnalytic } from "./query";
import { isIncome, isSpending, spendOf } from "../engine/analytics";
import { monthKey } from "../engine/dates";
import { DAY, dcr, increasedRent, mortgageView, nextLeaseEnd, nextYearly, noticeStatus, noticeWindow, refinance, turnoverGaps, vacancy, type MortgageView, type NoticeStatus } from "../engine/portfolio";

const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = () => new Date(`${iso(new Date())}T00:00:00Z`);
const unitKey = (u: string | null) => (u ?? "").toLowerCase().replace(/^(unit|apt|app\.?|appartement|#)\s*/i, "").replace(/\s+/g, "");

export async function getSettings(userId: string) {
  const s = await prisma.portfolioSettings.findUnique({ where: { userId } });
  return { fiveYearRateBps: s?.fiveYearRateBps ?? null, talGuidelineBps: s?.talGuidelineBps ?? null, talGuidelineYear: s?.talGuidelineYear ?? null, maxLtvBps: s?.maxLtvBps ?? 7500, minDcr: (s?.minDcrX100 ?? 110) / 100, qualifyingAmortYears: s?.qualifyingAmortYears ?? 25 };
}
export type PortfolioSettingsView = Awaited<ReturnType<typeof getSettings>>;

/** Buildings in the company / building chosen at the top of the screen. */
export async function buildingsInScope(userId: string) {
  const r = await resolveScope(userId);
  const list = r.companies.flatMap((c) => c.buildings.map((b) => ({ ...b, company: c.name, companyId: c.id })));
  return r.building ? list.filter((b) => b.id === r.building!.id) : r.company ? list.filter((b) => b.companyId === r.company!.id) : list;
}

// ---------- financing
/** Net operating income: rent and other income, less operating costs. Debt payments (interest included), renovations and money movement are left out. */
function noiOf(txns: Awaited<ReturnType<typeof loadAnalytic>>["txns"]) {
  let income = 0, opex = 0;
  for (const t of txns) {
    if (isIncome(t)) income += t.amountCents;
    else if (isSpending(t)) {
      if (t.kind === "INTEREST" || /mortgage|hypoth|renovation|r[eé]novation/i.test(`${t.subcategory ?? ""}`)) continue;
      opex += spendOf(t);
    }
  }
  return { income, opex, noi: income - opex };
}

export async function loadFinancing(user: Pick<User, "id" | "baseCurrency">) {
  const settings = await getSettings(user.id);
  const buildings = await buildingsInScope(user.id);
  const ids = buildings.map((b) => b.id);
  const now = today();
  const from = new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), now.getUTCDate() + 1));
  const [facts, mortgages, { txns }] = await Promise.all([
    prisma.building.findMany({ where: { id: { in: ids } }, select: { id: true, marketValueCents: true, valueAsOf: true, noiOverrideCents: true } }),
    prisma.mortgage.findMany({ where: { userId: user.id, OR: [{ buildingId: { in: ids } }, { buildingId: null }] }, orderBy: { maturityDate: "asc" } }),
    loadAnalytic(user, { from: iso(from), to: iso(now) }),
  ]);
  const fact = new Map(facts.map((f) => [f.id, f]));
  const rows = buildings.map((b) => {
    const mine = txns.filter((t) => t.buildingId === b.id);
    const months = new Set(mine.map((t) => monthKey(t.date))).size;
    const { income, opex, noi } = noiOf(mine);
    const f = fact.get(b.id);
    // Less than a year of statements: scaled to 12 months (shown as an estimate).
    const annualized = months > 0 && months < 12 ? Math.round((noi * 12) / months) : noi;
    const noiCents = f?.noiOverrideCents ?? annualized;
    const ms: MortgageView[] = mortgages.filter((m) => m.buildingId === b.id).map((m) => mortgageView(m, now, settings.fiveYearRateBps));
    const debt = ms.reduce((a, m) => a + m.annualPaymentCents, 0);
    const debtAtRenewal = ms.length && settings.fiveYearRateBps !== null ? ms.reduce((a, m) => a + (m.renewal?.annualPaymentCents ?? m.annualPaymentCents), 0) : null;
    const balance = ms.reduce((a, m) => a + m.balanceTodayCents, 0);
    const refi = settings.fiveYearRateBps === null ? null : refinance({
      valueCents: f?.marketValueCents ?? null, noiCents, balanceCents: balance, rateBps: settings.fiveYearRateBps,
      maxLtvBps: settings.maxLtvBps, minDcr: settings.minDcr, amortYears: settings.qualifyingAmortYears,
    });
    return {
      id: b.id, name: b.name, company: b.company, incomeCents: income, opexCents: opex, noiCents, noiSource: f?.noiOverrideCents != null ? "SET" as const : months >= 12 ? "12M" as const : months > 0 ? "ESTIMATE" as const : "NONE" as const, months,
      marketValueCents: f?.marketValueCents ?? null, valueAsOf: f?.valueAsOf ? iso(f.valueAsOf) : null, noiOverrideCents: f?.noiOverrideCents ?? null,
      mortgages: ms, debtServiceCents: debt, dcr: dcr(noiCents, debt),
      debtAtRenewalCents: debtAtRenewal, dcrAtRenewal: debtAtRenewal === null ? null : dcr(noiCents, debtAtRenewal),
      balanceCents: balance, ltv: f?.marketValueCents ? balance / f.marketValueCents : null, refi,
    };
  });
  const total = (k: (r: (typeof rows)[number]) => number) => rows.reduce((a, r) => a + k(r), 0);
  return {
    settings, rows, mortgagesRaw: mortgages,
    blended: { noiCents: total((r) => r.noiCents), debtCents: total((r) => r.debtServiceCents), dcr: dcr(total((r) => r.noiCents), total((r) => r.debtServiceCents)) },
    nextMaturity: mortgages[0]?.maturityDate ? iso(mortgages[0].maturityDate) : null,
    /** Read from a statement, building not chosen yet (a company-wide account with several buildings). */
    unassigned: mortgages.filter((m) => !m.buildingId).map((m) => ({ ...mortgageView(m, now, settings.fiveYearRateBps), loanName: m.loanName })),
  };
}

// ---------- units: vacancy, turnover, rent increases
export async function loadUnits(user: Pick<User, "id" | "baseCurrency">) {
  const settings = await getSettings(user.id);
  const buildings = await buildingsInScope(user.id);
  const name = new Map(buildings.map((b) => [b.id, b.name]));
  const now = today();
  const tenants = await prisma.tenant.findMany({ where: { userId: user.id, buildingId: { in: [...name.keys()] } }, include: { rentIncreases: true }, orderBy: [{ unit: "asc" }] });
  // Units: everyone who lived there, newest first.
  const units = new Map<string, typeof tenants>();
  for (const t of tenants) { const k = `${t.buildingId}|${unitKey(t.unit)}`; units.set(k, [...(units.get(k) ?? []), t]); }
  const unitRows = [...units.entries()].map(([k, list]) => {
    const current = list.find((t) => t.status === "ACTIVE") ?? null;
    const vacant = list.find((t) => t.status === "VACANT") ?? null;
    const past = list.filter((t) => t.status === "PAST").sort((a, b) => (b.leaseEnd?.getTime() ?? 0) - (a.leaseEnd?.getTime() ?? 0));
    // Empty since: what you entered, else the day after the last tenant's lease ended, else when it was first listed empty.
    const since = !current ? vacant?.vacantSince ?? (past[0]?.leaseEnd ? new Date(past[0].leaseEnd.getTime() + DAY) : vacant?.createdAt ?? null) : null;
    const rent = vacant?.rentCents || past[0]?.rentCents || 0;
    const v = !current ? vacancy(since, rent, now) : { days: null, lostCents: null };
    const twoYears = new Date(now.getTime() - 730 * DAY);
    const gaps = turnoverGaps(list.filter((t) => t.status !== "VACANT").map((t) => ({ start: t.moveIn ?? t.leaseStart, end: t.status === "PAST" ? t.leaseEnd : null })));
    return {
      key: k, buildingId: list[0].buildingId!, building: name.get(list[0].buildingId!) ?? "", unit: list[0].unit ?? "—",
      vacant: !current, vacancyId: vacant?.id ?? null, since: since ? iso(since) : null, days: v.days, lostCents: v.lostCents, rentCents: current?.rentCents ?? rent,
      tenant: current?.name ?? null, moveOuts2y: past.filter((t) => t.leaseEnd && t.leaseEnd >= twoYears).length,
      avgGapDays: gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null,
    };
  }).sort((a, b) => Number(b.vacant) - Number(a.vacant) || (b.days ?? 0) - (a.days ?? 0) || a.building.localeCompare(b.building) || a.unit.localeCompare(b.unit, undefined, { numeric: true }));

  // Rent increases: every active lease's next renewal.
  const increases = tenants.filter((t) => t.status === "ACTIVE" && t.rentCents > 0).map((t) => {
    const end = nextLeaseEnd(t.leaseEnd, now);
    const w = noticeWindow(t.leaseStart, end);
    const saved = end ? t.rentIncreases.find((r) => iso(r.leaseEnd) === iso(end)) : undefined;
    const proposed = saved?.proposedRentCents ?? (settings.talGuidelineBps !== null ? increasedRent(t.rentCents, settings.talGuidelineBps) : null);
    const status: NoticeStatus | "NO_LEASE" = w ? noticeStatus(w, saved?.noticeSentAt ?? null, now) : "NO_LEASE";
    return {
      tenantId: t.id, building: name.get(t.buildingId!) ?? "", unit: t.unit ?? "—", tenant: t.name, rentCents: t.rentCents,
      leaseEnd: end ? iso(end) : null, window: w, proposedCents: proposed, increaseCents: proposed !== null ? proposed - t.rentCents : null,
      noticeSentAt: saved?.noticeSentAt ? iso(saved.noticeSentAt) : null, response: saved?.response ?? null, status,
      // A tenant has a month after receiving the notice to answer; no answer means they accept.
      answerBy: saved?.noticeSentAt ? iso(new Date(saved.noticeSentAt.getTime() + 30 * DAY)) : null,
    };
  }).sort((a, b) => (a.window?.closes ?? "9999").localeCompare(b.window?.closes ?? "9999"));
  return {
    settings, units: unitRows, increases,
    totals: {
      units: unitRows.length, vacant: unitRows.filter((u) => u.vacant).length, lostCents: unitRows.reduce((a, u) => a + (u.lostCents ?? 0), 0),
      extraRentCents: increases.reduce((a, i) => a + (i.increaseCents ?? 0), 0),
    },
  };
}

// ---------- arrears & TAL
export async function loadArrears(user: Pick<User, "id" | "baseCurrency">) {
  const buildings = await buildingsInScope(user.id);
  const name = new Map(buildings.map((b) => [b.id, b.name]));
  const { loadRentRoll, thisMonth } = await import("./rentroll");
  const rr = await loadRentRoll(user, thisMonth());
  const inScope = rr.rows.filter((r) => r.tenant.buildingId && name.has(r.tenant.buildingId));
  const files = await prisma.talFile.findMany({ where: { userId: user.id, OR: [{ buildingId: { in: [...name.keys()] } }, { buildingId: null }] }, orderBy: [{ status: "asc" }, { hearingAt: "asc" }] });
  const arrears = inScope.map((r) => ({
    tenantId: r.tenant.id, tenant: r.tenant.name, building: r.building ?? "", unit: r.tenant.unit ?? "—", rentCents: r.tenant.rentCents,
    // Your statements say…; the rent roll report says…
    owedCents: Math.max(0, r.ledger.balanceCents), reportedCents: r.tenant.reportedBalanceCents, reportedAsOf: r.tenant.reportedBalanceAsOf ? iso(r.tenant.reportedBalanceAsOf) : null,
    lastPayment: r.ledger.lastPayment ? iso(r.ledger.lastPayment) : null,
    file: files.find((f) => f.tenantId === r.tenant.id && f.status === "OPEN")?.id ?? null,
  })).filter((a) => a.owedCents > 0 || (a.reportedCents ?? 0) > 0).sort((a, b) => Math.max(b.owedCents, b.reportedCents ?? 0) - Math.max(a.owedCents, a.reportedCents ?? 0));
  const now = today();
  const fileRows = files.map((f) => {
    const t = inScope.find((r) => r.tenant.id === f.tenantId);
    const overdue = f.status === "OPEN" && f.settlementDueAt && !f.settlementPaidAt && f.settlementDueAt < now;
    return {
      ...f, building: f.buildingId ? name.get(f.buildingId) ?? "" : "", owedNowCents: t ? Math.max(0, t.ledger.balanceCents) : null,
      filedAt: f.filedAt ? iso(f.filedAt) : null, hearingAt: f.hearingAt ? f.hearingAt.toISOString() : null,
      settlementDueAt: f.settlementDueAt ? iso(f.settlementDueAt) : null, settlementPaidAt: f.settlementPaidAt ? iso(f.settlementPaidAt) : null,
      overdue: !!overdue,
    };
  });
  return { arrears, files: fileRows, tenants: inScope.map((r) => ({ id: r.tenant.id, label: `${r.building ?? ""} ${r.tenant.unit ?? ""} · ${r.tenant.name}`, buildingId: r.tenant.buildingId, unit: r.tenant.unit, name: r.tenant.name })), buildings };
}

// ---------- capex, reserves, rebates
export async function loadCapex(user: Pick<User, "id" | "baseCurrency">) {
  const buildings = await buildingsInScope(user.id);
  const ids = buildings.map((b) => b.id);
  const [items, reserve, rebates] = await Promise.all([
    prisma.capexItem.findMany({ where: { userId: user.id, buildingId: { in: ids } }, orderBy: [{ plannedFor: "asc" }, { createdAt: "asc" }] }),
    prisma.reserveEntry.findMany({ where: { userId: user.id, buildingId: { in: ids } }, orderBy: { date: "desc" } }),
    prisma.rebate.findMany({ where: { userId: user.id, buildingId: { in: ids } }, orderBy: [{ status: "asc" }, { installedAt: "asc" }] }),
  ]);
  // A rebate deposit in your bank (Hydro-Québec / LogisVert) with the claimed amount.
  const pending = rebates.filter((r) => r.status !== "RECEIVED" && r.status !== "REFUSED");
  const deposits = pending.length ? await prisma.transaction.findMany({
    where: { userId: user.id, excluded: false, amountCents: { in: pending.map((r) => r.claimCents) }, OR: [{ description: { contains: "logis", mode: "insensitive" } }, { description: { contains: "hydro", mode: "insensitive" } }, { description: { contains: "subvention", mode: "insensitive" } }, { description: { contains: "rebate", mode: "insensitive" } }] },
    select: { id: true, date: true, amountCents: true, description: true },
  }) : [];
  const used = new Set<string>();
  const perBuilding = buildings.map((b) => {
    const mine = items.filter((i) => i.buildingId === b.id);
    const res = reserve.filter((r) => r.buildingId === b.id);
    const balance = res.reduce((a, r) => a + r.amountCents, 0);
    const planned = mine.filter((i) => i.status === "PLANNED" || i.status === "IN_PROGRESS").reduce((a, i) => a + i.estimateCents, 0);
    return {
      id: b.id, name: b.name, items: mine.map((i) => ({ ...i, plannedFor: i.plannedFor ? iso(i.plannedFor) : null, completedAt: i.completedAt ? iso(i.completedAt) : null })),
      reserve: res.map((r) => ({ ...r, date: iso(r.date) })), reserveCents: balance, plannedCents: planned, gapCents: planned - balance,
      rebates: rebates.filter((r) => r.buildingId === b.id).map((r) => {
        const dep = r.status !== "RECEIVED" ? deposits.find((d) => !used.has(d.id) && d.amountCents === r.claimCents && (!r.submittedAt || d.date >= r.submittedAt)) : undefined;
        if (dep) used.add(dep.id);
        return { ...r, installedAt: r.installedAt ? iso(r.installedAt) : null, submittedAt: r.submittedAt ? iso(r.submittedAt) : null, receivedAt: r.receivedAt ? iso(r.receivedAt) : null, inBank: dep ? { id: dep.id, date: iso(dep.date), description: dep.description } : null };
      }),
    };
  });
  return {
    buildings: perBuilding,
    totals: {
      reserveCents: perBuilding.reduce((a, b) => a + b.reserveCents, 0), plannedCents: perBuilding.reduce((a, b) => a + b.plannedCents, 0),
      rebatesPendingCents: rebates.filter((r) => ["TO_SUBMIT", "SUBMITTED", "APPROVED"].includes(r.status)).reduce((a, r) => a + r.claimCents, 0),
      rebatesReceivedCents: rebates.filter((r) => r.status === "RECEIVED").reduce((a, r) => a + (r.receivedCents ?? r.claimCents), 0),
    },
  };
}

// ---------- calendar
export type CalendarKind = "MUNICIPAL_TAX" | "SCHOOL_TAX" | "INSURANCE" | "RATE_RESET" | "OTHER" | "MORTGAGE_RENEWAL" | "RENT_NOTICE" | "TAL_HEARING" | "TAL_SETTLEMENT" | "CAPEX" | "LEASE_END" | "WORK_ORDER" | "BILL";
export interface CalendarItem { date: string; kind: CalendarKind; title: string; building: string | null; amountCents: number | null; href?: string; fixedId?: string; overdue?: boolean }

export async function loadCalendar(user: Pick<User, "id" | "baseCurrency">, monthsAhead = 12) {
  const buildings = await buildingsInScope(user.id);
  const name = new Map(buildings.map((b) => [b.id, b.name]));
  const now = today();
  const until = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + monthsAhead, now.getUTCDate()));
  const [fixed, mortgages, talFiles, capex, units] = await Promise.all([
    prisma.fixedDate.findMany({ where: { userId: user.id, OR: [{ buildingId: { in: [...name.keys()] } }, { buildingId: null }] } }),
    prisma.mortgage.findMany({ where: { userId: user.id, OR: [{ buildingId: { in: [...name.keys()] } }, { buildingId: null }] } }),
    prisma.talFile.findMany({ where: { userId: user.id, status: "OPEN" } }),
    prisma.capexItem.findMany({ where: { userId: user.id, buildingId: { in: [...name.keys()] }, status: { in: ["PLANNED", "IN_PROGRESS"] }, plannedFor: { not: null } } }),
    loadUnits(user),
  ]);
  const items: CalendarItem[] = [];
  const within = (d: Date) => d >= now && d <= until;
  for (const f of fixed) {
    const d = f.repeatsYearly ? nextYearly(f.date, now) : f.date;
    if (d <= until && (f.repeatsYearly || d >= new Date(now.getTime() - 30 * DAY)))
      items.push({ date: iso(d), kind: f.kind as CalendarKind, title: f.title, building: f.buildingId ? name.get(f.buildingId) ?? null : null, amountCents: f.amountCents, fixedId: f.id, overdue: d < now });
  }
  for (const m of mortgages) {
    // The renewal itself, and a reminder 4 months before to shop the rate.
    items.push({ date: iso(m.maturityDate), kind: "MORTGAGE_RENEWAL", title: `${m.lender} mortgage renews (${(m.rateBps / 100).toFixed(2)}% now)`, building: m.buildingId ? name.get(m.buildingId) ?? null : null, amountCents: null, href: "/portfolio" });
    const shop = new Date(Date.UTC(m.maturityDate.getUTCFullYear(), m.maturityDate.getUTCMonth() - 4, m.maturityDate.getUTCDate()));
    items.push({ date: iso(shop), kind: "MORTGAGE_RENEWAL", title: `Start shopping the ${m.lender} renewal (4 months before)`, building: m.buildingId ? name.get(m.buildingId) ?? null : null, amountCents: null, href: "/portfolio" });
  }
  for (const i of units.increases) if (i.window && i.status !== "SENT") {
    items.push({ date: i.window.opens, kind: "RENT_NOTICE", title: `Rent increase notice can go out: ${i.building} ${i.unit} (${i.tenant})`, building: i.building, amountCents: i.increaseCents, href: "/portfolio/units" });
    items.push({ date: i.window.closes, kind: "RENT_NOTICE", title: `Last day for the rent increase notice: ${i.building} ${i.unit} (${i.tenant})`, building: i.building, amountCents: i.increaseCents, href: "/portfolio/units", overdue: i.status === "MISSED" });
  }
  for (const f of talFiles) {
    if (f.hearingAt) items.push({ date: iso(f.hearingAt), kind: "TAL_HEARING", title: `TAL hearing: ${f.tenantName}${f.fileNo ? ` (file ${f.fileNo})` : ""}`, building: f.buildingId ? name.get(f.buildingId) ?? null : null, amountCents: f.amountClaimedCents, href: "/portfolio/tal" });
    if (f.settlementDueAt && !f.settlementPaidAt) items.push({ date: iso(f.settlementDueAt), kind: "TAL_SETTLEMENT", title: `${f.tenantName}: settlement payment due`, building: f.buildingId ? name.get(f.buildingId) ?? null : null, amountCents: f.settlementAmountCents, href: "/portfolio/tal", overdue: f.settlementDueAt < now });
  }
  // Operations: scheduled repairs, and unpaid bills by due date.
  const [work, bills] = await Promise.all([
    prisma.workOrder.findMany({ where: { userId: user.id, status: { in: ["NEW", "SCHEDULED", "IN_PROGRESS", "WAITING"] }, scheduledFor: { not: null }, OR: [{ buildingId: { in: [...name.keys()] } }, { buildingId: null }] }, include: { contact: { select: { name: true } } } }),
    import("./ops").then((m) => m.loadBills(user)),
  ]);
  for (const w of work) items.push({ date: iso(w.scheduledFor!), kind: "WORK_ORDER", title: `WO-${w.number} ${w.title}${w.contact ? ` (${w.contact.name})` : ""}`, building: w.buildingId ? name.get(w.buildingId) ?? null : null, amountCents: w.estimateCents, href: `/ops/work-orders#wo-${w.number}`, overdue: w.scheduledFor! < now });
  for (const b of bills.unpaid) items.push({ date: b.due, kind: "BILL", title: `Pay ${b.supplier}${b.invoiceNo ? ` no. ${b.invoiceNo}` : ""}`, building: b.building, amountCents: b.totalCents, href: "/ops/bills", overdue: b.bucket === "OVERDUE" });
  // Rent notices: the tenant's answer, and the deadline to apply to the TAL after a refusal.
  const notices = await prisma.rentIncrease.findMany({ where: { userId: user.id, OR: [{ status: "SENT" }, { status: "ANSWERED", response: "REFUSED" }], tenant: { buildingId: { in: [...name.keys()] } } }, include: { tenant: { select: { name: true, unit: true, buildingId: true } } } });
  const { answerBy, talApplicationBy } = await import("../engine/notice");
  for (const n of notices) {
    const b = n.tenant.buildingId ? name.get(n.tenant.buildingId) ?? null : null;
    if (n.status === "SENT" && n.noticeSentAt) items.push({ date: answerBy(n.noticeSentAt), kind: "RENT_NOTICE", title: `${n.tenant.name} (${n.tenant.unit ?? ""}): answer to the rent increase due (no answer = accepted)`, building: b, amountCents: n.proposedRentCents - n.currentRentCents, href: "/portfolio/notices" });
    if (n.response === "REFUSED" && n.responseAt) { const by = talApplicationBy(n.responseAt); items.push({ date: by, kind: "TAL_HEARING", title: `${n.tenant.name} refused the increase: apply to the TAL by today`, building: b, amountCents: null, href: "/portfolio/notices", overdue: by < iso(now) }); }
  }
  for (const c of capex) items.push({ date: iso(c.plannedFor!), kind: "CAPEX", title: `Planned work: ${c.title}`, building: name.get(c.buildingId) ?? null, amountCents: c.estimateCents, href: "/portfolio/capex", overdue: c.plannedFor! < now });
  const keep = items.filter((i) => i.overdue || within(new Date(`${i.date}T00:00:00Z`)));
  return keep.sort((a, b) => Number(!!b.overdue && a.date >= iso(now)) - Number(!!a.overdue && b.date >= iso(now)) || a.date.localeCompare(b.date));
}
