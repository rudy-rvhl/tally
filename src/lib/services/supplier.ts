/**
 * Check a supplier's (or payee's) statement against your bank transactions. Statements you import are
 * kept (see supplierImport.ts) and checked again each time they're shown, so newly imported bank
 * statements are taken into account.
 */
import Papa from "papaparse";
import { prisma } from "../db";
import { buildLines, pdfWords, type Word } from "../engine/parsers/pdf";
import { checkSupplierStatement, mentions, nameWords, readSupplierStatement, type BankTxn, type SourceLine, type SupplierStatement } from "../engine/supplier";

export type DocLine = SourceLine & { cells: { str: string; x?: number }[] };

/** The text lines of a supplier document: PDF (with positions; scans through OCR), CSV or Excel. */
export async function readSupplierLines(fileName: string, buf: Buffer): Promise<{ lines: DocLine[]; tabular: boolean; scanned: boolean }> {
  if (/\.(csv|txt)$/i.test(fileName)) {
    const rows = Papa.parse<string[]>(buf.toString("utf8").replace(/^\uFEFF/, ""), { skipEmptyLines: true }).data;
    return { lines: rows.map((r) => ({ text: r.join(" ").trim(), cells: r.map((str) => ({ str })) })), tabular: true, scanned: false };
  }
  if (/\.xlsx$/i.test(fileName)) {
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const lines: DocLine[] = [];
    wb.worksheets[0]?.eachRow((row) => {
      const cells = (row.values as unknown[]).slice(1).map((v) => {
        if (v instanceof Date) return { str: v.toISOString().slice(0, 10) };
        if (typeof v === "number") return { str: v.toFixed(2) };
        return { str: String((v as { text?: string; result?: unknown })?.text ?? (v as { result?: unknown })?.result ?? v ?? "") };
      });
      lines.push({ text: cells.map((c) => c.str).join(" ").trim(), cells });
    });
    return { lines, tabular: true, scanned: false };
  }
  let words: Word[] | null = null;
  try { words = (await pdfWords(buf))?.words ?? null; }
  catch (e) {
    if ((e as Error).name === "PasswordException" || /password/i.test((e as Error).message)) throw new Error("This PDF is password-protected. Save a copy without a password and upload that.");
    throw new Error("We couldn't open this PDF. It may be damaged.");
  }
  if (words) return { lines: buildLines(words), tabular: false, scanned: false };
  const { ocrAvailable, ocrPdfWords } = await import("../engine/parsers/ocr");
  if (!(await ocrAvailable())) throw new Error("This PDF is a scanned image and the text-recognition component isn't installed.");
  return { lines: buildLines(await ocrPdfWords(buf), 6, 4.5), tabular: false, scanned: true };
}

export async function readSupplierFile(fileName: string, buf: Buffer): Promise<SupplierStatement> {
  const { lines, scanned } = await readSupplierLines(fileName, buf);
  const st = readSupplierStatement(lines);
  if (scanned) st.notes.unshift("This is a scanned statement, read with text recognition. Please check the amounts.");
  return st;
}

const day = (d: Date) => d.toISOString().slice(0, 10);
const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000);

export async function checkSupplierFile(userId: string, fileName: string, buf: Buffer, otherName?: string) {
  const st = await readSupplierFile(fileName, buf);
  if (!st.entries.length) return { fileName, statement: st, check: null, accounts: [] as { id: string; label: string }[] };
  return checkStatement(userId, st, fileName, otherName);
}

export type StatementCheck = Awaited<ReturnType<typeof checkStatement>>;

/** Check a statement (already read) against your bank transactions and the invoices you have on file. */
export async function checkStatement(userId: string, st: SupplierStatement, fileName: string, otherName?: string | null) {
  const dates = st.entries.map((e) => e.date).sort();
  const from = shift(dates[0], -15), to = shift(st.statementDate && st.statementDate > dates[dates.length - 1] ? st.statementDate : dates[dates.length - 1], 40);
  const [txns, accounts] = await Promise.all([
    prisma.transaction.findMany({
      where: { userId, excluded: false, amountCents: { lt: 0 }, date: { gte: from, lte: to } },
      select: { id: true, date: true, amountCents: true, description: true, accountId: true, merchant: { select: { name: true } } }, orderBy: { date: "asc" },
    }),
    prisma.account.findMany({ where: { userId }, select: { id: true, name: true, institution: true, mask: true, imports: { select: { periodStart: true, periodEnd: true } }, statements: { select: { periodStart: true, periodEnd: true } } } }),
  ]);
  const label = new Map(accounts.map((a) => [a.id, `${a.institution} · ${a.name}${a.mask && !a.name.includes(a.mask) ? ` ··${a.mask}` : ""}`]));
  const bank: BankTxn[] = txns.map((t) => ({ id: t.id, date: day(t.date), amountCents: t.amountCents, description: t.description, merchant: t.merchant?.name ?? null, account: label.get(t.accountId) ?? "", accountId: t.accountId }));

  // Which accounts you pay this supplier from (any payment naming them, ever); otherwise all of them.
  const words = nameWords(st.supplier, otherName ?? undefined);
  const named = words.length ? await prisma.transaction.findMany({
    where: { userId, amountCents: { lt: 0 }, OR: words.flatMap((w) => [{ description: { contains: w, mode: "insensitive" as const } }, { merchant: { name: { contains: w, mode: "insensitive" as const } } }]) },
    select: { accountId: true, description: true, merchant: { select: { name: true } } },
  }) : [];
  const payers = new Set(named.filter((t) => mentions(words, t.description) || (t.merchant && mentions(words, t.merchant.name))).map((t) => t.accountId));
  const relevant = accounts.filter((a) => !payers.size || payers.has(a.id));
  const periods = relevant.map((a) => [...a.imports, ...a.statements].filter((p) => p.periodStart && p.periodEnd).map((p) => [day(p.periodStart!), day(p.periodEnd!)] as const));
  const uncovered = (date: string) => !periods.some((ps) => ps.some(([s, e]) => date >= s && date <= e));

  const check = checkSupplierStatement(st, bank, uncovered, otherName ? [otherName] : []);
  // Their invoice lines against the invoices you have on file (by number).
  const { invoicesOnFile } = await import("./invoices");
  const files = await invoicesOnFile(userId, st.supplier);
  const numberIn = (desc: string): string[] => [...(desc.match(/\d{3,}/g) ?? [])];
  const invoiceFiles: Record<number, { id: string; invoiceNo: string | null; totalCents: number }> = {};
  for (const e of st.entries.filter((x) => x.kind === "INVOICE")) {
    const f = files.find((i) => i.invoiceNo && numberIn(e.description).includes(i.invoiceNo.replace(/\D/g, "")));
    if (f) invoiceFiles[e.line] = { id: f.id, invoiceNo: f.invoiceNo, totalCents: f.totalCents };
  }
  const firstDate = st.entries.find((e) => e.kind !== "OPENING")?.date ?? dates[0];
  const lastDate = st.statementDate ?? dates[dates.length - 1];
  const onTheirs = new Set(Object.values(invoiceFiles).map((f) => f.id));
  const notOnTheirStatement = files.filter((i) => !onTheirs.has(i.id) && i.invoiceDate >= firstDate && i.invoiceDate <= lastDate);
  return { fileName, statement: st, check, invoiceFiles, invoicesNotOnStatement: notOnTheirStatement, invoicesOnFileCount: files.length, accounts: relevant.map((a) => ({ id: a.id, label: label.get(a.id)! })), payerAccounts: [...payers].map((id) => label.get(id) ?? "") };
}
