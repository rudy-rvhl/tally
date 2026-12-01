import { currentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { decrypt } from "@/lib/crypto";

/** A photo or file attached to a work order (decrypted on this computer). */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("Please sign in.", { status: 401 });
  const { id } = await params;
  const f = await prisma.workOrderFile.findFirst({ where: { id, workOrder: { userId: user.id } }, omit: { data: false } });
  if (!f) return new Response("Not found", { status: 404 });
  const safe = f.fileName.replace(/[^\w.\- ]/g, "_");
  const type = /^image\/(png|jpe?g|webp|gif|heic)$/i.test(f.mimeType) || f.mimeType === "application/pdf" ? f.mimeType : "application/octet-stream";
  return new Response(new Uint8Array(decrypt(f.data)), { headers: { "Content-Type": type, "Content-Disposition": `inline; filename="${safe}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox" } });
}
