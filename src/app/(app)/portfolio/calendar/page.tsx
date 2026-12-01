import Link from "next/link";
import clsx from "clsx";
import { requireUser } from "@/lib/auth";
import { Card, PageHeader } from "@/components/ui";
import { PortfolioTabs } from "@/components/Nav";
import { ActionForm } from "@/components/ActionForm";
import { buildingsInScope, loadCalendar, type CalendarKind } from "@/lib/services/portfolio";
import { prisma } from "@/lib/db";
import { formatMoney } from "@/lib/engine/money";
import { deleteFixedDateAction, saveFixedDateAction } from "@/app/portfolio-actions";

export const metadata = { title: "Calendar" };

const KIND: Record<CalendarKind, { label: string; cls: string }> = {
  MUNICIPAL_TAX: { label: "Municipal tax", cls: "bg-indigo-100 text-indigo-800" }, SCHOOL_TAX: { label: "School tax", cls: "bg-indigo-100 text-indigo-800" },
  INSURANCE: { label: "Insurance", cls: "bg-sky-100 text-sky-800" }, RATE_RESET: { label: "Rate reset", cls: "bg-violet-100 text-violet-800" },
  MORTGAGE_RENEWAL: { label: "Mortgage", cls: "bg-violet-100 text-violet-800" }, RENT_NOTICE: { label: "Rent notice", cls: "bg-amber-100 text-amber-900" },
  TAL_HEARING: { label: "TAL hearing", cls: "bg-red-100 text-red-800" }, TAL_SETTLEMENT: { label: "Settlement due", cls: "bg-red-100 text-red-800" },
  WORK_ORDER: { label: "Work order", cls: "bg-amber-50 text-amber-800" }, BILL: { label: "Bill due", cls: "bg-rose-50 text-rose-800" },
  CAPEX: { label: "Capex", cls: "bg-slate-100 text-slate-700" }, LEASE_END: { label: "Lease", cls: "bg-slate-100 text-slate-700" }, OTHER: { label: "Other", cls: "bg-slate-100 text-slate-700" },
};
const monthName = (iso: string) => new Date(`${iso.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-CA", { month: "long", year: "numeric", timeZone: "UTC" });
const dayOf = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-CA", { weekday: "short", day: "numeric", timeZone: "UTC" });

export default async function CalendarPage() {
  const user = await requireUser();
  const c = user.baseCurrency;
  const [items, buildings, fixed] = await Promise.all([
    loadCalendar(user, 12), buildingsInScope(user.id),
    prisma.fixedDate.findMany({ where: { userId: user.id }, orderBy: [{ kind: "asc" }, { date: "asc" }], include: { building: { select: { name: true } } } }),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const late = items.filter((i) => i.overdue && i.date < today);
  const coming = items.filter((i) => !(i.overdue && i.date < today));
  const months = [...new Set(coming.map((i) => i.date.slice(0, 7)))];
  const Item = ({ i, full }: { i: (typeof items)[number]; full?: boolean }) => (
    <li className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2" data-kind={i.kind}>
      <span className={clsx("shrink-0 text-sm text-slate-500", full ? "w-28" : "w-20")}>{full ? new Date(`${i.date}T00:00:00Z`).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : dayOf(i.date)}</span>
      <span className={clsx("rounded-full px-2 py-0.5 text-xs font-semibold", KIND[i.kind].cls)}>{KIND[i.kind].label}</span>
      <span className="flex-1 text-sm">{i.href ? <Link href={i.href} className="hover:text-brand-700">{i.title}</Link> : i.title}{i.building ? <span className="text-slate-500"> · {i.building}</span> : null}</span>
      {i.amountCents ? <span className="num text-sm font-semibold">{i.kind === "RENT_NOTICE" ? `+${formatMoney(i.amountCents, c)}/mo` : formatMoney(i.amountCents, c)}</span> : null}
    </li>
  );
  return (
    <>
      <PortfolioTabs />
      <PageHeader title="Calendar" subtitle="The next 12 months: taxes, insurance, rate resets and renewals, rent notice deadlines, TAL hearings and settlements, planned work." />
      {late.length > 0 && (
        <Card className="mb-6 border-red-200" title={<span className="text-red-800">Past due</span>} data-testid="calendar-late">
          <ul className="divide-y divide-slate-100">{late.map((i, k) => <Item key={k} i={i} full />)}</ul>
        </Card>
      )}
      <Card className="mb-6" data-testid="calendar">
        {months.length ? months.map((mo) => (
          <section key={mo} className="mb-4 last:mb-0">
            <h3 className="mb-1 text-sm font-semibold uppercase tracking-wide text-slate-500">{monthName(mo)}</h3>
            <ul className="divide-y divide-slate-100">{coming.filter((i) => i.date.startsWith(mo)).map((i, k) => <Item key={k} i={i} />)}</ul>
          </section>
        )) : <p className="text-sm text-slate-500">Nothing coming up. Add your tax installments, insurance renewals and rate resets below.</p>}
      </Card>
      <Card title="Fixed dates" subtitle="Dates that come back every year (or once). Mortgage renewals, rent notices, TAL dates and planned work are added for you from the other pages." data-testid="fixed-dates">
        {fixed.length > 0 && (
          <ul className="mb-4 divide-y divide-slate-100 text-sm">
            {fixed.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span><span className={clsx("mr-2 rounded-full px-2 py-0.5 text-xs font-semibold", KIND[f.kind as CalendarKind]?.cls)}>{KIND[f.kind as CalendarKind]?.label ?? f.kind}</span>{f.title}{f.building ? <span className="text-slate-500"> · {f.building.name}</span> : null}
                  <span className="text-slate-500"> · {f.date.toISOString().slice(0, 10)}{f.repeatsYearly ? ", every year" : ""}</span>{f.amountCents ? <strong> · {formatMoney(f.amountCents, c)}</strong> : null}</span>
                <ActionForm action={deleteFixedDateAction}><input type="hidden" name="id" value={f.id} /><button className="btn-ghost btn-sm text-red-700">Remove</button></ActionForm>
              </li>
            ))}
          </ul>
        )}
        <ActionForm action={saveFixedDateAction} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6 lg:items-end" resetOnSuccess>
          <div><label className="label" htmlFor="kind">Type</label>
            <select id="kind" name="kind" className="input"><option value="MUNICIPAL_TAX">Municipal tax</option><option value="SCHOOL_TAX">School tax</option><option value="INSURANCE">Insurance renewal</option><option value="RATE_RESET">Rate reset (e.g. Desjardins)</option><option value="OTHER">Other</option></select></div>
          <div className="lg:col-span-2"><label className="label" htmlFor="title">What</label><input id="title" name="title" className="input" placeholder="e.g. Municipal taxes, 1st installment" /></div>
          <div><label className="label" htmlFor="buildingId">Building</label><select id="buildingId" name="buildingId" className="input"><option value="">All / none</option>{buildings.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
          <div><label className="label" htmlFor="date">Date</label><input id="date" name="date" type="date" className="input" /></div>
          <div><label className="label" htmlFor="amount">Amount</label><input id="amount" name="amount" className="input" /></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="yearly" defaultChecked /> Every year</label>
          <button className="btn-primary lg:col-start-6">Add</button>
        </ActionForm>
      </Card>
    </>
  );
}
