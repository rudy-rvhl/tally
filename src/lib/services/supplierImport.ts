/**
 * Bulk import for suppliers and payees: drop any number of their statements and invoices at once.
 * Each file is recognised as a statement ("État de compte / Statement": dated lines with a running
 * balance) or an invoice ("Facture / Invoice": one bill with a total), read, and kept encrypted on
 * this computer. Statements are checked against your bank transactions each time they're shown.
 */
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { encrypt } from "../crypto";
import { audit } from "./audit";
import { readInvoice, type InvoiceLine } from "../engine/invoice";
import type { SupplierStatement } from "../engine/supplier";
import { classifyDoc } from "../engine/supplierDoc";
import { checkStatement, readSupplierLines } from "./supplier";
import { supplierKey, uploadInvoice } from "./invoices";

import type { DocKind } from "../engine/supplierDoc";
export type { DocKind };
export interface ImportResult {
  fileName: string; ok: boolean; kind?: DocKind; duplicate?: boolean; error?: string; id?: string;
  supplier?: string | null; date?: string | null; totalCents?: number | null; invoiceNo?: string | null;
  /** Statements: how many of their payments are in your bank. */
  payments?: { found: number; total: number; notFound: number }; notes?: string[];
}

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const summary = (c: Awaited<ReturnType<typeof checkStatement>>) => ({
  found: c.check.payments.filter((p) => p.status === "FOUND" || p.status === "FOUND_COMBINED").length,
  total: c.check.payments.length,
  notFound: c.check.payments.filter((p) => p.status === "NOT_FOUND").length,
});

export async function importSupplierFile(userId: string, fileName: string, buf: Buffer): Promise<ImportResult> {
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const [st, inv] = await Promise.all([
    prisma.supplierStatementFile.findUnique({ where: { userId_sha256: { userId, sha256 } }, select: { id: true, supplier: true, statementDate: true } }),
    prisma.supplierInvoice.findUnique({ where: { userId_sha256: { userId, sha256 } }, select: { id: true, supplier: true, invoiceNo: true } }),
  ]);
  if (st) return { fileName, ok: true, duplicate: true, kind: "STATEMENT", id: st.id, supplier: st.supplier, date: day(st.statementDate) };
  if (inv) return { fileName, ok: true, duplicate: true, kind: "INVOICE", id: inv.id, supplier: inv.supplier, invoiceNo: inv.invoiceNo };

  let read: Awaited<ReturnType<typeof readSupplierLines>>;
  try { read = await readSupplierLines(fileName, buf); } catch (e) { return { fileName, ok: false, error: (e as Error).message }; }
  const { kind, statement } = classifyDoc(read.lines, read.tabular);
  if (kind === "RENT_ROLL") return { fileName, ok: false, error: "This is a rent roll. Import it under Reports → Rent roll → Import a rent roll." };
  if (kind === "BANK") return { fileName, ok: false, error: "This is a bank statement, not one from a supplier. Import it with “Import a statement” (or Bulk import) instead." };

  if (kind === "INVOICE") {
    const r = readInvoice(read.lines as InvoiceLine[], fileName);
    if (read.scanned) r.notes.unshift("Scanned invoice, read with text recognition: please check the amounts.");
    const u = await uploadInvoice(userId, fileName, buf, r);
    return { fileName, ok: u.ok, kind: "INVOICE", duplicate: u.duplicate, error: u.error, id: u.id, supplier: u.supplier, date: u.invoiceDate, invoiceNo: u.invoiceNo, totalCents: u.totalCents, notes: u.notes };
  }

  if (read.scanned) statement.notes.unshift("This is a scanned statement, read with text recognition. Please check the amounts.");
  if (!statement.entries.length) return { fileName, ok: false, kind, error: statement.notes[0] ?? "We couldn't find dated lines with amounts on this statement." };
  if (!statement.supplier) return { fileName, ok: false, kind, error: "We couldn't find who this statement is from." };
  // The same statement under another file name: same supplier, date and amount due.
  const statementDate = statement.statementDate ? new Date(`${statement.statementDate}T00:00:00Z`) : null;
  const same = await prisma.supplierStatementFile.findFirst({ where: { userId, supplier: statement.supplier, statementDate, amountDueCents: statement.amountDueCents }, select: { id: true } });
  if (same) return { fileName, ok: true, duplicate: true, kind, id: same.id, supplier: statement.supplier, date: statement.statementDate };
  const saved = await prisma.supplierStatementFile.create({
    data: {
      userId, supplier: statement.supplier, customer: statement.customer, statementDate, amountDueCents: statement.amountDueCents,
      data: statement as unknown as Prisma.InputJsonValue, fileName: fileName.slice(0, 200), sha256, file: encrypt(buf),
    },
    select: { id: true },
  });
  await audit(prisma, userId, "SupplierStatementFile", saved.id, "supplier.statement.import", undefined, { supplier: statement.supplier, lines: statement.entries.length });
  const c = await checkStatement(userId, statement, fileName);
  return { fileName, ok: true, kind, id: saved.id, supplier: statement.supplier, date: statement.statementDate, totalCents: statement.amountDueCents ?? c.check.closingCents, payments: summary(c), notes: statement.notes };
}

/** Every statement you imported, newest first, each checked against your bank as it is now. */
export async function listSupplierStatements(userId: string) {
  const rows = await prisma.supplierStatementFile.findMany({ where: { userId }, orderBy: [{ statementDate: "desc" }, { createdAt: "desc" }] });
  const out = [];
  for (const r of rows) {
    const st = r.data as unknown as SupplierStatement;
    const c = await checkStatement(userId, st, r.fileName, r.otherName);
    out.push({
      id: r.id, key: supplierKey(r.supplier), supplier: r.supplier, customer: r.customer, fileName: r.fileName, statementDate: day(r.statementDate),
      amountDueCents: r.amountDueCents ?? c.check.closingCents, payments: summary(c), unknown: c.check.payments.filter((p) => p.status === "NO_STATEMENT").length,
      differs: c.check.payments.filter((p) => p.status === "AMOUNT_DIFFERS").length, missedByThem: c.check.notOnTheirStatement.length,
      mathOk: c.check.arithmetic.ok && c.check.dueMatchesBalance !== false,
    });
  }
  return out;
}

export async function getSupplierStatement(userId: string, id: string) {
  const r = await prisma.supplierStatementFile.findFirst({ where: { id, userId } });
  if (!r) return null;
  const c = await checkStatement(userId, r.data as unknown as SupplierStatement, r.fileName, r.otherName);
  return { id: r.id, otherName: r.otherName, ...c };
}

export async function deleteSupplierStatement(userId: string, id: string) {
  const r = await prisma.supplierStatementFile.deleteMany({ where: { id, userId } });
  if (r.count) await audit(prisma, userId, "SupplierStatementFile", id, "supplier.statement.delete", undefined, undefined);
  return r.count > 0;
}

export async function setStatementOtherName(userId: string, id: string, name: string | null) {
  await prisma.supplierStatementFile.updateMany({ where: { id, userId }, data: { otherName: name?.trim().slice(0, 80) || null } });
}

/** Statements and invoices on file for a payee (by the distinctive words of the name), for the Payee tracker. */
export async function docsForName(userId: string, name: string) {
  const key = supplierKey(name);
  const words = key.split(" ").filter(Boolean);
  if (!words.length) return { statements: 0, invoices: 0 };
  const hit = (s: string) => { const k = supplierKey(s).split(" "); return words.some((w) => k.includes(w)); };
  const [st, inv] = await Promise.all([
    prisma.supplierStatementFile.findMany({ where: { userId }, select: { supplier: true } }),
    prisma.supplierInvoice.findMany({ where: { userId }, select: { supplier: true, tradeName: true } }),
  ]);
  return { statements: st.filter((s) => hit(s.supplier)).length, invoices: inv.filter((i) => hit(i.supplier) || (!!i.tradeName && hit(i.tradeName))).length };
}
