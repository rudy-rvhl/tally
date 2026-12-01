import { currentUser } from "@/lib/auth";
import { noticeDocuments } from "@/lib/services/noticeAgent";
import { noticePdf } from "@/lib/engine/noticePdf";

/** One tenant's notice (TAL-806 model, filled in, with the TAL-810 reply). ?n= picks the co-tenant. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("Please sign in.", { status: 401 });
  const docs = await noticeDocuments(user.id, (await params).id);
  const n = Math.min(Math.max(Number(new URL(req.url).searchParams.get("n")) || 0, 0), Math.max(docs.length - 1, 0));
  if (!docs[n]) return new Response("Not found", { status: 404 });
  const bytes = await noticePdf(docs[n].data);
  return new Response(new Uint8Array(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${docs[n].fileName}"`, "Cache-Control": "private, no-store" } });
}
