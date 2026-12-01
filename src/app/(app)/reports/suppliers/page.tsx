import Link from "next/link";
import clsx from "clsx";
import { CheckCircle2, FileText, Trash2 } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { Card, PageHeader } from "@/components/ui";
import { ReportsTabs } from "@/components/Nav";
import { SupplierImport } from "@/components/SupplierImport";
import { listInvoices, type InvoiceRow, type SupplierGroup } from "@/lib/services/invoices";
import { listSupplierStatements } from "@/lib/services/supplierImport";
import { deleteInvoiceAction } from "@/app/actions";
import { formatMoney } from "@/lib/engine/money";

export const metadata = { title: "Suppliers" };

const fmt = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");

function Status({ r, c }: { r: InvoiceRow; c: string }) {
  const s = r.state;
  const pill = (cls: string, text: string) => <span className={clsx("inline-flex rounded-full px-2 py-0.5 text-xs font-semibold", cls)}>{text}</span>;
  if (s.status === "PAID" || s.status === "PAID_TOGETHER") return (
    <div>
      {pill("bg-emerald-100 text-emerald-800", s.status === "PAID_TOGETHER" ? `Paid (with ${s.paidWith - 1} other${s.paidWith > 2 ? "s" : ""})` : "Paid")}
      {!s.payment && r.paidAt && <div className="mt-0.5 text-xs text-slate-600">{fmt(r.paidAt)}{r.paidMethod ? ` · ${r.paidMethod}` : ""}{r.paidRef ? ` ${r.paidRef}` : ""}</div>}
      {s.payment && <Link href={`/transactions/${s.payment.id}`} className="mt-0.5 block text-xs text-slate-600 hover:text-brand-700">{fmt(s.payment.date)} · {formatMoney(-s.payment.amountCents, c)} · {s.payment.account}</Link>}
    </div>
  );
  if (s.status === "OVERDUE") return <div>{pill("bg-red-100 text-red-800", "Overdue")}<div className="mt-0.5 text-xs text-red-700">was due {fmt(r.dueDate)}</div></div>;
  if (s.status === "UNKNOWN") return <div>{pill("bg-slate-100 text-slate-700", "Can't tell yet")}<div className="mt-0.5 text-xs text-slate-500">no bank statement after this date imported</div></div>;
  return <div>{pill("bg-amber-100 text-amber-800", "Unpaid")}<div className="mt-0.5 text-xs text-slate-500">due {fmt(r.dueDate)}</div></div>;
}

type Statement = Awaited<ReturnType<typeof listSupplierStatements>>[number];

export default async function SuppliersPage() {
  const user = await requireUser();
  const c = user.baseCurrency;
  const [groups, statements] = await Promise.all([listInvoices(user.id), listSupplierStatements(user.id)]);
  // One card per supplier: their statements, then their invoices.
  const keys: { key: string; name: string; group?: SupplierGroup; statements: Statement[] }[] = [];
  for (const g of groups) keys.push({ key: g.key, name: g.supplier, group: g, statements: [] });
  for (const st of statements) {
    const k = keys.find((x) => x.key === st.key) ?? (keys[keys.push({ key: st.key, name: st.supplier, statements: [] }) - 1]);
    k.statements.push(st);
  }
  return (
    <>
      <ReportsTabs />
      <PageHeader title="Suppliers" subtitle="Your suppliers' and payees' statements and invoices: see which payments are in your bank, what's paid and what's still owed." />

      <Card className="mb-6" title="Import statements and invoices">
        <SupplierImport currency={c} />
      </Card>

      {!keys.length && <p className="text-sm text-slate-500">Nothing imported yet. Drop a supplier&apos;s statement or invoices above.</p>}

      {keys.map(({ key, name, group: g, statements: sts }) => (
        <Card key={key} id={`supplier-${key.replace(/\s+/g, "-")}`} className="mb-6" padded={false} data-testid="supplier-card"
          title={<span>{name}{g?.tradeName ? <span className="font-normal text-slate-500"> · {g.tradeName}</span> : null}</span>}
          subtitle={[sts.length ? `${sts.length} statement${sts.length === 1 ? "" : "s"}` : "", g ? `${g.invoices.length} invoice${g.invoices.length === 1 ? "" : "s"}` : "", g?.billedTo ? `billed to ${g.billedTo}` : ""].filter(Boolean).join(" · ")}>
          {sts.length > 0 && (
            <div className="overflow-x-auto border-b border-slate-100">
              <table className="w-full text-sm" data-testid="statement-table">
                <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                  <tr><th className="px-4 py-2">Statement</th><th className="px-4 py-2">Their payments in your bank</th><th className="px-4 py-2">Paid but not on it</th><th className="px-4 py-2">Their math</th><th className="px-4 py-2 text-right">They say you owe</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sts.map((st) => (
                    <tr key={st.id} data-found={st.payments.found} data-total={st.payments.total} data-not-found={st.payments.notFound}>
                      <td className="whitespace-nowrap px-4 py-2"><Link href={`/reports/suppliers/statements/${st.id}`} className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline"><FileText className="h-3.5 w-3.5" />{fmt(st.statementDate)}</Link><div className="text-xs text-slate-400">{st.fileName}</div></td>
                      <td className="px-4 py-2">
                        {st.payments.total === 0 ? <span className="text-slate-500">No payments on it</span>
                          : st.payments.found === st.payments.total ? <span className="inline-flex items-center gap-1 font-semibold text-emerald-700"><CheckCircle2 className="h-4 w-4" /> All {st.payments.total} found</span>
                          : <span><strong>{st.payments.found} of {st.payments.total}</strong>{st.payments.notFound ? <span className="font-semibold text-red-700"> · {st.payments.notFound} not found</span> : null}{st.differs ? <span className="font-semibold text-amber-700"> · {st.differs} different amount</span> : null}{st.unknown ? <span className="text-slate-500"> · {st.unknown} no bank statement yet</span> : null}</span>}
                      </td>
                      <td className={clsx("px-4 py-2", st.missedByThem ? "font-semibold text-red-700" : "text-slate-500")}>{st.missedByThem ? `${st.missedByThem} payment${st.missedByThem === 1 ? "" : "s"}` : "None"}</td>
                      <td className={clsx("px-4 py-2", st.mathOk ? "text-emerald-700" : "font-semibold text-red-700")}>{st.mathOk ? "Adds up" : "Doesn't add up"}</td>
                      <td className="num px-4 py-2 text-right font-semibold">{st.amountDueCents !== null ? formatMoney(st.amountDueCents, c) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {g && <InvoiceSection g={g} c={c} />}
        </Card>
      ))}
    </>
  );
}

function InvoiceSection({ g, c }: { g: SupplierGroup; c: string }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3 border-b border-slate-100 px-5 py-4 text-sm sm:grid-cols-5" data-testid="invoice-group-summary">
        <div><div className="text-slate-500">Invoiced</div><div className="num font-semibold">{formatMoney(g.totalCents, c)}</div></div>
        <div><div className="text-slate-500">Not paid</div><div className={clsx("num font-semibold", g.unpaidCents ? "text-amber-700" : "text-emerald-700")} data-testid="invoice-unpaid">{formatMoney(g.unpaidCents, c)}</div></div>
        <div><div className="text-slate-500">Overdue</div><div className={clsx("num font-semibold", g.overdueCents ? "text-red-700" : "text-slate-900")}>{formatMoney(g.overdueCents, c)}</div></div>
        <div><div className="text-slate-500">GST on invoices</div><div className="num font-semibold">{formatMoney(g.gstCents, c)}</div></div>
        <div><div className="text-slate-500">QST on invoices</div><div className="num font-semibold">{formatMoney(g.qstCents, c)}</div></div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" data-testid="invoice-table">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr><th className="px-4 py-2">Invoice</th><th className="px-4 py-2">Date</th><th className="px-4 py-2">For</th><th className="px-4 py-2 text-right">Before tax</th><th className="px-4 py-2 text-right">GST</th><th className="px-4 py-2 text-right">QST</th><th className="px-4 py-2 text-right">Total</th><th className="px-4 py-2">Paid?</th><th className="px-2 py-2" /></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {g.invoices.map((r) => (
              <tr key={r.id} data-status={r.state.status}>
                <td className="whitespace-nowrap px-4 py-2">{r.hasFile ? <a href={`/api/invoices/${r.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium hover:text-brand-700"><FileText className="h-3.5 w-3.5" />{r.invoiceNo ?? "—"}</a> : <span className="font-medium">{r.invoiceNo ?? "—"}</span>}</td>
                <td className="whitespace-nowrap px-4 py-2 text-slate-600">{fmt(r.invoiceDate)}</td>
                <td className="px-4 py-2">{r.description ?? ""}{r.building ? <div className="text-xs text-slate-500">{r.building}</div> : null}</td>
                <td className="num px-4 py-2 text-right">{r.subtotalCents !== null ? formatMoney(r.subtotalCents, c) : "—"}</td>
                <td className="num px-4 py-2 text-right">{r.gstCents !== null ? formatMoney(r.gstCents, c) : "—"}</td>
                <td className="num px-4 py-2 text-right">{r.qstCents !== null ? formatMoney(r.qstCents, c) : "—"}</td>
                <td className="num px-4 py-2 text-right font-semibold">{formatMoney(r.totalCents, c)}</td>
                <td className="px-4 py-2"><Status r={r} c={c} /></td>
                <td className="px-2 py-2">
                  <form action={deleteInvoiceAction}><input type="hidden" name="id" value={r.id} />
                    <button className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600" title="Remove this invoice" aria-label={`Remove invoice ${r.invoiceNo ?? ""}`}><Trash2 className="h-4 w-4" /></button></form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="px-5 py-3 text-xs text-slate-500">
        {g.payerAccounts.length ? `Invoices matched to your payments naming them, from ${g.payerAccounts.join(", ")}.` : "No payment naming this supplier was found in your bank statements yet."}
        {g.coveredUntil ? ` Your statements go up to ${fmt(g.coveredUntil)}.` : ""}
      </p>
    </>
  );
}
