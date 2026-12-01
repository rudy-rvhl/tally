import Link from "next/link";
import clsx from "clsx";
import { requireUser } from "@/lib/auth";
import { Card, PageHeader, Stat } from "@/components/ui";
import { PortfolioTabs } from "@/components/Nav";
import { ActionForm } from "@/components/ActionForm";
import { loadArrears } from "@/lib/services/portfolio";
import { formatMoney } from "@/lib/engine/money";
import { deleteTalFileAction, saveTalFileAction } from "@/app/portfolio-actions";

export const metadata = { title: "Arrears & TAL" };

const fmt = (s: string | null) => (s ? new Date(`${s.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");
const REASONS: Record<string, string> = { NON_PAYMENT: "Non-payment of rent", LATE_PAYMENT: "Frequent late payment", DAMAGE: "Damage / other harm", REPOSSESSION: "Repossession", RENT_FIXING: "Rent fixing", OTHER: "Other" };

type Data = Awaited<ReturnType<typeof loadArrears>>;
type File = Data["files"][number];

function TalForm({ d, f, tenantId }: { d: Data; f?: File; tenantId?: string }) {
  const k = f?.id ?? tenantId ?? "new";
  // The hearing in this computer's time zone, as a datetime-local field expects it.
  const hearing = f?.hearingAt ? (() => { const h = new Date(f.hearingAt); const p = (n: number) => String(n).padStart(2, "0"); return `${h.getFullYear()}-${p(h.getMonth() + 1)}-${p(h.getDate())}T${p(h.getHours())}:${p(h.getMinutes())}`; })() : "";
  const cents = (v: number | null | undefined) => (v !== null && v !== undefined ? (v / 100).toFixed(2) : "");
  return (
    <ActionForm action={saveTalFileAction} className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end" resetOnSuccess={!f}>
      {f && <input type="hidden" name="id" value={f.id} />}
      <div className="lg:col-span-2"><label className="label" htmlFor={`t-${k}`}>Tenant</label>
        <select id={`t-${k}`} name="tenantId" className="input" defaultValue={f?.tenantId ?? tenantId ?? ""}><option value="">Not on the rent roll (type the name)</option>{d.tenants.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></div>
      <div><label className="label" htmlFor={`n-${k}`}>…or name</label><input id={`n-${k}`} name="tenantName" className="input" defaultValue={f && !f.tenantId ? f.tenantName : ""} /></div>
      <div><label className="label" htmlFor={`no-${k}`}>TAL file no.</label><input id={`no-${k}`} name="fileNo" className="input" defaultValue={f?.fileNo ?? ""} /></div>
      <div><label className="label" htmlFor={`r-${k}`}>Reason</label><select id={`r-${k}`} name="reason" className="input" defaultValue={f?.reason ?? "NON_PAYMENT"}>{Object.entries(REASONS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
      <div><label className="label" htmlFor={`c-${k}`}>Amount claimed</label><input id={`c-${k}`} name="claimed" className="input" defaultValue={cents(f?.amountClaimedCents)} /></div>
      <div><label className="label" htmlFor={`fd-${k}`}>Filed on</label><input id={`fd-${k}`} name="filedAt" type="date" className="input" defaultValue={f?.filedAt ?? ""} /></div>
      <div><label className="label" htmlFor={`h-${k}`}>Hearing</label><input id={`h-${k}`} name="hearingAt" type="datetime-local" className="input" defaultValue={hearing} /></div>
      <div className="lg:col-span-2"><label className="label" htmlFor={`dc-${k}`}>Decision / agreement</label><input id={`dc-${k}`} name="decision" className="input" defaultValue={f?.decision ?? ""} placeholder="e.g. pays the arrears by Sept 30, then rent on time" /></div>
      <div><label className="label" htmlFor={`sa-${k}`}>Settlement amount</label><input id={`sa-${k}`} name="settlement" className="input" defaultValue={cents(f?.settlementAmountCents)} /></div>
      <div><label className="label" htmlFor={`sd-${k}`}>Settlement due</label><input id={`sd-${k}`} name="settlementDueAt" type="date" className="input" defaultValue={f?.settlementDueAt ?? ""} /></div>
      <div><label className="label" htmlFor={`sp-${k}`}>Settlement paid on</label><input id={`sp-${k}`} name="settlementPaidAt" type="date" className="input" defaultValue={f?.settlementPaidAt ?? ""} /></div>
      <div><label className="label" htmlFor={`st-${k}`}>Status</label><select id={`st-${k}`} name="status" className="input" defaultValue={f?.status ?? "OPEN"}><option value="OPEN">Open</option><option value="SETTLED">Settled</option><option value="CLOSED">Closed</option></select></div>
      <div className="lg:col-span-3"><label className="label" htmlFor={`no2-${k}`}>Notes</label><input id={`no2-${k}`} name="notes" className="input" defaultValue={f?.notes ?? ""} /></div>
      <button className="btn-primary">{f ? "Save" : "Open the file"}</button>
    </ActionForm>
  );
}

export default async function TalPage() {
  const user = await requireUser();
  const c = user.baseCurrency;
  const m = (v: number | null | undefined) => (v === null || v === undefined ? "—" : formatMoney(v, c));
  const d = await loadArrears(user);
  const open = d.files.filter((f) => f.status === "OPEN");
  // Your bank statements decide; the rent roll report's figure is shown apart (it only knows payments recorded in your rent software).
  const owed = d.arrears.reduce((a, r) => a + r.owedCents, 0);
  const reported = d.arrears.reduce((a, r) => a + (r.reportedCents ?? 0), 0);
  return (
    <>
      <PortfolioTabs />
      <PageHeader title="Arrears & TAL" subtitle="Who owes what, and every Tribunal administratif du logement file with its hearing and settlement deadlines." />
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Owed by tenants (your bank)" value={m(owed)} tone={owed ? "bad" : "good"} hint="rent due in months your statements cover, minus rent found" />
        <Stat label="Your rent roll report says" value={m(reported)} hint="only knows payments recorded in your rent software" />
        <Stat label="Open TAL files" value={open.length} />
        <Stat label="Settlement payments late" value={d.files.filter((f) => f.overdue).length} tone={d.files.some((f) => f.overdue) ? "bad" : "neutral"} />
      </div>

      <Card className="mb-6" padded={false} title="TAL files" data-testid="tal-files">
        {d.files.length ? (
          <ul className="divide-y divide-slate-100 text-sm">
            {d.files.map((f) => (
              <li key={f.id} className={clsx("px-5 py-3", f.overdue && "bg-red-50")} data-status={f.status} data-overdue={f.overdue ? "1" : "0"}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>{f.tenantId ? <Link className="font-semibold hover:text-brand-700 hover:underline" href={`/reports/rent-roll/tenants/${f.tenantId}`}>{f.tenantName}</Link> : <strong>{f.tenantName}</strong>} <span className="text-slate-500">{f.building} {f.unit ?? ""}{f.fileNo ? ` · file ${f.fileNo}` : ""} · {REASONS[f.reason] ?? f.reason}</span></div>
                  <span className={clsx("rounded-full px-2 py-0.5 text-xs font-semibold", f.status === "OPEN" ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-600")}>{f.status === "OPEN" ? "Open" : f.status === "SETTLED" ? "Settled" : "Closed"}</span>
                </div>
                <div className="mt-1 grid gap-1 text-slate-700 sm:grid-cols-4">
                  <div>Claimed: <strong>{m(f.amountClaimedCents)}</strong>{f.owedNowCents !== null ? <span className="text-slate-500"> · owes now {m(f.owedNowCents)}</span> : null}</div>
                  <div>Hearing: <strong>{f.hearingAt ? new Date(f.hearingAt).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" }) : "—"}</strong></div>
                  <div className={clsx(f.overdue && "font-semibold text-red-700")}>Settlement: {f.settlementAmountCents ? m(f.settlementAmountCents) : "—"}{f.settlementDueAt ? ` due ${fmt(f.settlementDueAt)}` : ""}{f.settlementPaidAt ? ` · paid ${fmt(f.settlementPaidAt)}` : f.overdue ? " · NOT PAID" : ""}</div>
                  <div className="text-slate-500">{f.decision ?? ""}</div>
                </div>
                <details className="mt-1"><summary className="cursor-pointer text-xs text-brand-700">Edit</summary><TalForm d={d} f={f} />
                  <ActionForm action={deleteTalFileAction} className="mt-1"><input type="hidden" name="id" value={f.id} /><button className="btn-ghost btn-sm text-red-700">Remove this file</button></ActionForm></details>
              </li>
            ))}
          </ul>
        ) : <p className="px-5 py-4 text-sm text-slate-500">No TAL file yet.</p>}
        <div className="border-t border-slate-100 px-5 py-4"><h3 className="font-semibold">Open a TAL file</h3><TalForm d={d} /></div>
      </Card>

      <Card padded={false} title="Arrears by tenant" data-testid="arrears"
        subtitle="“Owes (bank)” counts only months your imported statements cover, for the account the rent goes into; a month with no statement isn't counted as unpaid. “Owes (rent roll)” is what your rent software reported. Open a TAL file straight from a tenant.">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-2">Tenant</th><th className="px-4 py-2 text-right">Rent</th><th className="px-4 py-2 text-right">Owes (bank)</th><th className="px-4 py-2 text-right">Owes (rent roll)</th><th className="px-4 py-2">Last payment</th><th className="px-4 py-2">TAL</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {d.arrears.map((a) => (
                <tr key={a.tenantId}>
                  <td className="px-4 py-2"><Link className="font-medium hover:text-brand-700" href={`/reports/rent-roll/tenants/${a.tenantId}`}>{a.tenant}</Link><div className="text-xs text-slate-500">{a.building} {a.unit}</div></td>
                  <td className="num px-4 py-2 text-right">{m(a.rentCents)}</td>
                  <td className="num px-4 py-2 text-right font-semibold text-red-700">{a.owedCents ? m(a.owedCents) : ""}</td>
                  <td className="num px-4 py-2 text-right">{a.reportedCents ? <>{m(a.reportedCents)}<div className="text-xs text-slate-500">{fmt(a.reportedAsOf)}</div></> : ""}</td>
                  <td className="px-4 py-2">{fmt(a.lastPayment)}</td>
                  <td className="px-4 py-2">{a.file ? <span className="text-xs font-semibold text-amber-800">file open</span> : <details><summary className="cursor-pointer text-xs text-brand-700">Open a file</summary><TalForm d={d} tenantId={a.tenantId} /></details>}</td>
                </tr>
              ))}
              {!d.arrears.length && <tr><td colSpan={6} className="px-4 py-4 text-emerald-700">No tenant is behind.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
