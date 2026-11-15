import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { encryptionKeyProblem } from "@/lib/crypto";
import { importSupplierFile, type ImportResult } from "@/lib/services/supplierImport";
import { log } from "@/lib/log";

/** Bulk import of supplier / payee statements and invoices (PDF, CSV or Excel), any number at once. */
export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const keyProblem = encryptionKeyProblem();
  if (keyProblem) return NextResponse.json({ error: keyProblem }, { status: 500 });
  const files = (await req.formData()).getAll("file").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return NextResponse.json({ error: "Choose one or more statements or invoices." }, { status: 400 });
  if (files.length > 200) return NextResponse.json({ error: "Import at most 200 files at a time." }, { status: 400 });
  const results: ImportResult[] = [];
  for (const f of files) {
    if (f.size > 15 * 1024 * 1024) { results.push({ fileName: f.name, ok: false, error: "Larger than 15 MB." }); continue; }
    if (!/\.(pdf|csv|xlsx|txt)$/i.test(f.name)) { results.push({ fileName: f.name, ok: false, error: "Only PDF, CSV or Excel files can be read." }); continue; }
    try { results.push(await importSupplierFile(user.id, f.name, Buffer.from(await f.arrayBuffer()))); }
    catch (e) {
      log("warn", "supplier.import.failed", { userId: user.id, error: (e as Error).message.slice(0, 300) });
      results.push({ fileName: f.name, ok: false, error: "We couldn't read this file." });
    }
  }
  revalidatePath("/reports/suppliers");
  return NextResponse.json({ results });
}
