import Link from "next/link";
import clsx from "clsx";
import { requireUser } from "@/lib/auth";
import { Card, PageHeader, Stat } from "@/components/ui";
import { PortfolioTabs } from "@/components/Nav";
import { ActionForm } from "@/components/ActionForm";
import { loadCapex } from "@/lib/services/portfolio";
import { formatMoney } from "@/lib/engine/money";
import { addReserveAction, deleteCapexAction, deleteRebateAction, deleteReserveAction, saveCapexAction, saveRebateAction } from "@/app/portfolio-actions";

export const metadata = { title: "Capex & rebates" };

const fmt = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");
const cents = (v: number | null | undefined) => (v !== null && v !== undefined ? (v / 100).toFixed(2) : "");
const CAPEX_STATUS: Record<string, string> = { PLANNED: "Planned", IN_PROGRESS: "In progress", DONE: "Done", CANCELLED: "Cancelled" };
const REBATE_STATUS: Record<string, { label: string; cls: string }> = {
  TO_SUBMIT: { label: "To submit", cls: "bg-amber-100 text-amber-900" }, SUBMITTED: { label: "Submitted", cls: "bg-sky-100 text-sky-800" },
  APPROVED: { label: "Approved", cls: "bg-violet-100 text-violet-800" }, RECEIVED: { label: "Received", cls: "bg-emerald-100 text-emerald-800" }, REFUSED: { label: "Refused", cls: "bg-red-100 text-red-800" },
};

type Data = Awaited<ReturnType<typeof loadCapex>>;
type B = Data["buildings"][number];

function CapexForm({ b, x }: { b: B; x?: B["items"][number] }) {
  const k = x?.id ?? `new-${b.id}`;
  return (
    <ActionForm action={saveCapexAction} className="mt-2 grid gap-2 sm:grid-cols-3 lg:grid-cols-6 lg:items-end" resetOnSuccess={!x}>
      {x && <input type="hidden" name="id" value={x.id} />}<input type="hidden" name="buildingId" value={b.id} />
      <div className="lg:col-span-2"><label className="label" htmlFor={`t-${k}`}>Work</label><input id={`t-${k}`} name="title" className="input" defaultValue={x?.title ?? ""} placeholder="e.g. Roof, windows, heat pumps" /></div>
      <div><label className="label" htmlFor={`p-${k}`}>Planned for</label><input id={`p-${k}`} name="plannedFor" type="date" className="input" defaultValue={x?.plannedFor ?? ""} /></div>
      <div><label className="label" htmlFor={`e-${k}`}>Estimate</label><input id={`e-${k}`} name="estimate" className="input" defaultValue={cents(x?.estimateCents)} /></div>
      <div><label className="label" htmlFor={`a-${k}`}>Actual cost</label><input id={`a-${k}`} name="actual" className="input" defaultValue={cents(x?.actualCents)} /></div>
      <div><label className="label" htmlFor={`s-${k}`}>Status</label><select id={`s-${k}`} name="status" className="input" defaultValue={x?.status ?? "PLANNED"}>{Object.entries(CAPEX_STATUS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
      <button className="btn-primary btn-sm">{x ? "Save" : "Add"}</button>
    </ActionForm>
  );
}

function RebateForm({ b, x }: { b: B; x?: B["rebates"][number] }) {
  const k = x?.id ?? `newr-${b.id}`;
  return (
    <ActionForm action={saveRebateAction} className="mt-2 grid gap-2 sm:grid-cols-3 lg:grid-cols-6 lg:items-end" resetOnSuccess={!x}>
      {x && <input type="hidden" name="id" value={x.id} />}<input type="hidden" name="buildingId" value={b.id} />
      <div><label className="label" htmlFor={`pr-${k}`}>Program</label><input id={`pr-${k}`} name="program" className="input" defaultValue={x?.program ?? "LogisVert"} /></div>
      <div className="lg:col-span-2"><label className="label" htmlFor={`eq-${k}`}>Equipment</label><input id={`eq-${k}`} name="equipment" className="input" defaultValue={x?.equipment ?? ""} placeholder="e.g. Heat pump (model)" /></div>
      <div><label className="label" htmlFor={`u-${k}`}>Unit</label><input id={`u-${k}`} name="unit" className="input" defaultValue={x?.unit ?? ""} /></div>
      <div><label className="label" htmlFor={`i-${k}`}>Installed</label><input id={`i-${k}`} name="installedAt" type="date" className="input" defaultValue={x?.installedAt ?? ""} /></div>
      <div><label className="label" htmlFor={`co-${k}`}>Cost</label><input id={`co-${k}`} name="cost" className="input" defaultValue={cents(x?.costCents)} /></div>
      <div><label className="label" htmlFor={`cl-${k}`}>Rebate claimed</label><input id={`cl-${k}`} name="claim" className="input" defaultValue={cents(x?.claimCents)} /></div>
      <div><label className="label" htmlFor={`st-${k}`}>Status</label><select id={`st-${k}`} name="status" className="input" defaultValue={x?.status ?? "TO_SUBMIT"}>{Object.entries(REBATE_STATUS).map(([v, l]) => <option key={v} value={v}>{l.label}</option>)}</select></div>
      <div><label className="label" htmlFor={`sb-${k}`}>Submitted</label><input id={`sb-${k}`} name="submittedAt" type="date" className="input" defaultValue={x?.submittedAt ?? ""} /></div>
      <div><label className="label" htmlFor={`rc-${k}`}>Received on</label><input id={`rc-${k}`} name="receivedAt" type="date" className="input" defaultValue={x?.receivedAt ?? ""} /></div>
      <div><label className="label" htmlFor={`ref-${k}`}>File / reference</label><input id={`ref-${k}`} name="reference" className="input" defaultValue={x?.reference ?? ""} /></div>
      <button className="btn-primary btn-sm">{x ? "Save" : "Add"}</button>
    </ActionForm>
  );
}

export default async function CapexPage() {
  const user = await requireUser();
  const c = user.baseCurrency;
  const m = (v: number | null | undefined) => (v === null || v === undefined ? "—" : formatMoney(v, c));
  const d = await loadCapex(user);
  return (
    <>
      <PortfolioTabs />
      <PageHeader title="Capex & rebates" subtitle="Planned work by building against its reserve, and every rebate claim until the money is in." />
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Reserves" value={m(d.totals.reserveCents)} />
        <Stat label="Planned work" value={m(d.totals.plannedCents)} tone={d.totals.plannedCents > d.totals.reserveCents ? "warn" : "neutral"} />
        <Stat label="Rebates pending" value={m(d.totals.rebatesPendingCents)} tone={d.totals.rebatesPendingCents ? "warn" : "neutral"} />
        <Stat label="Rebates received" value={m(d.totals.rebatesReceivedCents)} tone="good" />
      </div>
      {d.buildings.map((b) => (
        <Card key={b.id} className="mb-6" padded={false} data-testid="capex-building" title={b.name}
          subtitle={<span>Reserve <strong>{m(b.reserveCents)}</strong> · planned work <strong>{m(b.plannedCents)}</strong>{b.plannedCents ? <> · <span className={clsx("font-semibold", b.gapCents > 0 ? "text-red-700" : "text-emerald-700")} data-gap={b.gapCents}>{b.gapCents > 0 ? `${m(b.gapCents)} short` : `${m(-b.gapCents)} to spare`}</span></> : null}</span>}>
          <div className="grid gap-0 lg:grid-cols-[3fr_2fr]">
            <div className="border-b border-slate-100 p-5 lg:border-b-0 lg:border-r">
              <h3 className="mb-2 font-semibold">Capex</h3>
              {b.items.length ? (
                <ul className="divide-y divide-slate-100 text-sm">
                  {b.items.map((x) => (
                    <li key={x.id} className="py-2" data-status={x.status}>
                      <details><summary className="flex cursor-pointer flex-wrap justify-between gap-2">
                        <span><strong>{x.title}</strong> <span className="text-slate-500">· {CAPEX_STATUS[x.status]}{x.plannedFor ? ` · ${fmt(x.plannedFor)}` : ""}</span></span>
                        <span className="num">{m(x.estimateCents)}{x.actualCents !== null ? <span className={clsx("ml-1 text-xs", x.actualCents > x.estimateCents ? "text-red-700" : "text-emerald-700")}>actual {m(x.actualCents)}</span> : null}</span>
                      </summary><CapexForm b={b} x={x} />
                        <ActionForm action={deleteCapexAction}><input type="hidden" name="id" value={x.id} /><button className="btn-ghost btn-sm text-red-700">Remove</button></ActionForm></details>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-slate-500">No work planned.</p>}
              <details className="mt-2"><summary className="cursor-pointer text-sm font-semibold text-brand-700">Plan work</summary><CapexForm b={b} /></details>
            </div>
            <div className="p-5">
              <h3 className="mb-2 font-semibold">Reserve</h3>
              <ul className="divide-y divide-slate-100 text-sm">
                {b.reserve.slice(0, 8).map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2 py-1.5">
                    <span>{fmt(r.date)} <span className="text-slate-500">{r.note ?? ""}</span></span>
                    <span className="flex items-center gap-1"><span className={clsx("num font-semibold", r.amountCents < 0 ? "text-red-700" : "text-emerald-700")}>{r.amountCents > 0 ? "+" : ""}{m(r.amountCents)}</span>
                      <ActionForm action={deleteReserveAction}><input type="hidden" name="id" value={r.id} /><button className="text-xs text-slate-400 hover:text-red-600" aria-label="Remove">×</button></ActionForm></span>
                  </li>
                ))}
              </ul>
              <ActionForm action={addReserveAction} className="mt-2 grid grid-cols-2 gap-2" resetOnSuccess>
                <input type="hidden" name="buildingId" value={b.id} />
                <select name="direction" className="input" aria-label="In or out"><option value="in">Put in</option><option value="out">Take out</option></select>
                <input name="amount" className="input" placeholder="Amount" aria-label="Amount" />
                <input name="date" type="date" className="input" aria-label="Date" />
                <input name="note" className="input" placeholder="Note" aria-label="Note" />
                <button className="btn-secondary btn-sm col-span-2">Add to reserve ledger</button>
              </ActionForm>
            </div>
          </div>
          <div className="border-t border-slate-100 p-5" data-testid="rebates">
            <h3 className="mb-2 font-semibold">Rebates</h3>
            {b.rebates.length ? (
              <ul className="divide-y divide-slate-100 text-sm">
                {b.rebates.map((r) => (
                  <li key={r.id} className="py-2" data-status={r.status}>
                    <details><summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2">
                      <span><strong>{r.program}</strong> · {r.equipment}{r.unit ? ` · unit ${r.unit}` : ""}{r.installedAt ? <span className="text-slate-500"> · installed {fmt(r.installedAt)}</span> : null}</span>
                      <span className="flex items-center gap-2"><span className="num">{m(r.claimCents)}</span><span className={clsx("rounded-full px-2 py-0.5 text-xs font-semibold", REBATE_STATUS[r.status]?.cls)}>{REBATE_STATUS[r.status]?.label ?? r.status}</span></span>
                    </summary>
                      {r.inBank && <p className="mt-1 text-xs font-semibold text-emerald-700">A deposit of {m(r.claimCents)} on {fmt(r.inBank.date)} looks like this rebate ({r.inBank.description}). <Link className="underline" href={`/transactions/${r.inBank.id}`}>See it</Link>, then mark it received.</p>}
                      <RebateForm b={b} x={r} />
                      <ActionForm action={deleteRebateAction}><input type="hidden" name="id" value={r.id} /><button className="btn-ghost btn-sm text-red-700">Remove</button></ActionForm></details>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-slate-500">No rebate claim.</p>}
            <details className="mt-2"><summary className="cursor-pointer text-sm font-semibold text-brand-700">Add a rebate claim</summary><RebateForm b={b} /></details>
          </div>
        </Card>
      ))}
      {!d.buildings.length && <p className="text-sm text-slate-500">No building yet. Add your buildings under Settings → Organize.</p>}
    </>
  );
}
