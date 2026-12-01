/** Everything about one tenant beyond their payments: lease timeline, rent notices, TAL cases, work orders. */
import { prisma } from "../db";
import { getSettings } from "./portfolio";
import { increasedRent, nextLeaseEnd, noticeStatus, noticeWindow } from "../engine/portfolio";
import { answerBy, coTenants, talApplicationBy } from "../engine/notice";
import { LEAD_DAYS } from "./noticeAgent";
import { isOpen } from "../engine/ops";

const DAY = 86400000;
const iso = (d: Date) => d.toISOString().slice(0, 10);

export async function loadTenantProfile(userId: string, tenantId: string) {
  const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, userId }, include: { account: { select: { name: true, institution: true, mask: true } } } });
  if (!tenant) return null;
  const [settings, notices, tal, work] = await Promise.all([
    getSettings(userId),
    prisma.rentIncrease.findMany({ where: { tenantId, userId }, orderBy: { leaseEnd: "desc" } }),
    prisma.talFile.findMany({ where: { tenantId, userId }, orderBy: [{ status: "asc" }, { createdAt: "desc" }] }),
    prisma.workOrder.findMany({ where: { tenantId, userId }, orderBy: { reportedAt: "desc" }, include: { contact: { select: { name: true } } } }),
  ]);
  const today = new Date(`${iso(new Date())}T00:00:00Z`);
  // The lease now: its next end (leases renew by themselves), and this year's notice window.
  const end = tenant.status === "ACTIVE" ? nextLeaseEnd(tenant.leaseEnd, today) : tenant.leaseEnd;
  const window = end && tenant.status === "ACTIVE" ? noticeWindow(tenant.leaseStart && tenant.leaseStart < end ? tenant.leaseStart : null, end) : null;
  const current = end ? notices.find((n) => iso(n.leaseEnd) === iso(end)) : undefined;
  const leaseMonths = tenant.leaseStart && tenant.leaseEnd ? Math.round((tenant.leaseEnd.getTime() + DAY - tenant.leaseStart.getTime()) / (DAY * 30.44)) : null;
  const names = coTenants(tenant.name);
  return {
    tenant, names,
    lease: {
      start: tenant.leaseStart ? iso(tenant.leaseStart) : null, end: tenant.leaseEnd ? iso(tenant.leaseEnd) : null, months: leaseMonths,
      nextEnd: end ? iso(end) : null, renewsBySelf: !!(end && tenant.leaseEnd && iso(end) !== iso(tenant.leaseEnd)),
      window, windowStatus: window ? noticeStatus(window, current?.noticeSentAt ?? null, today) : null,
      // When the agent will prepare this year's notice, if it hasn't yet.
      agentPreparesOn: window && !current ? iso(new Date(new Date(`${window.opens}T00:00:00Z`).getTime() - LEAD_DAYS * DAY)) : null,
      suggestedRentCents: settings.talGuidelineBps !== null && tenant.rentCents > 0 ? increasedRent(tenant.rentCents, settings.talGuidelineBps) : null,
    },
    notices: notices.map((n) => ({
      id: n.id, leaseEnd: iso(n.leaseEnd), status: n.status, response: n.response, preparedBy: n.preparedBy,
      currentCents: n.currentRentCents, proposedCents: n.proposedRentCents,
      sentAt: n.noticeSentAt ? iso(n.noticeSentAt) : null, sentVia: n.sentVia, proofRef: n.proofRef,
      responseAt: n.responseAt ? iso(n.responseAt) : null,
      answerBy: n.noticeSentAt ? answerBy(n.noticeSentAt) : null,
      talBy: n.response === "REFUSED" && n.responseAt ? talApplicationBy(n.responseAt) : null,
      renewalStart: n.renewalStart ? iso(n.renewalStart) : null, renewalEnd: n.renewalEnd ? iso(n.renewalEnd) : null,
    })),
    tal: tal.map((f) => ({
      ...f, filedAt: f.filedAt ? iso(f.filedAt) : null, hearingAt: f.hearingAt?.toISOString() ?? null,
      settlementDueAt: f.settlementDueAt ? iso(f.settlementDueAt) : null, settlementPaidAt: f.settlementPaidAt ? iso(f.settlementPaidAt) : null,
      overdue: f.status === "OPEN" && !!f.settlementDueAt && !f.settlementPaidAt && f.settlementDueAt < today,
    })),
    work: work.map((w) => ({ id: w.id, number: w.number, title: w.title, status: w.status, priority: w.priority, open: isOpen(w.status), reportedAt: iso(w.reportedAt), source: w.source, contractor: w.contact?.name ?? null })),
  };
}
