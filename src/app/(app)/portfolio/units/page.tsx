import Link from "next/link";
import clsx from "clsx";
import { requireUser } from "@/lib/auth";
import { Card, PageHeader, Stat } from "@/components/ui";
import { PortfolioTabs } from "@/components/Nav";
import { ActionForm } from "@/components/ActionForm";
import { loadUnits } from "@/lib/services/portfolio";
import { formatMoney } from "@/lib/engine/money";
import { saveRentIncreaseAction, vacantSinceAction } from "@/app/portfolio-actions";

export const metadata = { title: "Units & rent" };

const fmt = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");
const NOTICE = {
  OPEN: { label: "Send the notice now", cls: "bg-amber-100 text-amber-900" },
  UPCOMING: { label: "Not yet", cls: "bg-slate-100 text-slate-700" },
  MISSED: { label: "Window missed", cls: "bg-red-100 text-red-800" },
  SENT: { label: "Notice sent", cls: "bg-emerald-100 text-emerald-800" },
  NO_LEASE: { label: "No lease end on file", cls: "bg-slate-100 text-slate-500" },
} as const;

export default async function UnitsPage() {
  const user = await requireUser();
  const c = user.baseCurrency;
  const m = (v: number | null | undefined) => (v === null || v === undefined ? "—" : formatMoney(v, c));
  const { settings, units, increases, totals } = await loadUnits(user);
  const vacant = units.filter((u) => u.vacant);
  return (
    <>
      <PortfolioTabs />
      <PageHeader title="Units & rent" subtitle="Empty units and the rent they've cost so far, turnover, and rent increases with their notice deadlines." />
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Units" value={totals.units} />
        <Stat label="Empty now" value={totals.vacant} tone={totals.vacant ? "warn" : "good"} />
        <Stat label="Rent lost so far" value={m(totals.lostCents)} tone={totals.lostCents ? "bad" : "neutral"} hint="on the units empty now" />
        <Stat label="Extra rent from increases" value={settings.talGuidelineBps === null ? "—" : `${m(totals.extraRentCents)}/mo`} hint={settings.talGuidelineBps === null ? "enter the TAL % on Financing" : `at ${(settings.talGuidelineBps / 100).toFixed(2)}%`} />
      </div>

      <Card className="mb-6" padded={false} title="Vacancy and turnover by unit" data-testid="vacancy"
        subtitle="Empty units first, longest empty at the top. Rent lost = the unit's last rent, per day empty.">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-2">Building · unit</th><th className="px-4 py-2">Now</th><th className="px-4 py-2 text-right">Days empty</th><th className="px-4 py-2 text-right">Rent lost so far</th><th className="px-4 py-2 text-right">Move-outs, 2 yrs</th><th className="px-4 py-2 text-right">Avg. days between tenants</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {units.map((u) => (
                <tr key={u.key} data-vacant={u.vacant ? "1" : "0"} className={clsx(u.vacant && "bg-red-50/40")}>
                  <td className="px-4 py-2 font-medium">{u.building} · {u.unit}</td>
                  <td className="px-4 py-2">{u.vacant ? (
                    <details><summary className="cursor-pointer font-semibold text-red-700">Empty{u.since ? ` since ${fmt(u.since)}` : " (since when?)"}</summary>
                      <ActionForm action={vacantSinceAction} className="mt-2 flex flex-wrap items-end gap-2">
                        {u.vacancyId ? <input type="hidden" name="vacancyId" value={u.vacancyId} /> : <><input type="hidden" name="buildingId" value={u.buildingId} /><input type="hidden" name="unit" value={u.unit} /></>}
                        <div><label className="label" htmlFor={`s-${u.key}`}>Empty since</label><input id={`s-${u.key}`} name="since" type="date" className="input" defaultValue={u.since ?? ""} /></div>
                        <div><label className="label" htmlFor={`r-${u.key}`}>Rent asked</label><input id={`r-${u.key}`} name="rent" className="input w-28" defaultValue={u.rentCents ? (u.rentCents / 100).toFixed(0) : ""} /></div>
                        <button className="btn-secondary btn-sm">Save</button>
                      </ActionForm>
                    </details>
                  ) : <span className="text-slate-600">{u.tenant} · {m(u.rentCents)}</span>}</td>
                  <td className={clsx("num px-4 py-2 text-right", u.days !== null && u.days > 30 && "font-semibold text-red-700")}>{u.days ?? (u.vacant ? "?" : "")}</td>
                  <td className="num px-4 py-2 text-right font-semibold text-red-700">{u.lostCents ? m(u.lostCents) : ""}</td>
                  <td className={clsx("num px-4 py-2 text-right", u.moveOuts2y >= 2 && "font-semibold text-amber-700")}>{u.moveOuts2y || ""}</td>
                  <td className="num px-4 py-2 text-right">{u.avgGapDays ?? ""}</td>
                </tr>
              ))}
              {!units.length && <tr><td colSpan={6} className="px-4 py-4 text-slate-500">No units yet. Import your rent roll (Reports → Rent roll).</td></tr>}
            </tbody>
          </table>
        </div>
        {vacant.some((u) => !u.since) && <p className="px-5 py-3 text-xs text-amber-700">Some empty units have no date: click “Empty” to say since when, so the rent lost can be counted.</p>}
      </Card>

      <p className="mb-2 text-sm"><Link className="font-semibold text-brand-700 hover:underline" href="/portfolio/notices">Rent notices →</Link> <span className="text-slate-500">the agent prepares the notices on the TAL model for you to vet and send.</span></p>
      <Card padded={false} title="Rent increase planner" data-testid="increases"
        subtitle={`${settings.talGuidelineBps === null ? "Enter this year's TAL guideline on the Financing page to fill in the new rents. " : `New rent = current × ${(settings.talGuidelineBps / 100).toFixed(2)}% (TAL guideline), rounded to the dollar; change it per lease if you like. `}The notice must reach the tenant 3 to 6 months before a lease of 12 months or more ends (1 to 2 months for a shorter one). They have a month to answer; no answer means they accept.`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-2">Building · unit · tenant</th><th className="px-4 py-2">Lease ends</th><th className="px-4 py-2">Notice window</th><th className="px-4 py-2 text-right">Rent now → proposed</th><th className="px-4 py-2">Notice</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {increases.map((i) => (
                <tr key={i.tenantId} data-status={i.status}>
                  <td className="px-4 py-2"><Link className="font-medium hover:text-brand-700" href={`/reports/rent-roll/tenants/${i.tenantId}`}>{i.building} · {i.unit}</Link><div className="text-xs text-slate-500">{i.tenant}</div></td>
                  <td className="whitespace-nowrap px-4 py-2">{fmt(i.leaseEnd)}</td>
                  <td className="whitespace-nowrap px-4 py-2">{i.window ? <>{fmt(i.window.opens)} – <strong>{fmt(i.window.closes)}</strong></> : "—"}<div><span className={clsx("mt-0.5 inline-flex rounded-full px-2 py-0.5 text-xs font-semibold", NOTICE[i.status].cls)}>{NOTICE[i.status].label}</span></div></td>
                  <td className="num whitespace-nowrap px-4 py-2 text-right">{m(i.rentCents)} → <strong>{m(i.proposedCents)}</strong>{i.increaseCents ? <div className="text-xs text-emerald-700">+{m(i.increaseCents)}/mo</div> : null}</td>
                  <td className="px-4 py-2">
                    {i.leaseEnd ? (
                      <details><summary className="cursor-pointer text-xs text-brand-700">{i.noticeSentAt ? `Sent ${fmt(i.noticeSentAt)}${i.response && i.response !== "PENDING" ? ` · ${i.response === "ACCEPTED" ? "accepted" : "refused"}` : i.answerBy ? ` · answer by ${fmt(i.answerBy)}` : ""}` : "Record the notice"}</summary>
                        <ActionForm action={saveRentIncreaseAction} className="mt-2 grid w-64 gap-2 rounded-lg border border-slate-200 bg-white p-3">
                          <input type="hidden" name="tenantId" value={i.tenantId} /><input type="hidden" name="leaseEnd" value={i.leaseEnd} />
                          <label className="label" htmlFor={`p-${i.tenantId}`}>New rent</label><input id={`p-${i.tenantId}`} name="proposed" className="input" defaultValue={i.proposedCents ? (i.proposedCents / 100).toFixed(0) : ""} />
                          <label className="label" htmlFor={`d-${i.tenantId}`}>Notice sent on</label><input id={`d-${i.tenantId}`} name="sentAt" type="date" className="input" defaultValue={i.noticeSentAt ?? ""} />
                          <label className="label" htmlFor={`a-${i.tenantId}`}>Tenant&apos;s answer</label>
                          <select id={`a-${i.tenantId}`} name="response" className="input" defaultValue={i.response ?? "PENDING"}><option value="PENDING">Waiting</option><option value="ACCEPTED">Accepted</option><option value="REFUSED">Refused (you can apply to the TAL within a month)</option></select>
                          <button className="btn-primary btn-sm">Save</button>
                        </ActionForm>
                      </details>
                    ) : <span className="text-xs text-slate-400">add the lease end on the tenant&apos;s page</span>}
                  </td>
                </tr>
              ))}
              {!increases.length && <tr><td colSpan={5} className="px-4 py-4 text-slate-500">No active lease with a rent yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
