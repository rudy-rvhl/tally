import JSZip from "jszip";
import { currentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { noticeDocuments, loadNotices } from "@/lib/services/noticeAgent";
import { noticePdf } from "@/lib/engine/noticePdf";

const csv = (v: unknown) => { const s = String(v ?? ""); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/**
 * Every approved notice, ready to send: one PDF per tenant (co-tenants each get theirs) and a list of recipients
 * (destinataires.csv: name, email, phone, dwelling, file) to upload them to Pronotif or print for registered mail.
 */
export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) return new Response("Please sign in.", { status: 401 });
  const only = new URL(req.url).searchParams.get("ids")?.split(",").filter(Boolean);
  const { list } = await loadNotices(user);
  const ready = list.filter((r) => (only ? only.includes(r.id) : r.stage === "READY"));
  if (!ready.length) return new Response("No approved notice to send.", { status: 404 });
  const zip = new JSZip();
  const rows = [["Fichier", "Locataire", "Courriel", "Téléphone", "Logement", "Loyer actuel", "Nouveau loyer", "Fin du bail", "À remettre au plus tard le"].join(",")];
  for (const r of ready) {
    for (const d of await noticeDocuments(user.id, r.id)) {
      zip.file(d.fileName, await noticePdf(d.data));
      rows.push([d.fileName, d.data.recipient, d.email ?? "", d.phone ?? "", d.data.dwelling, (r.currentCents / 100).toFixed(2), (r.proposedCents / 100).toFixed(2), r.leaseEnd, r.window?.closes ?? ""].map(csv).join(","));
    }
  }
  zip.file("destinataires.csv", "﻿" + rows.join("\r\n") + "\r\n");
  const body = await zip.generateAsync({ type: "uint8array" });
  await prisma.auditLog.create({ data: { userId: user.id, entityType: "RentIncrease", entityId: "pack", action: "notice.pack.download", after: { notices: ready.length } } });
  const name = `Avis-augmentation_${new Date().toISOString().slice(0, 10)}.zip`;
  return new Response(new Uint8Array(body), { headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "private, no-store" } });
}
