import clsx from "clsx";
import { AlertTriangle, Timer } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { Card, Notice, PageHeader } from "@/components/ui";
import { PortfolioTabs } from "@/components/Nav";
import { ActionForm } from "@/components/ActionForm";
import { loadFinancing } from "@/lib/services/portfolio";
import { formatMoney } from "@/lib/engine/money";
import { assignMortgageBuildingAction, deleteMortgageAction, readMortgagesNowAction, saveBuildingFinanceAction, saveMortgageAction, savePortfolioSettingsAction } from "@/app/portfolio-actions";

export const metadata = { title: "Financing" };

const fmt = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");
const pct = (bps: number | null) => (bps === null ? "" : (bps / 100).toFixed(2));
const ratio = (x: number | null) => (x === null ? "—" : x.toFixed(2));
const countdown = (months: number, days: number) => (days === 0 ? "now" : months >= 12 ? `${Math.floor(months / 12)} yr ${months % 12} mo` : months > 0 ? `${months} mo` : `${days} days`);

export default async function FinancingPage() {
  const user = await requireUser();
  const c = user.baseCurrency;
  const m = (v: number | null | undefined) => (v === null || v === undefined ? "—" : formatMoney(v, c));
  const { settings: s, rows, blended, mortgagesRaw, unassigned } = await loadFinancing(user);
  const minDcr = s.minDcr;
  const weak = rows.filter((r) => r.dcr !== null && r.dcr < minDcr);
  const allMortgages = rows.flatMap((r) => r.mortgages.map((x) => ({ ...x, building: r.name, noiCents: r.noiCents, dcrNow: r.dcr, dcrAtRenewal: r.dcrAtRenewal })));
  const nextRenewal = allMortgages.sort((a, b) => a.maturityDate.localeCompare(b.maturityDate))[0];
  const dcrCell = (x: number | null) => <span className={clsx("num font-semibold", x === null ? "text-slate-400" : x < minDcr ? "rounded bg-red-100 px-1.5 py-0.5 text-red-800" : x < minDcr + 0.1 ? "text-amber-700" : "text-emerald-700")} data-dcr={x === null ? "" : x.toFixed(2)}>{ratio(x)}</span>;

  return (
    <>
      <PortfolioTabs />
      <PageHeader title="Financing" subtitle="Debt coverage, renewals and refinance room, building by building." />

      <Card className="mb-6" title="Your numbers" subtitle="From your lender and the TAL. Every page uses them; nothing is looked up online.">
        <ActionForm action={savePortfolioSettingsAction} className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6 lg:items-end" >
          <div><label className="label" htmlFor="fiveYearRate">Today&apos;s 5-year rate (%)</label><input id="fiveYearRate" name="fiveYearRate" className="input" inputMode="decimal" defaultValue={pct(s.fiveYearRateBps)} placeholder="ask your lender" /></div>
          <div><label className="label" htmlFor="talGuideline">TAL guideline (%)</label><input id="talGuideline" name="talGuideline" className="input" inputMode="decimal" defaultValue={pct(s.talGuidelineBps)} placeholder="this year's %" /></div>
          <div><label className="label" htmlFor="maxLtv">Max loan-to-value (%)</label><input id="maxLtv" name="maxLtv" className="input" inputMode="decimal" defaultValue={pct(s.maxLtvBps)} /></div>
          <div><label className="label" htmlFor="minDcr">Minimum DCR</label><input id="minDcr" name="minDcr" className="input" inputMode="decimal" defaultValue={s.minDcr.toFixed(2)} /></div>
          <div><label className="label" htmlFor="amortYears">Qualifying amortization (yrs)</label><input id="amortYears" name="amortYears" className="input" inputMode="numeric" defaultValue={s.qualifyingAmortYears} /></div>
          <button className="btn-primary">Save</button>
        </ActionForm>
        {s.fiveYearRateBps === null && <p className="mt-2 text-sm text-amber-700">Enter today&apos;s 5-year rate to see each mortgage re-priced at renewal and the refinance headroom.</p>}
      </Card>

      {!rows.length ? <Notice tone="amber">No building yet. Add your buildings under Settings → Organize, then come back to enter their mortgages.</Notice> : (
        <>
          {unassigned.length > 0 && (
            <Card className="mb-6 border-amber-300" title="Mortgages found in your statements: which building?" data-testid="mortgages-unassigned"
              subtitle="These loans are on a company account that serves several buildings. Say which building each one is on to include it in that building's DCR and refinance headroom.">
              <ul className="divide-y divide-slate-100 text-sm">
                {unassigned.map((x) => (
                  <li key={x.id} className="flex flex-wrap items-end justify-between gap-3 py-2">
                    <div><strong>{x.lender}</strong>{x.loanName ? <span className="text-slate-500"> · {x.loanName}</span> : null}
                      <div className="text-slate-600">{m(x.balanceTodayCents)} owed · {pct(x.rateBps)}% · {m(x.paymentCents)} a month · renews {fmt(x.maturityDate)}</div></div>
                    <ActionForm action={assignMortgageBuildingAction} className="flex items-end gap-2">
                      <input type="hidden" name="id" value={x.id} />
                      <select name="buildingId" className="input" aria-label="Building" defaultValue=""><option value="">Choose the building…</option>{rows.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
                      <button className="btn-primary btn-sm">Save</button>
                    </ActionForm>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card className="mb-6" padded={false} title="Debt coverage by building" data-testid="dcr-table"
            subtitle={`Net operating income ÷ mortgage payments. Below ${minDcr.toFixed(2)} is flagged red: a lender would see a problem there, even if the portfolio as a whole looks fine.`}>
            {weak.length > 0 && <div className="flex items-start gap-2 border-b border-red-100 bg-red-50 px-5 py-3 text-sm text-red-800" data-testid="dcr-weak"><AlertTriangle className="mt-0.5 h-4 w-4" /><span><strong>{weak.map((w) => w.name).join(", ")}</strong> {weak.length === 1 ? "is" : "are"} below {minDcr.toFixed(2)}.{blended.dcr !== null && blended.dcr >= minDcr ? ` The blended ${blended.dcr.toFixed(2)} hides ${weak.length === 1 ? "it" : "them"}.` : ""}</span></div>}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                  <tr><th className="px-4 py-2">Building</th><th className="px-4 py-2 text-right">Net operating income</th><th className="px-4 py-2 text-right">Mortgage payments / yr</th><th className="px-4 py-2 text-right">DCR</th><th className="px-4 py-2 text-right">At renewal, today&apos;s rate</th><th className="px-4 py-2" /></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => (
                    <tr key={r.id} data-building={r.name}>
                      <td className="px-4 py-2 font-medium">{r.name}<div className="text-xs font-normal text-slate-500">{r.company}</div></td>
                      <td className="num px-4 py-2 text-right">{m(r.noiCents)}<div className="text-xs text-slate-500">{r.noiSource === "SET" ? "as you set it" : r.noiSource === "12M" ? "last 12 months" : r.noiSource === "ESTIMATE" ? `from ${r.months} month${r.months === 1 ? "" : "s"}, ×12` : "no transactions filed to it"}</div></td>
                      <td className="num px-4 py-2 text-right">{r.debtServiceCents ? m(r.debtServiceCents) : <span className="text-slate-400">no mortgage entered</span>}</td>
                      <td className="px-4 py-2 text-right">{dcrCell(r.dcr)}</td>
                      <td className="px-4 py-2 text-right">{r.dcrAtRenewal === null ? <span className="text-slate-400">—</span> : <>{dcrCell(r.dcrAtRenewal)}<div className="text-xs text-slate-500">{r.debtAtRenewalCents !== null ? `${formatMoney(r.debtAtRenewalCents - r.debtServiceCents, c)} more / yr` : ""}</div></>}</td>
                      <td className="px-4 py-2 text-right">
                        <details className="inline-block text-left"><summary className="cursor-pointer text-xs text-brand-700">Value &amp; income</summary>
                          <ActionForm action={saveBuildingFinanceAction} className="mt-2 grid w-72 gap-2 rounded-lg border border-slate-200 bg-white p-3">
                            <input type="hidden" name="buildingId" value={r.id} />
                            <label className="label" htmlFor={`v-${r.id}`}>Market value today</label><input id={`v-${r.id}`} name="value" className="input" defaultValue={r.marketValueCents !== null ? (r.marketValueCents / 100).toFixed(0) : ""} placeholder="e.g. 2400000" />
                            <label className="label" htmlFor={`va-${r.id}`}>Value as of</label><input id={`va-${r.id}`} name="valueAsOf" type="date" className="input" defaultValue={r.valueAsOf ?? ""} />
                            <label className="label" htmlFor={`n-${r.id}`}>Net operating income / yr (leave empty to use transactions)</label><input id={`n-${r.id}`} name="noi" className="input" defaultValue={r.noiOverrideCents !== null ? (r.noiOverrideCents / 100).toFixed(0) : ""} />
                            <button className="btn-primary btn-sm">Save</button>
                          </ActionForm>
                        </details>
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 text-slate-500" data-testid="dcr-blended">
                    <td className="px-4 py-2 italic">Blended, all buildings (for reference only)</td>
                    <td className="num px-4 py-2 text-right">{m(blended.noiCents)}</td><td className="num px-4 py-2 text-right">{m(blended.debtCents)}</td>
                    <td className="num px-4 py-2 text-right">{ratio(blended.dcr)}</td><td /><td />
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="px-5 py-3 text-xs text-slate-500">Income less operating costs from the transactions filed to each building; mortgage interest, renovations and transfers are left out. Set the figure yourself under “Value &amp; income” when a building&apos;s books aren&apos;t complete.</p>
          </Card>

          <Card className="mb-6" padded={false} data-testid="renewals"
            title={<span className="inline-flex items-center gap-2"><Timer className="h-4 w-4" /> Renewal countdown{nextRenewal ? <span className="font-normal text-slate-500">: next {fmt(nextRenewal.maturityDate)}, in {countdown(nextRenewal.monthsToMaturity, nextRenewal.daysToMaturity)}</span> : null}</span>}
            subtitle={s.fiveYearRateBps === null ? "Enter today's 5-year rate above to re-price each mortgage." : `Each mortgage re-priced at today's 5-year rate (${pct(s.fiveYearRateBps)}%) on the balance and amortization left at renewal.`}>
            {allMortgages.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                    <tr><th className="px-4 py-2">Building · lender</th><th className="px-4 py-2">Renews</th><th className="px-4 py-2 text-right">Balance now → at renewal</th><th className="px-4 py-2 text-right">Payments / yr now</th><th className="px-4 py-2 text-right">At today&apos;s rate</th><th className="px-4 py-2 text-right">Change / yr</th><th className="px-4 py-2 text-right">DCR now → then</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {allMortgages.map((x) => (
                      <tr key={x.id} data-mortgage={x.lender}>
                        <td className="px-4 py-2 font-medium">{x.building}<div className="text-xs font-normal text-slate-500">{x.lender} · {pct(x.rateBps)}%</div></td>
                        <td className="whitespace-nowrap px-4 py-2">{fmt(x.maturityDate)}<div className={clsx("text-xs", x.monthsToMaturity < 6 ? "font-semibold text-red-700" : "text-slate-500")}>in {countdown(x.monthsToMaturity, x.daysToMaturity)}</div></td>
                        <td className="num px-4 py-2 text-right">{m(x.balanceTodayCents)}<div className="text-xs text-slate-500">→ {m(x.balanceAtMaturityCents)}</div></td>
                        <td className="num px-4 py-2 text-right">{m(x.annualPaymentCents)}<div className="text-xs text-slate-500">{m(x.paymentCents)} a payment</div></td>
                        <td className="num px-4 py-2 text-right">{x.renewal ? <>{m(x.renewal.annualPaymentCents)}<div className="text-xs text-slate-500">at {pct(x.renewal.rateBps)}%</div></> : "—"}</td>
                        <td className={clsx("num px-4 py-2 text-right font-semibold", x.renewal && x.renewal.changeAnnualCents > 0 ? "text-red-700" : "text-emerald-700")} data-change={x.renewal?.changeAnnualCents ?? ""}>{x.renewal ? `${x.renewal.changeAnnualCents > 0 ? "+" : ""}${formatMoney(x.renewal.changeAnnualCents, c)}` : "—"}</td>
                        <td className="px-4 py-2 text-right">{dcrCell(x.dcrNow)} → {dcrCell(x.dcrAtRenewal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="px-5 py-4 text-sm text-slate-500">No mortgage entered yet. Add them below.</p>}
          </Card>

          <Card className="mb-6" padded={false} data-testid="refi" title="Refinance headroom"
            subtitle={s.fiveYearRateBps === null ? "Enter today's 5-year rate above." : `New loan = the smaller of value × ${pct(s.maxLtvBps)}% and what the building's income carries at a ${s.minDcr.toFixed(2)} DCR (${pct(s.fiveYearRateBps)}%, ${s.qualifyingAmortYears} years). Cash released = new loan − what's owed, before penalties and fees.`}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                  <tr><th className="px-4 py-2">Building</th><th className="px-4 py-2 text-right">Value</th><th className="px-4 py-2 text-right">Owed (LTV)</th><th className="px-4 py-2 text-right">Max by value</th><th className="px-4 py-2 text-right">Max by income</th><th className="px-4 py-2 text-right">Cash it could release</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => (
                    <tr key={r.id} data-building={r.name}>
                      <td className="px-4 py-2 font-medium">{r.name}</td>
                      <td className="num px-4 py-2 text-right">{r.marketValueCents !== null ? <>{m(r.marketValueCents)}<div className="text-xs text-slate-500">{fmt(r.valueAsOf)}</div></> : <span className="text-slate-400">enter value</span>}</td>
                      <td className="num px-4 py-2 text-right">{m(r.balanceCents)}{r.ltv !== null ? <div className="text-xs text-slate-500">{(r.ltv * 100).toFixed(0)}%</div> : null}</td>
                      <td className={clsx("num px-4 py-2 text-right", r.refi?.limitedBy === "LTV" && "font-semibold")}>{m(r.refi?.byLtvCents)}</td>
                      <td className={clsx("num px-4 py-2 text-right", r.refi?.limitedBy === "DCR" && "font-semibold")}>{r.refi ? m(r.refi.byDcrCents) : "—"}</td>
                      <td className="num px-4 py-2 text-right" data-release={r.refi?.releaseCents ?? ""}>
                        {r.refi?.releaseCents ? <span className="font-semibold text-emerald-700">{m(r.refi.releaseCents)}</span> : r.refi?.shortfallCents ? <span className="text-red-700">none · {m(r.refi.shortfallCents)} over the limit</span> : r.refi && r.refi.maxLoanCents !== null ? <span className="text-slate-500">none</span> : "—"}
                        {r.refi?.limitedBy && <div className="text-xs text-slate-500">limited by {r.refi.limitedBy === "LTV" ? "value" : "income (DCR)"}</div>}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-semibold"><td className="px-4 py-2">Total ready for the next deal</td><td /><td /><td /><td /><td className="num px-4 py-2 text-right text-emerald-700" data-testid="refi-total">{m(rows.reduce((a, r) => a + (r.refi?.releaseCents ?? 0), 0))}</td></tr>
                </tbody>
              </table>
            </div>
          </Card>

          <Card title="Mortgages" data-testid="mortgages"
            subtitle="Read from your bank statements (balance, payment, rate and term end are updated by each newer statement), or entered by hand. Balances roll forward from their date; payments use semi-annual compounding."
            action={<ActionForm action={readMortgagesNowAction}><button className="btn-secondary btn-sm">Look for mortgages in my statements</button></ActionForm>}>
            <ul className="mb-4 divide-y divide-slate-100 text-sm">
              {mortgagesRaw.map((x) => (
                <li key={x.id} className="py-2" data-source={x.sourceKey ? "statement" : "manual"}>
                  <details>
                    <summary className="cursor-pointer"><strong>{rows.find((r) => r.id === x.buildingId)?.name ?? "Building not chosen"}</strong> · {x.lender}{x.loanName ? ` (${x.loanName.toLowerCase()})` : ""} · {formatMoney(x.balanceCents, c)} on {fmt(x.balanceAsOf.toISOString().slice(0, 10))} · {pct(x.rateBps)}% · renews {fmt(x.maturityDate.toISOString().slice(0, 10))}
                      <div className="ml-4 text-xs text-slate-500">
                        {x.sourceKey ? <>From your statements{x.lastPaymentDate ? `: last payment ${fmt(x.lastPaymentDate.toISOString().slice(0, 10))}` : ""}{x.paymentCents ? ` ${formatMoney(x.paymentCents, c)}` : ""}{x.lastInterestCents !== null && x.lastPrincipalCents !== null ? ` (interest ${formatMoney(x.lastInterestCents, c)}, principal ${formatMoney(x.lastPrincipalCents, c)})` : ""}. </> : "Entered by hand. "}
                        Amortization left {(x.amortizationMonths / 12).toFixed(1)} years{x.amortizationDerived ? " (worked out from the payment; correct it if your lender says otherwise)" : ""}.
                      </div>
                    </summary>
                    <MortgageForm rows={rows} x={x} />
                    <ActionForm action={deleteMortgageAction} className="mt-1"><input type="hidden" name="id" value={x.id} /><button className="btn-ghost btn-sm text-red-700">Remove this mortgage</button></ActionForm>
                  </details>
                </li>
              ))}
            </ul>
            <h3 className="font-semibold">Add a mortgage</h3><MortgageForm rows={rows} />
          </Card>
        </>
      )}
    </>
  );
}

type Row = Awaited<ReturnType<typeof loadFinancing>>["rows"][number];
type M = Awaited<ReturnType<typeof loadFinancing>>["mortgagesRaw"][number];
function MortgageForm({ rows, x }: { rows: Row[]; x?: M }) {
  const d = (v: Date | undefined) => (v ? v.toISOString().slice(0, 10) : "");
  const k = x?.id ?? "new";
  return (
    <ActionForm action={saveMortgageAction} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end" resetOnSuccess={!x}>
      {x && <input type="hidden" name="id" value={x.id} />}
      <div><label className="label" htmlFor={`b-${k}`}>Building</label>
        <select id={`b-${k}`} name="buildingId" className="input" defaultValue={x?.buildingId ?? ""} required><option value="">Choose…</option>{rows.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>
      <div><label className="label" htmlFor={`l-${k}`}>Lender</label><input id={`l-${k}`} name="lender" className="input" defaultValue={x?.lender ?? ""} placeholder="e.g. Desjardins" /></div>
      <div><label className="label" htmlFor={`bal-${k}`}>Balance owed</label><input id={`bal-${k}`} name="balance" className="input" defaultValue={x ? (x.balanceCents / 100).toFixed(2) : ""} /></div>
      <div><label className="label" htmlFor={`ba-${k}`}>Balance on</label><input id={`ba-${k}`} name="balanceAsOf" type="date" className="input" defaultValue={d(x?.balanceAsOf)} /></div>
      <div><label className="label" htmlFor={`r-${k}`}>Rate (%)</label><input id={`r-${k}`} name="rate" className="input" inputMode="decimal" defaultValue={x ? (x.rateBps / 100).toFixed(2) : ""} placeholder="3.43" /></div>
      <div><label className="label" htmlFor={`a-${k}`}>Amortization left (yrs)</label><input id={`a-${k}`} name="amortYears" className="input" inputMode="decimal" defaultValue={x ? (x.amortizationMonths / 12).toFixed(1) : ""} placeholder="22.5" /></div>
      <div><label className="label" htmlFor={`p-${k}`}>Payment (optional)</label><input id={`p-${k}`} name="payment" className="input" defaultValue={x?.paymentCents ? (x.paymentCents / 100).toFixed(2) : ""} /></div>
      <div><label className="label" htmlFor={`f-${k}`}>Payments</label><select id={`f-${k}`} name="perYear" className="input" defaultValue={String(x?.paymentsPerYear ?? 12)}><option value="12">Monthly</option><option value="26">Every 2 weeks</option><option value="52">Weekly</option><option value="24">Twice a month</option></select></div>
      <div><label className="label" htmlFor={`m-${k}`}>Renewal (term ends)</label><input id={`m-${k}`} name="maturityDate" type="date" className="input" defaultValue={d(x?.maturityDate)} /></div>
      <button className="btn-primary">{x ? "Save" : "Add mortgage"}</button>
    </ActionForm>
  );
}
