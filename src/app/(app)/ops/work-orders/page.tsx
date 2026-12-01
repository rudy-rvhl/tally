import Link from "next/link";
import clsx from "clsx";
import { Phone } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { Card, PageHeader, Stat } from "@/components/ui";
import { OpsTabs } from "@/components/Nav";
import { ActionForm } from "@/components/ActionForm";
import { listWorkOrders } from "@/lib/services/ops";
import { formatMoney } from "@/lib/engine/money";
import { WO_CATEGORY, WO_PRIORITY, WO_STATUS, woLabel } from "@/lib/engine/ops";
import { checkWebsiteNowAction, deleteWorkOrderAction, saveWorkOrderAction, setWebsiteIntakeAction, setWorkOrderStatusAction } from "@/app/ops-actions";
import { intakeConfigured, intakeInbox } from "@/lib/services/intake";

export const metadata = { title: "Work orders" };

const fmt = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");
const PRIORITY_CLS: Record<string, string> = { URGENT: "bg-red-100 text-red-800", HIGH: "bg-amber-100 text-amber-900", NORMAL: "bg-slate-100 text-slate-700", LOW: "bg-slate-50 text-slate-500" };
const STATUS_CLS: Record<string, string> = { NEW: "bg-sky-100 text-sky-800", SCHEDULED: "bg-violet-100 text-violet-800", IN_PROGRESS: "bg-amber-100 text-amber-900", WAITING: "bg-slate-100 text-slate-700", DONE: "bg-emerald-100 text-emerald-800", CANCELLED: "bg-slate-100 text-slate-400" };

type Lists = { buildings: { id: string; name: string }[]; tenants: { id: string; label: string }[]; contacts: { id: string; label: string }[]; invoices: { id: string; label: string }[] };
type Row = Awaited<ReturnType<typeof listWorkOrders>>["rows"][number];

function WorkOrderForm({ l, w, preset }: { l: Lists; w?: Row; preset?: { tenantId?: string } }) {
  const k = w?.id ?? "new";
  const cents = (v: number | null | undefined) => (v !== null && v !== undefined ? (v / 100).toFixed(2) : "");
  return (
    <ActionForm action={saveWorkOrderAction} className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end" resetOnSuccess={!w}>
      {w && <input type="hidden" name="id" value={w.id} />}
      <div className="lg:col-span-2"><label className="label" htmlFor={`t-${k}`}>What needs doing</label><input id={`t-${k}`} name="title" className="input" defaultValue={w?.title ?? ""} placeholder="e.g. Leaking tap in the kitchen" /></div>
      <div><label className="label" htmlFor={`c-${k}`}>Type</label><select id={`c-${k}`} name="category" className="input" defaultValue={w?.category ?? "OTHER"}>{Object.entries(WO_CATEGORY).map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></div>
      <div><label className="label" htmlFor={`p-${k}`}>Priority</label><select id={`p-${k}`} name="priority" className="input" defaultValue={w?.priority ?? "NORMAL"}>{Object.entries(WO_PRIORITY).map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></div>
      <div><label className="label" htmlFor={`tn-${k}`}>Tenant (optional)</label><select id={`tn-${k}`} name="tenantId" className="input" defaultValue={w?.tenantId ?? preset?.tenantId ?? ""}><option value="">—</option>{l.tenants.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></div>
      <div><label className="label" htmlFor={`b-${k}`}>Building</label><select id={`b-${k}`} name="buildingId" className="input" defaultValue={w?.buildingId ?? ""}><option value="">From the tenant / none</option>{l.buildings.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
      <div><label className="label" htmlFor={`u-${k}`}>Unit</label><input id={`u-${k}`} name="unit" className="input" defaultValue={w?.unit ?? ""} placeholder="or common area" /></div>
      <div><label className="label" htmlFor={`co-${k}`}>Contractor</label><select id={`co-${k}`} name="contactId" className="input" defaultValue={w?.contactId ?? ""}><option value="">Not assigned</option>{l.contacts.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></div>
      <div><label className="label" htmlFor={`r-${k}`}>Reported</label><input id={`r-${k}`} name="reportedAt" type="date" className="input" defaultValue={w?.reportedAt ?? ""} /></div>
      <div><label className="label" htmlFor={`s-${k}`}>Scheduled for</label><input id={`s-${k}`} name="scheduledFor" type="date" className="input" defaultValue={w?.scheduledFor ?? ""} /></div>
      <div><label className="label" htmlFor={`e-${k}`}>Estimate</label><input id={`e-${k}`} name="estimate" className="input" defaultValue={cents(w?.estimateCents)} /></div>
      <div><label className="label" htmlFor={`st-${k}`}>Status</label><select id={`st-${k}`} name="status" className="input" defaultValue={w?.status ?? "NEW"}>{Object.entries(WO_STATUS).map(([v, x]) => <option key={v} value={v}>{x.label}</option>)}</select></div>
      {w && <>
        <div><label className="label" htmlFor={`cost-${k}`}>Actual cost</label><input id={`cost-${k}`} name="cost" className="input" defaultValue={cents(w.costCents)} /></div>
        <div><label className="label" htmlFor={`d-${k}`}>Done on</label><input id={`d-${k}`} name="completedAt" type="date" className="input" defaultValue={w.completedAt ?? ""} /></div>
        <div className="lg:col-span-2"><label className="label" htmlFor={`i-${k}`}>Contractor&apos;s invoice</label><select id={`i-${k}`} name="invoiceId" className="input" defaultValue={w.invoiceId ?? ""}><option value="">Not linked</option>{l.invoices.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></div>
      </>}
      <div className="lg:col-span-3"><label className="label" htmlFor={`n-${k}`}>Details / notes</label><input id={`n-${k}`} name="description" className="input" defaultValue={w?.description ?? ""} /></div>
      <button className="btn-primary">{w ? "Save" : "Create work order"}</button>
    </ActionForm>
  );
}

export default async function WorkOrdersPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  const c = user.baseCurrency;
  const m = (v: number | null | undefined) => (v === null || v === undefined ? "—" : formatMoney(v, c));
  const sp = await searchParams;
  const show = sp.show === "all" ? "all" : "open";
  const { rows, buildings, stats } = await listWorkOrders(user, { show, building: sp.building || undefined });
  const intake = await prisma.portfolioSettings.findUnique({ where: { userId: user.id }, select: { websiteIntake: true, websiteLastPullAt: true, websiteLastError: true } });
  const connected = intakeConfigured();
  const [tenants, contacts, invoices] = await Promise.all([
    prisma.tenant.findMany({ where: { userId: user.id, status: "ACTIVE", buildingId: { in: buildings.map((b) => b.id) } }, select: { id: true, name: true, unit: true, building: { select: { name: true } } }, orderBy: [{ buildingId: "asc" }, { unit: "asc" }] }),
    prisma.contact.findMany({ where: { userId: user.id }, select: { id: true, name: true, company: true, trade: true }, orderBy: { name: "asc" } }),
    prisma.supplierInvoice.findMany({ where: { userId: user.id }, select: { id: true, supplier: true, invoiceNo: true, invoiceDate: true, totalCents: true }, orderBy: { invoiceDate: "desc" }, take: 100 }),
  ]);
  const l: Lists = {
    buildings, tenants: tenants.map((t) => ({ id: t.id, label: `${t.building?.name ?? ""} ${t.unit ?? ""} · ${t.name}` })),
    contacts: contacts.map((x) => ({ id: x.id, label: `${x.name}${x.company ? ` (${x.company})` : ""}${x.trade ? ` · ${x.trade}` : ""}` })),
    invoices: invoices.map((i) => ({ id: i.id, label: `${i.supplier} · no. ${i.invoiceNo ?? "?"} · ${i.invoiceDate.toISOString().slice(0, 10)} · ${formatMoney(i.totalCents, c)}` })),
  };
  return (
    <>
      <OpsTabs />
      <PageHeader title="Work orders" subtitle="Every repair from the tenant's call to the contractor's invoice." />
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Open" value={stats.open} />
        <Stat label="Urgent" value={stats.urgent} tone={stats.urgent ? "bad" : "good"} />
        <Stat label="Average days to fix" value={stats.avgDaysToClose ?? "—"} hint="work done this year" />
        <Stat label="Spent on repairs this year" value={m(stats.spentThisYear.reduce((a, [, v]) => a + v, 0))} hint={stats.spentThisYear.slice(0, 2).map(([b, v]) => `${b} ${m(v)}`).join(" · ")} />
      </div>

      <Card className="mb-6" title="Requests from your website" data-testid="wo-website"
        subtitle={connected ? `Read from ${intakeInbox()}, where the website sends them. Each one becomes a work order here, with the tenant's contact, access times and photos.` : undefined}>
        {!connected ? (
          <p className="text-sm text-slate-600">Not connected yet. In the LedgerIQ folder on this computer, run <code className="rounded bg-slate-100 px-1">npm run connect-website</code> and enter the Gmail app password of the website&apos;s inbox ({intakeInbox()}), then restart LedgerIQ. The website itself isn&apos;t changed.</p>
        ) : (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <ActionForm action={setWebsiteIntakeAction}><input type="hidden" name="on" value={intake?.websiteIntake ? "0" : "1"} />
              <button className={intake?.websiteIntake ? "btn-secondary btn-sm" : "btn-primary btn-sm"}>{intake?.websiteIntake ? "Stop receiving them in this account" : "Receive the website's requests in this account"}</button></ActionForm>
            {intake?.websiteIntake && <ActionForm action={checkWebsiteNowAction}><button className="btn-secondary btn-sm">Check the website now</button></ActionForm>}
            <span className="text-slate-500" data-testid="wo-website-status">{intake?.websiteIntake ? `On · checked every 5 minutes${intake.websiteLastPullAt ? ` · last ${intake.websiteLastPullAt.toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" })}` : ""}` : "Off for this account"}</span>
            {intake?.websiteLastError && <span className="text-red-700">{intake.websiteLastError}</span>}
          </div>
        )}
      </Card>

      <Card className="mb-6" title="New work order" data-testid="wo-new">
        {!contacts.length && <p className="mb-2 text-sm text-slate-500">Tip: add your contractors under <Link className="text-brand-700 underline" href="/ops/contacts">Contacts</Link> to assign them here.</p>}
        <WorkOrderForm l={l} preset={{ tenantId: sp.tenant }} />
      </Card>

      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <Link className={clsx("rounded-full px-3 py-1", show === "open" ? "bg-slate-900 text-white" : "bg-slate-100")} href="/ops/work-orders">Open</Link>
        <Link className={clsx("rounded-full px-3 py-1", show === "all" ? "bg-slate-900 text-white" : "bg-slate-100")} href="/ops/work-orders?show=all">All</Link>
      </div>
      <Card padded={false} data-testid="wo-list">
        <ul className="divide-y divide-slate-100">
          {rows.map((w) => (
            <li key={w.id} id={`wo-${w.number}`} className="px-5 py-3" data-number={w.number} data-status={w.status}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-medium"><span className="text-slate-500">{woLabel(w.number)}</span> {w.title}</div>
                  <div className="text-sm text-slate-600">{w.building?.name ?? "No building"}{w.unit ? ` · ${w.unit}` : ""} · {WO_CATEGORY[w.category as keyof typeof WO_CATEGORY] ?? w.category} · reported {fmt(w.reportedAt)}{w.open ? ` · ${w.days} day${w.days === 1 ? "" : "s"} open` : w.completedAt ? ` · done ${fmt(w.completedAt)}` : ""}</div>
                  {w.source === "WEBSITE" && (
                    <div className="mt-1 rounded-lg bg-sky-50 px-2 py-1 text-xs text-sky-900" data-testid="wo-from-website">
                      <strong>From the website</strong>{w.externalRef ? ` · ${w.externalRef}` : ""} · {w.reporterName}{w.reporterPhone ? <> · <a className="underline" href={`tel:${w.reporterPhone.replace(/[^\d+]/g, "")}`}>{w.reporterPhone}</a></> : null}{w.reporterEmail ? <> · <a className="underline" href={`mailto:${w.reporterEmail}`}>{w.reporterEmail}</a></> : null}
                      {w.permissionToEnter !== null && <> · {w.permissionToEnter ? "may enter if absent" : "tenant must be present"}</>}{w.accessTimes ? ` · ${w.accessTimes}` : ""}
                      {w.description && <div className="mt-0.5 whitespace-pre-wrap text-slate-700">{w.description}</div>}
                      {w.files.length > 0 && <div className="mt-1 flex flex-wrap gap-2">{w.files.map((f) => <a key={f.id} className="underline" href={`/api/work-orders/files/${f.id}`} target="_blank" rel="noreferrer">{f.mimeType.startsWith("image/") ? "📷 " : ""}{f.fileName}</a>)}</div>}
                    </div>
                  )}
                  <div className="mt-0.5 flex flex-wrap gap-x-4 text-xs text-slate-500">
                    {w.tenant && <span>Tenant: <Link className="hover:text-brand-700" href={`/reports/rent-roll/tenants/${w.tenant.id}`}>{w.tenant.name}</Link>{w.tenant.phone ? <> · <Phone className="inline h-3 w-3" /> {w.tenant.phone}</> : null}</span>}
                    {w.contact ? <span>Contractor: {w.contact.name}{w.contact.phone ? <> · <Phone className="inline h-3 w-3" /> {w.contact.phone}</> : null}</span> : <span className="text-amber-700">No contractor yet</span>}
                    {w.scheduledFor && <span>Scheduled {fmt(w.scheduledFor)}</span>}
                    {w.estimateCents !== null && <span>Estimate {m(w.estimateCents)}</span>}
                    {w.invoice ? <span>Invoice: <Link className="text-brand-700 hover:underline" href="/reports/suppliers">{w.invoice.supplier} no. {w.invoice.invoiceNo ?? "?"} · {m(w.invoice.totalCents)}</Link></span> : w.costCents !== null ? <span>Cost {m(w.costCents)}</span> : null}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <span className={clsx("rounded-full px-2 py-0.5 text-xs font-semibold", PRIORITY_CLS[w.priority])}>{WO_PRIORITY[w.priority as keyof typeof WO_PRIORITY]?.split(" (")[0]}</span>
                  <span className={clsx("rounded-full px-2 py-0.5 text-xs font-semibold", STATUS_CLS[w.status])} data-testid="wo-status">{WO_STATUS[w.status as keyof typeof WO_STATUS]?.label}</span>
                </div>
              </div>
              {w.open && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {(["SCHEDULED", "IN_PROGRESS", "WAITING", "DONE"] as const).filter((s) => s !== w.status).map((s) => (
                    <ActionForm key={s} action={setWorkOrderStatusAction}><input type="hidden" name="id" value={w.id} /><input type="hidden" name="status" value={s} />
                      <button className={clsx("btn-sm", s === "DONE" ? "btn-primary" : "btn-secondary")}>{s === "DONE" ? "Mark done" : WO_STATUS[s].label.split(" (")[0]}</button></ActionForm>
                  ))}
                </div>
              )}
              <details className="mt-1"><summary className="cursor-pointer text-xs text-brand-700">Edit{w.status === "DONE" && !w.invoiceId ? " · link the contractor's invoice" : ""}</summary>
                <WorkOrderForm l={l} w={w} />
                <ActionForm action={deleteWorkOrderAction} className="mt-1"><input type="hidden" name="id" value={w.id} /><button className="btn-ghost btn-sm text-red-700">Remove</button></ActionForm>
              </details>
            </li>
          ))}
          {!rows.length && <li className="px-5 py-4 text-sm text-slate-500">{show === "open" ? "No open work order." : "No work order yet."}</li>}
        </ul>
      </Card>
    </>
  );
}
