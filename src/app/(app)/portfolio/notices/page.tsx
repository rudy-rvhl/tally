import Link from "next/link";
import clsx from "clsx";
import { AlertTriangle, Download, FileText } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { Card, PageHeader, Stat } from "@/components/ui";
import { PortfolioTabs } from "@/components/Nav";
import { ActionForm } from "@/components/ActionForm";
import { loadNotices, LEAD_DAYS } from "@/lib/services/noticeAgent";
import { formatMoney } from "@/lib/engine/money";
import { approveNoticesAction, markNoticesSentAction, prepareNoticesNowAction, recordNoticeAnswerAction, saveLandlordAction, updateNoticeAction, withdrawNoticeAction } from "@/app/portfolio-actions";

export const metadata = { title: "Rent notices" };
const fmt = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");
const ANSWER: Record<string, string> = { ACCEPTED: "Accepted", REFUSED: "Refused", LEAVING: "Leaving at the end of the lease", PENDING: "No answer yet" };

export default async function NoticesPage() {
  const user = await requireUser();
  const c = user.baseCurrency;
  const m = (v: number) => formatMoney(v, c);
  const { settings, list, companies } = await loadNotices(user);
  const toVet = list.filter((r) => r.stage === "TO_VET"), ready = list.filter((r) => r.stage === "READY"), sent = list.filter((r) => r.stage === "SENT"), answered = list.filter((r) => r.stage === "ANSWERED");
  const today = new Date().toISOString().slice(0, 10);
  const pct = settings.talGuidelineBps !== null ? (settings.talGuidelineBps / 100).toFixed(2) : null;
  const stale = list.some((r) => r.staleGuideline);
  const noEmail = ready.filter((r) => !r.email);
  const Who = ({ r }: { r: (typeof list)[number] }) => (
    <div><Link className="font-semibold hover:text-brand-700 hover:underline" href={`/reports/rent-roll/tenants/${r.tenantId}`} data-testid="notice-tenant-link">{r.building}{r.unit ? ` · ${r.unit}` : ""}</Link>
      <div className="text-xs text-slate-600"><Link className="hover:text-brand-700 hover:underline" href={`/reports/rent-roll/tenants/${r.tenantId}`}>{r.names.join(" · ")}</Link>{r.email ? ` · ${r.email}` : ""}</div></div>
  );
  const Pdfs = ({ r }: { r: (typeof list)[number] }) => (
    <span className="flex flex-wrap gap-2">{r.names.map((n, i) => <a key={n} className="inline-flex items-center gap-1 text-xs text-brand-700 hover:underline" href={`/api/rent-notices/${r.id}?n=${i}`} target="_blank" rel="noreferrer" data-testid="notice-pdf"><FileText className="h-3.5 w-3.5" />{r.names.length > 1 ? n : "Notice (PDF)"}</a>)}</span>
  );
  const Rent = ({ r }: { r: (typeof list)[number] }) => (
    <span className="num">{m(r.currentCents)} → <strong>{m(r.proposedCents)}</strong><span className="ml-1 text-xs text-emerald-700">+{m(r.proposedCents - r.currentCents)} ({(r.pct * 100).toFixed(2)}%)</span>{r.edited ? <span className="ml-1 text-xs text-slate-500">changed by you</span> : null}</span>
  );
  return (
    <>
      <PortfolioTabs />
      <PageHeader title="Rent notices" subtitle="Prepared for you on the TAL's model notice, in time for each lease. You vet them, send them through Pronotif (or registered mail), and record the answers." />

      <Card className="mb-6" title="The notice agent" data-testid="notice-agent"
        action={<ActionForm action={prepareNoticesNowAction}><button className="btn-secondary btn-sm">Prepare now</button></ActionForm>}>
        <p className="text-sm text-slate-700">
          Every day it prepares the notice of each lease from {LEAD_DAYS} days before its window opens (3 to 6 months before a lease of 12 months or more ends; 1 to 2 months for a shorter one), at{" "}
          {pct ? <strong>the TAL percentage you entered: {pct}%{settings.talGuidelineYear ? ` (${settings.talGuidelineYear})` : ""}</strong> : <span className="font-semibold text-red-700">— enter this year&apos;s TAL percentage on <Link className="underline" href="/portfolio">Financing</Link></span>}
          , rounded down to the dollar. Each co-tenant gets their own notice, with the TAL&apos;s reply form attached.
        </p>
        {stale && <p className="mt-2 flex gap-2 text-sm font-semibold text-amber-800"><AlertTriangle className="h-4 w-4" />Some notices will be given next year: the TAL publishes the new percentage each January (tal.gouv.qc.ca → Pourcentages applicables). Update it on Financing before approving them; drafts you haven&apos;t changed follow automatically.</p>}
        <p className="mt-2 text-xs text-slate-500">The TAL percentage is the increase the Tribunal applies by default; a tenant can still refuse, and you can then ask the TAL to set the rent (taxes, insurance and major work can justify more). The app never sends anything: you approve each notice and send it yourself.</p>
      </Card>

      <Card className="mb-6" title="Landlord on the notices" subtitle="Printed on every notice (name, address, phone; the signatory signs for the company)." data-testid="notice-landlord">
        <div className="grid gap-4 lg:grid-cols-2">
          {companies.map((co) => (
            <ActionForm key={co.id} action={saveLandlordAction} className="grid gap-2 rounded-lg border border-slate-200 p-3">
              <input type="hidden" name="companyId" value={co.id} />
              <div className="font-semibold">{co.name}</div>
              <input name="address" className="input" defaultValue={co.address ?? ""} placeholder="Address (street, city, postal code)" aria-label={`Address of ${co.name}`} />
              <div className="grid grid-cols-2 gap-2">
                <input name="phone" className="input" defaultValue={co.phone ?? ""} placeholder="Phone" aria-label={`Phone of ${co.name}`} />
                <input name="signatory" className="input" defaultValue={co.signatory ?? ""} placeholder="Signs as (your name)" aria-label={`Signatory of ${co.name}`} />
              </div>
              <button className="btn-secondary btn-sm">Save</button>
            </ActionForm>
          ))}
        </div>
      </Card>

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="To vet" value={toVet.length} tone={toVet.length ? "warn" : "neutral"} />
        <Stat label="Ready to send" value={ready.length} tone={ready.length ? "warn" : "neutral"} />
        <Stat label="Waiting for an answer" value={sent.length} />
        <Stat label="Extra rent a month (to vet + ready)" value={m([...toVet, ...ready].reduce((a, r) => a + r.proposedCents - r.currentCents, 0))} tone="good" />
      </div>

      <Card className="mb-6" padded={false} title={`1. To vet · ${toVet.length}`} data-testid="notices-to-vet"
        action={toVet.length ? <ActionForm id="approve-form" action={approveNoticesAction}><button className="btn-primary btn-sm">Approve selected</button></ActionForm> : undefined}>
        <ul className="divide-y divide-slate-100 text-sm">
          {toVet.map((r) => (
            <li key={r.id} className={clsx("px-5 py-3", r.missedWindow && "bg-red-50")} data-notice={r.tenant}>
              <div className="flex flex-wrap items-start gap-3">
                <input type="checkbox" name="id" value={r.id} form="approve-form" defaultChecked={!r.staleGuideline} className="mt-1" aria-label={`Approve the notice for ${r.tenant}`} />
                <div className="min-w-[14rem] flex-1"><Who r={r} /></div>
                <div className="min-w-[14rem]"><Rent r={r} /><div className="text-xs text-slate-500">renewal {fmt(r.renewalStart)} – {fmt(r.renewalEnd)}</div></div>
                <div className="min-w-[12rem] text-xs">{r.window ? <>Send between {fmt(r.window.opens)} and <strong>{fmt(r.window.closes)}</strong></> : "—"}
                  <div className={clsx(r.missedWindow ? "font-semibold text-red-700" : r.daysToClose !== null && r.daysToClose < 21 ? "font-semibold text-amber-700" : "text-slate-500")}>{r.missedWindow ? "Window missed: the lease renews at the same rent" : r.daysToClose !== null ? `${r.daysToClose} days left` : ""}</div></div>
                <Pdfs r={r} />
              </div>
              {r.staleGuideline && <p className="ml-7 mt-1 text-xs font-semibold text-amber-800">Uses the {settings.talGuidelineYear} percentage; this notice goes out in {r.window?.opens.slice(0, 4)}.</p>}
              {!r.landlordReady && <p className="ml-7 mt-1 text-xs font-semibold text-red-700">Add {r.company}&apos;s address and phone above: they&apos;re printed on the notice.</p>}
              <details className="ml-7 mt-1"><summary className="cursor-pointer text-xs text-brand-700">Change the amount or add another change</summary>
                <ActionForm action={updateNoticeAction} className="mt-2 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="id" value={r.id} />
                  <div><label className="label" htmlFor={`p-${r.id}`}>New rent</label><input id={`p-${r.id}`} name="proposed" className="input w-32" defaultValue={(r.proposedCents / 100).toFixed(2)} /></div>
                  <div className="min-w-[16rem] flex-1"><label className="label" htmlFor={`o-${r.id}`}>Other change (optional)</label><input id={`o-${r.id}`} name="otherChanges" className="input" placeholder="e.g. parking: +$50 a month" /></div>
                  <button className="btn-secondary btn-sm">Save</button>
                </ActionForm>
                <ActionForm action={withdrawNoticeAction} className="mt-1"><input type="hidden" name="id" value={r.id} /><button className="btn-ghost btn-sm text-red-700">No increase for this lease</button></ActionForm>
              </details>
            </li>
          ))}
          {!toVet.length && <li className="px-5 py-4 text-slate-500">Nothing to vet. The agent prepares notices {LEAD_DAYS} days before each window opens.</li>}
        </ul>
      </Card>

      <Card className="mb-6" padded={false} title={`2. Ready to send · ${ready.length}`} data-testid="notices-ready"
        action={ready.length ? <a className="btn-primary btn-sm" href="/api/rent-notices/pack" data-testid="notice-pack"><Download className="h-4 w-4" /> Download for Pronotif (ZIP)</a> : undefined}>
        {ready.length > 0 && (
          <div className="border-b border-slate-100 px-5 py-3 text-sm text-slate-700">
            <p>The ZIP has one PDF per tenant and <strong>destinataires.csv</strong> (name, email, phone, dwelling, file). In Pronotif, send each PDF to its tenant&apos;s email as a lease modification notice (“Modifications au bail”); keep Pronotif&apos;s proof of receipt. Then record them as sent below.</p>
            {noEmail.length > 0 && <p className="mt-1 font-semibold text-amber-800">No email on file for {noEmail.map((r) => r.tenant).join(", ")}: add it on their page, or send those by registered mail.</p>}
          </div>
        )}
        <ul className="divide-y divide-slate-100 text-sm">
          {ready.map((r) => (
            <li key={r.id} className="flex flex-wrap items-start gap-3 px-5 py-3" data-notice={r.tenant}>
              <input type="checkbox" name="id" value={r.id} form="sent-form" defaultChecked className="mt-1" aria-label={`Sent: ${r.tenant}`} />
              <div className="min-w-[14rem] flex-1"><Who r={r} /></div>
              <div className="min-w-[14rem]"><Rent r={r} /></div>
              <div className="text-xs">Must reach the tenant by <strong>{fmt(r.window?.closes ?? null)}</strong></div>
              <Pdfs r={r} />
            </li>
          ))}
          {!ready.length && <li className="px-5 py-4 text-slate-500">No approved notice waiting to be sent.</li>}
        </ul>
        {ready.length > 0 && (
          <ActionForm id="sent-form" action={markNoticesSentAction} className="flex flex-wrap items-end gap-2 border-t border-slate-100 px-5 py-3">
            <div><label className="label" htmlFor="sentAt">Sent on</label><input id="sentAt" name="sentAt" type="date" className="input" defaultValue={today} /></div>
            <div><label className="label" htmlFor="via">How</label><select id="via" name="via" className="input"><option>Pronotif</option><option>Registered mail</option><option>In hand (signed acknowledgement)</option><option>Bailiff</option></select></div>
            <div><label className="label" htmlFor="proof">Proof / tracking no.</label><input id="proof" name="proof" className="input w-48" /></div>
            <button className="btn-primary btn-sm">Record the selected as sent</button>
          </ActionForm>
        )}
      </Card>

      <Card className="mb-6" padded={false} title={`3. Waiting for the tenant's answer · ${sent.length}`} subtitle="A tenant has one month from receiving the notice to answer. No answer means they accept." data-testid="notices-sent">
        <ul className="divide-y divide-slate-100 text-sm">
          {sent.map((r) => (
            <li key={r.id} className="flex flex-wrap items-end gap-3 px-5 py-3" data-notice={r.tenant}>
              <div className="min-w-[14rem] flex-1"><Who r={r} /><div className="text-xs text-slate-500">Sent {fmt(r.sentAt)}{r.sentVia ? ` by ${r.sentVia}` : ""}{r.proofRef ? ` · ${r.proofRef}` : ""}</div></div>
              <div className="min-w-[12rem]"><Rent r={r} /></div>
              <div className={clsx("text-xs", r.answerBy && r.answerBy < today ? "font-semibold text-emerald-700" : "text-slate-600")}>{r.answerBy && r.answerBy < today ? `No answer by ${fmt(r.answerBy)}: accepted` : `Answer by ${fmt(r.answerBy)}`}</div>
              <ActionForm action={recordNoticeAnswerAction} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="id" value={r.id} />
                <select name="response" className="input" aria-label="Answer" defaultValue={r.answerBy && r.answerBy < today ? "ACCEPTED" : ""}><option value="">Their answer…</option><option value="ACCEPTED">Accepted</option><option value="REFUSED">Refused</option><option value="LEAVING">Leaving</option></select>
                <input name="responseAt" type="date" className="input" aria-label="Received on" defaultValue={today} />
                <button className="btn-secondary btn-sm">Record</button>
              </ActionForm>
            </li>
          ))}
          {!sent.length && <li className="px-5 py-4 text-slate-500">None.</li>}
        </ul>
      </Card>

      <Card padded={false} title={`4. Answered · ${answered.length}`} data-testid="notices-answered">
        <ul className="divide-y divide-slate-100 text-sm">
          {answered.map((r) => (
            <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-3 px-5 py-2" data-notice={r.tenant}>
              <Who r={r} /><Rent r={r} />
              <span className={clsx("text-xs font-semibold", r.response === "REFUSED" ? "text-red-700" : r.response === "LEAVING" ? "text-amber-700" : "text-emerald-700")}>
                {ANSWER[r.response] ?? r.response}{r.responseAt ? ` on ${fmt(r.responseAt)}` : ""}{r.talBy ? ` · apply to the TAL by ${fmt(r.talBy)}` : ""}
              </span>
            </li>
          ))}
          {!answered.length && <li className="px-5 py-4 text-slate-500">None yet.</li>}
        </ul>
      </Card>
    </>
  );
}
