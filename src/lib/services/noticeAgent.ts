/**
 * Rent increase notice agent.
 *
 * Every day (and on demand) it looks at every lease and, from 45 days before its notice window opens, prepares
 * the notice: the TAL model notice (TAL-806) filled in with the tenants, the dwelling, the current rent, the new
 * rent at this year's TAL percentage (rounded down to the dollar), the renewal dates and the landlord, plus the
 * TAL's model reply (TAL-810). Each co-tenant gets their own copy. You vet and approve them; approved notices
 * download as a pack (PDFs + a list of recipients) to send through Pronotif or by registered mail; then you record
 * when they went out and what each tenant answered. Nothing is sent by the app.
 */
import type { User } from "@prisma/client";
import { prisma } from "../db";
import { audit } from "./audit";
import { getSettings, buildingsInScope } from "./portfolio";
import { increasedRent, nextLeaseEnd, noticeWindow } from "../engine/portfolio";
import { answerBy, coTenants, noticeFileName, renewalPeriod, talApplicationBy } from "../engine/notice";
import type { NoticeData } from "../engine/noticePdf";

const DAY = 86400000;
export const LEAD_DAYS = 45;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const at = (s: string) => new Date(`${s}T00:00:00Z`);
const todayDate = () => at(iso(new Date()));

/** Prepare the notices that are coming due. Returns how many were prepared or refreshed. */
export async function prepareRentNotices(userId?: string): Promise<{ prepared: number; refreshed: number; users: number }> {
  const out = { prepared: 0, refreshed: 0, users: 0 };
  const settings = await prisma.portfolioSettings.findMany({ where: { talGuidelineBps: { not: null }, ...(userId ? { userId } : {}) }, select: { userId: true, talGuidelineBps: true } });
  const now = todayDate();
  for (const s of settings) {
    const pct = s.talGuidelineBps!;
    let prepared = 0, firstClose: string | null = null;
    const tenants = await prisma.tenant.findMany({ where: { userId: s.userId, status: "ACTIVE", rentCents: { gt: 0 }, leaseEnd: { not: null } }, include: { rentIncreases: true } });
    for (const t of tenants) {
      const end = nextLeaseEnd(t.leaseEnd, now);
      const w = end ? noticeWindow(t.leaseStart, end) : null;
      if (!end || !w) continue;
      if (now.getTime() < at(w.opens).getTime() - LEAD_DAYS * DAY || iso(now) > w.closes) continue;
      const existing = t.rentIncreases.find((r) => iso(r.leaseEnd) === iso(end));
      const proposed = increasedRent(t.rentCents, pct);
      if (!existing) {
        const ren = renewalPeriod(t.leaseStart && t.leaseStart < end ? t.leaseStart : null, end);
        await prisma.rentIncrease.create({ data: { userId: s.userId, tenantId: t.id, leaseEnd: end, currentRentCents: t.rentCents, proposedRentCents: proposed, status: "DRAFT", preparedBy: "AGENT", guidelineBps: pct, renewalStart: at(ren.start), renewalEnd: at(ren.end) } });
        prepared++;
        if (!firstClose || w.closes < firstClose) firstClose = w.closes;
      } else if (existing.status === "DRAFT" && existing.preparedBy === "AGENT" && !existing.edited && (existing.guidelineBps !== pct || existing.currentRentCents !== t.rentCents)) {
        // You changed the TAL percentage (or the rent): drafts you haven't touched follow.
        await prisma.rentIncrease.update({ where: { id: existing.id }, data: { proposedRentCents: proposed, guidelineBps: pct, currentRentCents: t.rentCents } });
        out.refreshed++;
      }
    }
    if (prepared) {
      out.prepared += prepared; out.users++;
      await prisma.task.create({ data: { userId: s.userId, title: `Vet ${prepared} rent increase notice${prepared === 1 ? "" : "s"} prepared for you (Portfolio → Rent notices); the first must reach the tenant by ${firstClose}`, dueDate: at(firstClose! < iso(new Date(now.getTime() + 7 * DAY)) ? iso(now) : iso(new Date(now.getTime() + 7 * DAY))) } });
      await audit(prisma, s.userId, "RentIncrease", "agent", "notice.agent.prepared", undefined, { prepared, guidelineBps: pct });
    }
  }
  if (out.prepared) console.log(`  LedgerIQ: ${out.prepared} rent increase notice(s) prepared for you to vet (Portfolio → Rent notices).`);
  return out;
}

export type NoticeStage = "TO_VET" | "READY" | "SENT" | "ANSWERED" | "WITHDRAWN";

export async function loadNotices(user: Pick<User, "id" | "baseCurrency">) {
  const settings = await getSettings(user.id);
  const buildings = await buildingsInScope(user.id);
  const ids = buildings.map((b) => b.id);
  const rows = await prisma.rentIncrease.findMany({
    where: { userId: user.id, tenant: { buildingId: { in: ids } } },
    include: { tenant: { include: { building: { include: { company: true } } } } }, orderBy: [{ leaseEnd: "asc" }],
  });
  const now = todayDate();
  const year = (s: string) => Number(s.slice(0, 4));
  const list = rows.map((r) => {
    const t = r.tenant, b = t.building!, co = b.company;
    const w = noticeWindow(t.leaseStart && t.leaseStart < r.leaseEnd ? t.leaseStart : null, r.leaseEnd);
    const stage: NoticeStage = r.status === "WITHDRAWN" ? "WITHDRAWN" : r.status === "ANSWERED" || r.response !== "PENDING" ? "ANSWERED" : r.status === "SENT" || r.noticeSentAt ? "SENT" : r.status === "APPROVED" ? "READY" : "TO_VET";
    const daysToClose = w ? Math.round((at(w.closes).getTime() - now.getTime()) / DAY) : null;
    const names = coTenants(t.name);
    return {
      id: r.id, tenantId: t.id, tenant: t.name, names, email: t.email, phone: t.phone, building: b.name, unit: t.unit, company: co.name, companyId: co.id,
      leaseEnd: iso(r.leaseEnd), window: w, daysToClose, stage, status: r.status, preparedBy: r.preparedBy, edited: r.edited,
      currentCents: r.currentRentCents, proposedCents: r.proposedRentCents, pct: (r.proposedRentCents - r.currentRentCents) / r.currentRentCents,
      guidelineBps: r.guidelineBps, renewalStart: r.renewalStart ? iso(r.renewalStart) : null, renewalEnd: r.renewalEnd ? iso(r.renewalEnd) : null,
      approvedAt: r.approvedAt?.toISOString() ?? null, sentAt: r.noticeSentAt ? iso(r.noticeSentAt) : null, sentVia: r.sentVia, proofRef: r.proofRef,
      response: r.response, responseAt: r.responseAt ? iso(r.responseAt) : null,
      answerBy: r.noticeSentAt ? answerBy(r.noticeSentAt) : null,
      talBy: r.response === "REFUSED" && r.responseAt ? talApplicationBy(r.responseAt) : null,
      // The TAL publishes a new percentage each January: a notice given in a later year needs that year's.
      staleGuideline: !!w && settings.talGuidelineYear !== null && year(w.opens) > settings.talGuidelineYear && (r.status === "DRAFT" || r.status === "APPROVED"),
      missedWindow: !!w && iso(now) > w.closes && !r.noticeSentAt,
      landlordReady: !!(co.address && co.phone),
    };
  });
  const companies = await prisma.company.findMany({ where: { userId: user.id, id: { in: [...new Set(buildings.map((b) => b.companyId))] } }, select: { id: true, name: true, address: true, phone: true, signatory: true } });
  return { settings, list, companies };
}

/** The filled-in notice for each co-tenant of a rent increase. */
export async function noticeDocuments(userId: string, id: string): Promise<{ fileName: string; data: NoticeData; email: string | null; phone: string | null }[]> {
  const r = await prisma.rentIncrease.findFirst({ where: { id, userId }, include: { tenant: { include: { building: { include: { company: true } } } } } });
  if (!r || !r.tenant.building) return [];
  const t = r.tenant, b = t.building!, co = b.company;
  const ren = r.renewalStart && r.renewalEnd ? { start: iso(r.renewalStart), end: iso(r.renewalEnd) } : renewalPeriod(t.leaseStart, r.leaseEnd);
  const names = coTenants(t.name);
  const unit = t.unit ? (/^(unit|apt|app|logement)/i.test(t.unit) ? t.unit : `Logement ${t.unit}`) : null;
  const dwelling = [unit, b.address || b.name].filter(Boolean).join(", ");
  return names.map((n) => ({
    fileName: noticeFileName(b.name, t.unit, n), email: t.email, phone: t.phone,
    data: {
      tenantNames: names, recipient: n, dwelling, currentRentCents: r.currentRentCents, newRentCents: r.proposedRentCents,
      renewalStart: ren.start, renewalEnd: ren.end, otherChanges: r.otherChanges,
      landlordName: co.signatory ? `${co.name}, par ${co.signatory}` : co.name, landlordAddress: co.address ?? "", landlordPhone: co.phone ?? "",
      noticeDate: r.noticeSentAt ? iso(r.noticeSentAt) : null,
    },
  }));
}
