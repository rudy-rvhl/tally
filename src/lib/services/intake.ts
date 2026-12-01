/**
 * Maintenance requests from your website → work orders.
 *
 * The website (unchanged) delivers each request to its Gmail inbox as "[Maintenance – …] building – Unit … – …"
 * with every field and the photos. This app, on your computer, reads those emails from the inbox over IMAP
 * with a Gmail app password (only outgoing connections to imap.gmail.com, only once you've connected it:
 * npm run connect-website), files each one as a work order (building, unit, tenant, category, urgency,
 * description, photos), and labels it "LedgerIQ-imported" in Gmail. Nothing is deleted.
 */
import { prisma } from "../db";
import { encrypt } from "../crypto";
import { audit } from "./audit";
import { parseWebsiteRequest } from "../engine/intake";
import { mentionsBuilding, sameBuilding } from "../engine/organize";

export const IMPORTED_LABEL = "LedgerIQ-imported";
export const intakeConfigured = () => !!((process.env.WEBSITE_INTAKE_IMAP_PASSWORD && process.env.WEBSITE_INTAKE_IMAP_USER) || process.env.WEBSITE_INTAKE_FAKE);
export const intakeInbox = () => process.env.WEBSITE_INTAKE_IMAP_USER || "the website's inbox";

export interface Pulled { id: string; date: string; subject: string; text: string; photos: { filename: string; contentType: string; content: Buffer }[] }

/** The maintenance emails in the inbox since a date, and a way to label the ones brought in. */
async function readInbox(since: Date): Promise<{ requests: Pulled[]; label: (ids: string[]) => Promise<void> }> {
  // Tests only: a JSON file standing in for the inbox.
  if (process.env.WEBSITE_INTAKE_FAKE) {
    const { readFileSync } = await import("node:fs");
    const list = JSON.parse(readFileSync(process.env.WEBSITE_INTAKE_FAKE, "utf8")) as (Omit<Pulled, "photos"> & { photos?: { filename: string; contentType: string; base64: string }[] })[];
    return { requests: list.filter((m) => new Date(m.date) >= since).map((m) => ({ ...m, photos: (m.photos ?? []).map((p) => ({ ...p, content: Buffer.from(p.base64, "base64") })) })), label: async () => undefined };
  }
  const { ImapFlow } = await import("imapflow");
  const { simpleParser } = await import("mailparser");
  const client = new ImapFlow({
    host: process.env.WEBSITE_INTAKE_IMAP_HOST || "imap.gmail.com", port: Number(process.env.WEBSITE_INTAKE_IMAP_PORT || 993), secure: true,
    auth: { user: intakeInbox(), pass: (process.env.WEBSITE_INTAKE_IMAP_PASSWORD || "").replace(/\s+/g, "") }, logger: false,
  });
  await client.connect();
  const requests: Pulled[] = [];
  const lock = await client.getMailboxLock("INBOX");
  try {
    const uids = (await client.search({ since, subject: "[Maintenance" }, { uid: true })) || [];
    for (const uid of uids) {
      const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
      if (!msg || !msg.source) continue;
      const mail = await simpleParser(msg.source);
      if (!(mail.subject ?? "").startsWith("[Maintenance")) continue; // replies ("Re: …")
      requests.push({
        id: String(uid), date: (mail.date ?? new Date()).toISOString(), subject: mail.subject ?? "", text: mail.text ?? "",
        photos: mail.attachments.map((a) => ({ filename: a.filename ?? "photo", contentType: a.contentType, content: a.content })),
      });
    }
  } finally { lock.release(); }
  const label = async (ids: string[]) => {
    if (!ids.length) return;
    const l = await client.getMailboxLock("INBOX");
    try { await client.messageFlagsAdd(ids.join(","), [IMPORTED_LABEL], { uid: true, useLabels: true }); } catch { /* labels are a convenience */ } finally { l.release(); }
  };
  return { requests, label: async (ids) => { try { await label(ids); } finally { await client.logout().catch(() => undefined); } } };
}

const unitKey = (u: string | null | undefined) => {
  const s = (u ?? "").toLowerCase().replace(/^(unit|apt|app\.?|appartement|logement|#|no\.?)\s*/i, "").replace(/[^a-z0-9]/g, "");
  return /^\d+$/.test(s) ? String(Number(s)) : s;
};
const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "").slice(-10);

export async function pullWebsiteRequests(): Promise<{ created: number; already: number; ignored: number }> {
  const out = { created: 0, already: 0, ignored: 0 };
  if (!intakeConfigured()) return out;
  const enabled = await prisma.portfolioSettings.findMany({ where: { websiteIntake: true }, select: { userId: true, websiteLastPullAt: true, user: { select: { createdAt: true } } } });
  if (!enabled.length) return out;
  const last = enabled.map((e) => e.websiteLastPullAt?.getTime() ?? 0);
  const since = new Date(Math.min(...last) ? Math.min(...last) - 2 * 86400000 : Date.now() - 60 * 86400000);
  const ids = enabled.map((e) => e.userId);
  try {
    const { requests, label } = await readInbox(since);
    const buildings = await prisma.building.findMany({ where: { userId: { in: ids } }, select: { id: true, name: true, address: true, userId: true, user: { select: { createdAt: true } } } });
    const acks: string[] = [];
    for (const m of requests) {
      const r = parseWebsiteRequest(m.subject, m.text);
      if (!r) { out.ignored++; continue; }
      // Whose building is it? (Newest account first when several have it, e.g. a test account.)
      const hits = buildings.filter((b) => sameBuilding(b.name, r.building) || mentionsBuilding(b.name, r.building) || (!!b.address && sameBuilding(b.address, r.building)))
        .sort((a, b) => b.user.createdAt.getTime() - a.user.createdAt.getTime());
      const building = hits[0] ?? null;
      const userId = building?.userId ?? [...enabled].sort((a, b) => a.user.createdAt.getTime() - b.user.createdAt.getTime())[0].userId;
      if (await prisma.workOrder.findUnique({ where: { userId_externalRef: { userId, externalRef: r.ref } }, select: { id: true } })) { out.already++; acks.push(m.id); continue; }
      // The tenant: same unit in that building, else by email, phone or name.
      const tenants = await prisma.tenant.findMany({ where: { userId, status: "ACTIVE", ...(building ? { buildingId: building.id } : {}) } });
      const tenant = tenants.find((t) => building && unitKey(t.unit) === unitKey(r.unit))
        ?? tenants.find((t) => (t.email && t.email.toLowerCase() === r.email.toLowerCase()) || (digits(t.phone) && digits(t.phone) === digits(r.phone)))
        ?? tenants.find((t) => t.name.toLowerCase() === r.name.toLowerCase()) ?? null;
      const lastNo = await prisma.workOrder.findFirst({ where: { userId }, orderBy: { number: "desc" }, select: { number: true } });
      const wo = await prisma.workOrder.create({
        data: {
          userId, number: (lastNo?.number ?? 0) + 1, title: r.title.slice(0, 160), description: r.description, category: r.woCategory, priority: r.priority, status: "NEW",
          reportedAt: new Date(`${m.date.slice(0, 10)}T00:00:00Z`), buildingId: building?.id ?? tenant?.buildingId ?? null, unit: tenant?.unit || r.unit || null, tenantId: tenant?.id ?? null,
          source: "WEBSITE", externalRef: r.ref, reporterName: r.name || null, reporterEmail: r.email || null, reporterPhone: r.phone || null,
          accessTimes: r.accessTimes || null, permissionToEnter: r.permissionToEnter,
          notes: !building ? `Building as typed on the website: ${r.building}` : null,
          files: { create: m.photos.filter((p) => p.content.length <= 15 * 1024 * 1024).map((p) => ({ fileName: p.filename.slice(0, 200), mimeType: p.contentType || "application/octet-stream", sizeBytes: p.content.length, data: encrypt(p.content) })) },
        },
      });
      // Their phone and email help later (rent notices, Pronotif): filled in only when missing.
      if (tenant && ((!tenant.email && r.email) || (!tenant.phone && r.phone)))
        await prisma.tenant.update({ where: { id: tenant.id }, data: { email: tenant.email || r.email || null, phone: tenant.phone || r.phone || null } });
      await audit(prisma, userId, "WorkOrder", wo.id, "workorder.from_website", undefined, { ref: r.ref, building: r.building, unit: r.unit });
      out.created++;
      acks.push(m.id);
    }
    await label(acks).catch(() => undefined);
    await prisma.portfolioSettings.updateMany({ where: { userId: { in: ids } }, data: { websiteLastPullAt: new Date(), websiteLastError: null } });
    if (out.created) console.log(`  LedgerIQ: ${out.created} maintenance request(s) from the website added to Work orders.`);
  } catch (e) {
    await prisma.portfolioSettings.updateMany({ where: { userId: { in: ids } }, data: { websiteLastError: (e as Error).message.slice(0, 300) } });
    throw e;
  }
  return out;
}
