import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { latestMonth } from "@/lib/services/query";
import { loadRentRoll } from "@/lib/services/rentroll";
import { formatDate, monthLabel } from "@/lib/engine/dates";
import { formatMoney } from "@/lib/engine/money";
import { Card, Notice, PageHeader, Stat } from "@/components/ui";
import { BackLink } from "@/components/BackLink";
import { TenantForm } from "@/components/TenantForm";
import { Findings } from "@/components/Findings";
import { StatusChip } from "@/components/RentStatus";
import { ActionForm } from "@/components/ActionForm";
import { assignDepositAction, moveOutTenantAction } from "@/app/actions";
import { companyTree } from "@/lib/scope";
import clsx from "clsx";
import { FileText, Mail, Phone } from "lucide-react";
import { loadTenantProfile } from "@/lib/services/tenantProfile";
import { WO_STATUS, woLabel } from "@/lib/engine/ops";

export const metadata = { title: "Tenant" };

export default async function TenantPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const tenant = await prisma.tenant.findFirst({ where: { id, userId: user.id } });
  if (!tenant) notFound();
  const month = await latestMonth(user.id);
  const [roll, companies, accounts, payments, profile] = await Promise.all([
    loadRentRoll(user, month), companyTree(user.id),
    prisma.account.findMany({ where: { userId: user.id }, orderBy: { name: "asc" } }),
    prisma.transaction.findMany({ where: { tenantId: id, excluded: false }, orderBy: { date: "desc" }, include: { account: { select: { name: true } } } }),
    loadTenantProfile(user.id, id),
  ]);
  const d = (x: string | null | undefined) => (x ? formatDate(new Date(`${x.slice(0, 10)}T00:00:00Z`)) : "—");
  const openTal = profile?.tal.filter((f) => f.status === "OPEN") ?? [];
  const STAGE: Record<string, { label: string; cls: string }> = {
    DRAFT: { label: "To vet", cls: "bg-amber-100 text-amber-900" }, APPROVED: { label: "Approved, ready to send", cls: "bg-violet-100 text-violet-800" },
    SENT: { label: "Sent, waiting for the answer", cls: "bg-sky-100 text-sky-800" }, ANSWERED: { label: "Answered", cls: "bg-emerald-100 text-emerald-800" }, WITHDRAWN: { label: "No increase", cls: "bg-slate-100 text-slate-600" },
  };
  const ANSWER: Record<string, string> = { ACCEPTED: "accepted", REFUSED: "refused", LEAVING: "leaving at the end of the lease" };
  const WINDOW: Record<string, string> = { OPEN: "window open: send the notice now", UPCOMING: "window not open yet", MISSED: "window missed: the lease renews at the same rent", SENT: "notice sent" };
  const row = roll.rows.find((r) => r.tenant.id === id);
  const owedBank = row ? Math.max(0, row.ledger.balanceCents) : null;
  const c = user.baseCurrency;
  const findings = roll.findings.filter((f) => f.href === `/reports/rent-roll/tenants/${id}`).map((f) => ({ ...f, href: undefined }));
  const building = companies.flatMap((co) => co.buildings).find((b) => b.id === tenant.buildingId);
  return (
    <>
      <PageHeader back={<BackLink fallback="/reports/rent-roll" />} title={tenant.name}
        actions={tenant.status === "ACTIVE" ? <Link className="btn-secondary" href={`/ops/work-orders?tenant=${tenant.id}`} data-testid="tenant-new-wo">New work order</Link> : undefined}
        subtitle={[building?.name, tenant.unit ? (/^(unit|apt|app)/i.test(tenant.unit) ? tenant.unit : `unit ${tenant.unit}`) : null, tenant.layout ? `${tenant.layout}${tenant.sqft ? `, ${tenant.sqft} sq ft` : ""}` : null, tenant.status === "VACANT" ? "empty unit" : `${formatMoney(tenant.rentCents, c)}/month, due on the ${tenant.dueDay}`, tenant.moveIn ? `moved in ${formatDate(tenant.moveIn)}` : null, tenant.status === "PAST" ? "moved out" : null].filter(Boolean).join(" · ")} />
      {profile && tenant.status !== "VACANT" && (
        <Card className="mb-6" title="Profile" data-testid="tenant-profile">
          <dl className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div><dt className="text-xs uppercase tracking-wide text-slate-500">Contact</dt>
              <dd className="mt-1 space-y-0.5">
                {profile.names.length > 1 && <div className="text-slate-600">{profile.names.join(" · ")}</div>}
                {tenant.phone ? <a className="flex items-center gap-1 hover:text-brand-700" href={`tel:${tenant.phone.replace(/[^\d+]/g, "")}`}><Phone className="h-3.5 w-3.5" />{tenant.phone}</a> : <div className="text-slate-400">No phone</div>}
                {tenant.email ? <a className="flex items-center gap-1 hover:text-brand-700" href={`mailto:${tenant.email}`}><Mail className="h-3.5 w-3.5" />{tenant.email}</a> : <div className="text-amber-700">No email (needed for Pronotif)</div>}
              </dd></div>
            <div><dt className="text-xs uppercase tracking-wide text-slate-500">Lease</dt>
              <dd className="mt-1 space-y-0.5" data-testid="tenant-lease">
                <div><strong>{d(profile.lease.start)} – {d(profile.lease.end)}</strong>{profile.lease.months ? <span className="text-slate-500"> ({profile.lease.months} months)</span> : null}</div>
                {profile.lease.renewsBySelf && <div className="text-slate-600">Renewed by itself; now ends {d(profile.lease.nextEnd)}</div>}
                {tenant.moveIn && <div className="text-slate-500">Moved in {formatDate(tenant.moveIn)}</div>}
                {!profile.lease.end && <div className="text-amber-700">No lease end on file</div>}
              </dd></div>
            <div><dt className="text-xs uppercase tracking-wide text-slate-500">Rent</dt>
              <dd className="mt-1 space-y-0.5">
                <div><strong>{formatMoney(tenant.rentCents, c)}</strong>/month, due on the {tenant.dueDay}</div>
                {tenant.depositCents ? <div className="text-slate-500">Deposit {formatMoney(tenant.depositCents, c)}</div> : null}
                <div className="text-slate-500">Paid into {profile.tenant.account ? `${profile.tenant.account.institution} · ${profile.tenant.account.name}` : "any account"}</div>
              </dd></div>
            <div><dt className="text-xs uppercase tracking-wide text-slate-500">Owes</dt>
              <dd className="mt-1 space-y-0.5" data-testid="tenant-owes">
                <div className={clsx("font-semibold", owedBank ? "text-red-700" : "text-emerald-700")}>{owedBank === null ? "—" : owedBank ? formatMoney(owedBank, c) : "Nothing"} <span className="font-normal text-slate-500">from your bank statements</span></div>
                {tenant.reportedBalanceCents !== null && <div className="text-slate-600">{tenant.reportedBalanceCents < 0 ? `${formatMoney(-tenant.reportedBalanceCents, c)} credit` : formatMoney(tenant.reportedBalanceCents, c)} on the rent roll report{tenant.reportedBalanceAsOf ? ` (${formatDate(tenant.reportedBalanceAsOf)})` : ""}</div>}
                {openTal.length > 0 && <Link className="font-semibold text-red-700 hover:underline" href="#tal">{openTal.length} open TAL case{openTal.length === 1 ? "" : "s"}</Link>}
              </dd></div>
          </dl>
          {profile.lease.window && (
            <p className="mt-4 border-t border-slate-100 pt-3 text-sm" data-testid="tenant-window">
              <strong>Rent increase notice for the lease ending {d(profile.lease.nextEnd)}:</strong> send between {d(profile.lease.window.opens)} and {d(profile.lease.window.closes)}
              {profile.lease.windowStatus ? <span className={clsx("ml-1", profile.lease.windowStatus === "OPEN" ? "font-semibold text-amber-700" : profile.lease.windowStatus === "MISSED" ? "font-semibold text-red-700" : "text-slate-500")}>({WINDOW[profile.lease.windowStatus]})</span> : null}
              {profile.lease.agentPreparesOn && <span className="text-slate-500"> · the notice agent prepares it on {d(profile.lease.agentPreparesOn)}{profile.lease.suggestedRentCents ? ` (${formatMoney(profile.lease.suggestedRentCents, c)} at the TAL percentage)` : ""}</span>}
            </p>
          )}
        </Card>
      )}
      {sp.added && <div className="mb-4"><Notice tone="green">Tenant added. We looked for their rent in the statements you&apos;ve already imported; check the payments below.</Notice></div>}
      {row && (
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {tenant.reportedBalanceCents !== null
            ? <Stat label="Balance due (rent roll)" value={tenant.reportedBalanceCents < 0 ? `${formatMoney(-tenant.reportedBalanceCents, c)} credit` : formatMoney(tenant.reportedBalanceCents, c)} tone={tenant.reportedBalanceCents > 0 ? "bad" : "good"}
                hint={`${tenant.reportedBalanceAsOf ? `On ${formatDate(tenant.reportedBalanceAsOf)}` : ""}${row.ledger.dueCents > 0 ? ` · bank deposits: ${row.ledger.balanceCents > 0 ? `${formatMoney(row.ledger.balanceCents, c)} short` : "up to date"}` : ""}`} />
            : <Stat label="Owes" value={formatMoney(Math.max(0, row.ledger.balanceCents), c)} tone={row.ledger.balanceCents > 0 ? "bad" : "good"} hint="From bank deposits, last 12 months" />}
          <Stat label="Paid on time" value={`${row.ledger.months.filter((m) => m.status === "PAID").length} of ${row.ledger.months.filter((m) => m.dueCents > 0).length}`} hint="Months with rent due" />
          <Stat label="Usually pays" value={row.ledger.avgDaysLate === null ? "—" : row.ledger.avgDaysLate <= 0 ? "On time" : `${row.ledger.avgDaysLate} days late`} />
          <Stat label="Lease ends" value={tenant.leaseEnd ? formatDate(tenant.leaseEnd) : "Not set"} />
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-3">
          {findings.length > 0 && <Card title="Worth knowing"><Findings items={findings} /></Card>}
          {row && (
            <Card title="Month by month" subtitle="Rent due and the deposits we matched to it. Payments up to 10 days before the due date count for that month." padded={false}>
              <table className="w-full text-sm">
                <thead className="border-b border-slate-100"><tr><th className="th">Month</th><th className="th">Status</th><th className="th text-right">Due</th><th className="th text-right">Received</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {[...row.ledger.months].reverse().filter((m) => m.status !== "NO_LEASE").map((m) => (
                    <tr key={m.month}><td className="td">{monthLabel(m.month)}</td><td className="td"><StatusChip status={m.status} />{m.firstPaid && <span className="ml-2 text-xs text-slate-500">{formatDate(m.firstPaid)}</span>}</td>
                      <td className="td text-right num">{m.dueCents ? formatMoney(m.dueCents, c) : "—"}</td><td className="td text-right num">{m.paidCents ? formatMoney(m.paidCents, c) : "—"}</td></tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
          <Card title="Payments matched to this tenant" subtitle="If one isn't theirs, choose “Not this tenant” and we won't match it again." padded={false}>
            {payments.length ? (
              <ul className="divide-y divide-slate-100 text-sm">
                {payments.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                    <div className="min-w-[12rem] flex-1"><Link className="font-medium hover:text-brand-700" href={`/transactions/${p.id}`}>{p.description}</Link>
                      <div className="text-xs text-slate-500">{formatDate(p.date)} · {p.account.name} · {p.tenantConfirmed ? "matched by you" : "matched automatically"}</div></div>
                    <span className="num w-28 text-right font-semibold text-emerald-700">{formatMoney(p.amountCents, p.currency)}</span>
                    <ActionForm action={assignDepositAction}><input type="hidden" name="txnId" value={p.id} /><input type="hidden" name="tenantId" value="none" /><button className="btn-ghost btn-sm">Not this tenant</button></ActionForm>
                  </li>
                ))}
              </ul>
            ) : <p className="px-5 py-4 text-sm text-slate-500">No payments matched yet. Check the account and the words on the statement in the details, or assign deposits on the rent roll.</p>}
          </Card>
        </div>
        <div className="space-y-6 lg:col-span-2">
          {profile && tenant.status !== "VACANT" && (
            <Card title="Rent increase notices" id="notices" data-testid="tenant-notices" action={<Link className="text-sm text-brand-700 hover:underline" href="/portfolio/notices">All notices</Link>}>
              {profile.notices.length ? (
                <ul className="divide-y divide-slate-100 text-sm">
                  {profile.notices.map((n) => (
                    <li key={n.id} className="py-2" data-status={n.status}>
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span>Lease ending {d(n.leaseEnd)}</span>
                        <span className={clsx("rounded-full px-2 py-0.5 text-xs font-semibold", STAGE[n.status]?.cls)}>{STAGE[n.status]?.label ?? n.status}</span>
                      </div>
                      <div className="num">{formatMoney(n.currentCents, c)} → <strong>{formatMoney(n.proposedCents, c)}</strong>{n.renewalStart ? <span className="text-xs text-slate-500"> from {d(n.renewalStart)}</span> : null}</div>
                      <div className="text-xs text-slate-600">
                        {n.sentAt ? `Sent ${d(n.sentAt)}${n.sentVia ? ` by ${n.sentVia}` : ""}${n.proofRef ? ` · ${n.proofRef}` : ""}` : n.preparedBy === "AGENT" ? "Prepared by the notice agent" : ""}
                        {n.response !== "PENDING" && ANSWER[n.response] ? ` · ${ANSWER[n.response]}${n.responseAt ? ` on ${d(n.responseAt)}` : ""}` : n.answerBy ? ` · answer by ${d(n.answerBy)}` : ""}
                        {n.talBy ? <span className="font-semibold text-red-700"> · apply to the TAL by {d(n.talBy)}</span> : null}
                      </div>
                      <div className="mt-0.5 flex flex-wrap gap-2">{profile.names.map((nm, i) => <a key={nm} className="inline-flex items-center gap-1 text-xs text-brand-700 hover:underline" href={`/api/rent-notices/${n.id}?n=${i}`} target="_blank" rel="noreferrer"><FileText className="h-3 w-3" />{profile.names.length > 1 ? nm : "Notice (PDF)"}</a>)}</div>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-slate-500">No notice yet.{profile.lease.agentPreparesOn ? ` The agent prepares the next one on ${d(profile.lease.agentPreparesOn)}.` : ""}</p>}
            </Card>
          )}
          {profile && (profile.tal.length > 0 || owedBank) ? (
            <Card title="TAL cases" id="tal" data-testid="tenant-tal" action={<Link className="text-sm text-brand-700 hover:underline" href="/portfolio/tal">{profile.tal.length ? "All TAL files" : "Open a TAL file"}</Link>}>
              {profile.tal.length ? (
                <ul className="divide-y divide-slate-100 text-sm">
                  {profile.tal.map((f) => (
                    <li key={f.id} className={clsx("py-2", f.overdue && "rounded bg-red-50 px-2")} data-status={f.status}>
                      <div className="flex flex-wrap justify-between gap-2"><strong>{f.fileNo ? `File ${f.fileNo}` : "TAL file"}</strong><span className="text-xs text-slate-500">{f.status === "OPEN" ? "Open" : f.status === "SETTLED" ? "Settled" : "Closed"}</span></div>
                      <div className="text-slate-600">{f.amountClaimedCents ? `Claimed ${formatMoney(f.amountClaimedCents, c)}` : ""}{f.filedAt ? ` · filed ${d(f.filedAt)}` : ""}</div>
                      {f.hearingAt && <div>Hearing: <strong>{new Date(f.hearingAt).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" })}</strong></div>}
                      {f.settlementDueAt && <div className={clsx(f.overdue && "font-semibold text-red-700")}>Settlement {f.settlementAmountCents ? formatMoney(f.settlementAmountCents, c) : ""} due {d(f.settlementDueAt)}{f.settlementPaidAt ? ` · paid ${d(f.settlementPaidAt)}` : f.overdue ? " · NOT PAID" : ""}</div>}
                      {f.decision && <div className="text-slate-500">{f.decision}</div>}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-slate-500">No TAL case.</p>}
            </Card>
          ) : null}
          {profile && profile.work.length > 0 && (
            <Card title="Work orders" data-testid="tenant-work" action={<Link className="text-sm text-brand-700 hover:underline" href={`/ops/work-orders?tenant=${tenant.id}`}>New</Link>}>
              <ul className="divide-y divide-slate-100 text-sm">
                {profile.work.map((w) => (
                  <li key={w.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                    <Link className="hover:text-brand-700" href={`/ops/work-orders${w.open ? "" : "?show=all"}#wo-${w.number}`}><strong>{woLabel(w.number)}</strong> {w.title}</Link>
                    <span className="text-xs text-slate-500">{WO_STATUS[w.status as keyof typeof WO_STATUS]?.label} · {d(w.reportedAt)}{w.source === "WEBSITE" ? " · website" : ""}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card title="Lease details">
            <TenantForm tenant={tenant} companies={companies} accounts={accounts.map((a) => ({ id: a.id, label: `${a.institution} · ${a.name}${a.mask ? ` ··${a.mask}` : ""}` }))} />
          </Card>
          {tenant.status === "ACTIVE" && (
            <Card title="Moving out?" subtitle="Their payment history is kept. The unit shows as empty until you add the next tenant.">
              <ActionForm action={moveOutTenantAction} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="id" value={tenant.id} />
                <div><label className="label" htmlFor="moveOut">Last day</label><input className="input" type="date" id="moveOut" name="leaseEnd" defaultValue={tenant.leaseEnd?.toISOString().slice(0, 10)} /></div>
                <button className="btn-secondary">Mark as moved out</button>
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
