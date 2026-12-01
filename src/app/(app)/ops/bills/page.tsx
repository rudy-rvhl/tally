import Link from "next/link";
import clsx from "clsx";
import { requireUser } from "@/lib/auth";
import { Card, PageHeader, Stat } from "@/components/ui";
import { OpsTabs } from "@/components/Nav";
import { ActionForm } from "@/components/ActionForm";
import { loadBills } from "@/lib/services/ops";
import { formatMoney } from "@/lib/engine/money";
import { PAY_METHODS, type DueBucket } from "@/lib/engine/ops";
import { enterBillAction, markBillPaidAction } from "@/app/ops-actions";

export const metadata = { title: "Bills to pay" };

const fmt = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");
const GROUPS: { bucket: DueBucket[]; title: string; cls: string }[] = [
  { bucket: ["OVERDUE"], title: "Overdue", cls: "text-red-700" },
  { bucket: ["TODAY", "THIS_WEEK"], title: "Due in the next 7 days", cls: "text-amber-700" },
  { bucket: ["LATER", "NO_DATE"], title: "Later", cls: "text-slate-700" },
];

export default async function BillsPage() {
  const user = await requireUser();
  const c = user.baseCurrency;
  const m = (v: number | null | undefined) => (v === null || v === undefined ? "—" : formatMoney(v, c));
  const d = await loadBills(user);
  const today = new Date().toISOString().slice(0, 10);
  return (
    <>
      <OpsTabs />
      <PageHeader title="Bills to pay" subtitle="Every supplier invoice not paid yet, by due date. Payments found in your bank are matched automatically; record cheques, cash or card payments here." />
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Overdue" value={m(d.totals.overdue)} tone={d.totals.overdue ? "bad" : "good"} />
        <Stat label="Due in 7 days" value={m(d.totals.thisWeek)} tone={d.totals.thisWeek ? "warn" : "neutral"} />
        <Stat label="Due later" value={m(d.totals.later)} />
        <Stat label="Paid in the last 30 days" value={m(d.totals.paid30)} tone="good" />
      </div>

      {GROUPS.map((g) => {
        const list = d.unpaid.filter((b) => g.bucket.includes(b.bucket));
        if (!list.length) return null;
        return (
          <Card key={g.title} className="mb-6" padded={false} data-testid={`bills-${g.bucket[0].toLowerCase()}`}
            title={<span className={g.cls}>{g.title} · {m(list.reduce((a, b) => a + b.totalCents, 0))}</span>}>
            <ul className="divide-y divide-slate-100 text-sm">
              {list.map((b) => (
                <li key={b.id} className="px-5 py-2.5" data-status={b.state.status}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span>
                      <Link className="font-medium hover:text-brand-700" href={`/reports/suppliers#supplier-${b.supplierKey.replace(/\s+/g, "-")}`}>{b.supplier}</Link>
                      <span className="text-slate-500"> · no. {b.invoiceNo ?? "?"} · {fmt(b.invoiceDate)}{b.building ? ` · ${b.building}` : ""}{b.description ? ` · ${b.description}` : ""}</span>
                      {b.hasFile && <a className="ml-2 text-xs text-brand-700 hover:underline" href={`/api/invoices/${b.id}`} target="_blank" rel="noreferrer">PDF</a>}
                    </span>
                    <span><span className={clsx("mr-3 text-xs", b.bucket === "OVERDUE" ? "font-semibold text-red-700" : "text-slate-500")}>{b.bucket === "OVERDUE" ? `was due ${fmt(b.due)}` : `due ${fmt(b.due)}`}{b.state.status === "UNKNOWN" ? " · bank statements not imported that far yet" : ""}</span><strong className="num">{m(b.totalCents)}</strong></span>
                  </div>
                  <details className="mt-1"><summary className="cursor-pointer text-xs text-brand-700">Record a payment</summary>
                    <ActionForm action={markBillPaidAction} className="mt-2 flex flex-wrap items-end gap-2">
                      <input type="hidden" name="id" value={b.id} />
                      <div><label className="label" htmlFor={`pd-${b.id}`}>Paid on</label><input id={`pd-${b.id}`} name="paidAt" type="date" className="input" defaultValue={today} /></div>
                      <div><label className="label" htmlFor={`pm-${b.id}`}>How</label><select id={`pm-${b.id}`} name="method" className="input">{PAY_METHODS.map((p) => <option key={p}>{p}</option>)}</select></div>
                      <div><label className="label" htmlFor={`pr-${b.id}`}>Cheque no. / reference</label><input id={`pr-${b.id}`} name="ref" className="input w-40" /></div>
                      <button className="btn-primary btn-sm">Mark paid</button>
                    </ActionForm>
                  </details>
                </li>
              ))}
            </ul>
          </Card>
        );
      })}
      {!d.unpaid.length && <p className="mb-6 rounded-xl bg-emerald-50 px-4 py-3 text-emerald-800">No unpaid bill.</p>}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Enter a bill" subtitle="For a bill that came by mail or email. PDFs are best dropped on Reports → Suppliers, where they're read for you." data-testid="bill-enter">
          <ActionForm action={enterBillAction} className="grid gap-2 sm:grid-cols-2" resetOnSuccess>
            <div className="sm:col-span-2"><label className="label" htmlFor="supplier">From</label><input id="supplier" name="supplier" className="input" list="supplier-names" placeholder="Supplier" />
              <datalist id="supplier-names">{d.suppliers.map((s) => <option key={s} value={s} />)}</datalist></div>
            <div><label className="label" htmlFor="invoiceNo">Invoice no.</label><input id="invoiceNo" name="invoiceNo" className="input" /></div>
            <div><label className="label" htmlFor="invoiceDate">Date</label><input id="invoiceDate" name="invoiceDate" type="date" className="input" defaultValue={today} /></div>
            <div><label className="label" htmlFor="dueDate">Due (30 days if empty)</label><input id="dueDate" name="dueDate" type="date" className="input" /></div>
            <div><label className="label" htmlFor="buildingId">Building</label><select id="buildingId" name="buildingId" className="input"><option value="">—</option>{d.buildings.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
            <div><label className="label" htmlFor="subtotal">Before tax</label><input id="subtotal" name="subtotal" className="input" /></div>
            <div><label className="label" htmlFor="gst">GST</label><input id="gst" name="gst" className="input" /></div>
            <div><label className="label" htmlFor="qst">QST</label><input id="qst" name="qst" className="input" /></div>
            <div><label className="label" htmlFor="total">Total</label><input id="total" name="total" className="input" /></div>
            <div className="sm:col-span-2"><label className="label" htmlFor="description">For</label><input id="description" name="description" className="input" placeholder="e.g. Snow removal, December" /></div>
            <button className="btn-primary sm:col-span-2">Add bill</button>
          </ActionForm>
        </Card>
        <Card title="Paid in the last 30 days" padded={false} data-testid="bills-paid">
          <ul className="divide-y divide-slate-100 text-sm">
            {d.paidRecently.map((b) => (
              <li key={b.id} className="flex flex-wrap justify-between gap-2 px-5 py-2">
                <span>{b.supplier} · no. {b.invoiceNo ?? "?"}<span className="text-slate-500"> · {b.state.payment ? `${fmt(b.state.payment.date)} · ${b.state.payment.account}` : `${fmt(b.paidAt)} · ${b.paidMethod ?? ""} ${b.paidRef ?? ""}`}</span>
                  {!b.state.payment && b.paidAt && <ActionForm action={markBillPaidAction} className="inline"><input type="hidden" name="id" value={b.id} /><input type="hidden" name="undo" value="1" /><button className="ml-2 text-xs text-slate-400 hover:text-red-600">undo</button></ActionForm>}</span>
                <span className="num font-semibold">{m(b.totalCents)}</span>
              </li>
            ))}
            {!d.paidRecently.length && <li className="px-5 py-3 text-slate-500">Nothing paid in the last 30 days.</li>}
          </ul>
        </Card>
      </div>
    </>
  );
}
