import Link from "next/link";
import clsx from "clsx";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { Card, PageHeader, Stat } from "@/components/ui";
import { OpsTabs } from "@/components/Nav";
import { ActionForm } from "@/components/ActionForm";
import { loadToday } from "@/lib/services/ops";
import { formatMoney } from "@/lib/engine/money";
import { WO_PRIORITY, WO_STATUS, woLabel } from "@/lib/engine/ops";
import { saveTaskAction, toggleTaskAction } from "@/app/ops-actions";

export const metadata = { title: "Today" };

const fmt = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" }) : "");

export default async function TodayPage() {
  const user = await requireUser();
  const c = user.baseCurrency;
  const m = (v: number) => formatMoney(v, c);
  const d = await loadToday(user);
  const long = new Date(`${d.today}T12:00:00Z`).toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  const nothing = !d.tasks.length && !d.workOrders.length && !d.bills.length && !d.rentLate.length && !d.calendar.length && !d.notices.length;
  return (
    <>
      <OpsTabs />
      <PageHeader title="Today" subtitle={`${long}. What needs you, from every part of the app.`} />
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-5" data-testid="today-stats">
        <Stat label="Bills overdue" value={m(d.billTotals.overdue)} tone={d.billTotals.overdue ? "bad" : "good"} href="/ops/bills" />
        <Stat label="Bills due this week" value={m(d.billTotals.thisWeek)} tone={d.billTotals.thisWeek ? "warn" : "neutral"} href="/ops/bills" />
        <Stat label="Rent late this month" value={m(d.rentOwedCents)} tone={d.rentOwedCents ? "bad" : "good"} href="/reports/rent-roll" />
        <Stat label="Open work orders" value={`${d.workStats.open}${d.workStats.urgent ? ` (${d.workStats.urgent} urgent)` : ""}`} tone={d.workStats.urgent ? "bad" : "neutral"} href="/ops/work-orders" />
        <Stat label="Transactions to review" value={d.reviewCount} tone={d.reviewCount ? "warn" : "good"} href="/review" />
      </div>
      {nothing && <p className="mb-6 flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-emerald-800"><CheckCircle2 className="h-5 w-5" /> Nothing urgent today.</p>}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Your tasks" data-testid="today-tasks" action={<Link className="text-sm text-brand-700 hover:underline" href="/ops/tasks">All tasks</Link>}>
          <ul className="divide-y divide-slate-100 text-sm">
            {[...d.tasks, ...d.tasksLater].map((t) => (
              <li key={t.id} className="flex items-center gap-2 py-1.5" data-bucket={t.bucket ?? ""}>
                <ActionForm action={toggleTaskAction}><input type="hidden" name="id" value={t.id} /><button className="h-4 w-4 rounded border border-slate-400 hover:bg-emerald-100" aria-label={`Done: ${t.title}`} /></ActionForm>
                <span className="flex-1">{t.title}{t.building ? <span className="text-slate-500"> · {t.building.name}</span> : null}</span>
                {t.dueDate && <span className={clsx("text-xs", t.bucket === "OVERDUE" ? "font-semibold text-red-700" : t.bucket === "TODAY" ? "font-semibold text-amber-700" : "text-slate-500")}>{t.bucket === "OVERDUE" ? `late · ${fmt(t.dueDate)}` : t.bucket === "TODAY" ? "today" : fmt(t.dueDate)}</span>}
              </li>
            ))}
          </ul>
          <ActionForm action={saveTaskAction} className="mt-3 flex gap-2" resetOnSuccess>
            <input name="title" className="input flex-1" placeholder="Add a task…" aria-label="New task" />
            <input name="dueDate" type="date" className="input w-40" aria-label="Due" defaultValue={d.today} />
            <button className="btn-secondary">Add</button>
          </ActionForm>
        </Card>

        <Card title="Work orders" data-testid="today-work" action={<Link className="text-sm text-brand-700 hover:underline" href="/ops/work-orders">New / all</Link>}>
          {d.workOrders.length ? (
            <ul className="divide-y divide-slate-100 text-sm">
              {d.workOrders.map((w) => (
                <li key={w.id} className="py-1.5"><Link href={`/ops/work-orders#wo-${w.number}`} className="flex flex-wrap justify-between gap-2 hover:text-brand-700">
                  <span><strong>{woLabel(w.number)}</strong> {w.title}<span className="text-slate-500"> · {w.building?.name ?? ""} {w.unit ?? ""}</span></span>
                  <span className={clsx("text-xs font-semibold", w.priority === "URGENT" ? "text-red-700" : w.priority === "HIGH" ? "text-amber-700" : "text-slate-500")}>{WO_PRIORITY[w.priority as keyof typeof WO_PRIORITY]?.split(" (")[0]} · {WO_STATUS[w.status as keyof typeof WO_STATUS]?.label} · {w.days} d</span>
                </Link></li>
              ))}
            </ul>
          ) : <p className="text-sm text-slate-500">No urgent or new work order.</p>}
        </Card>

        <Card title="Bills to pay" data-testid="today-bills" action={<Link className="text-sm text-brand-700 hover:underline" href="/ops/bills">All bills</Link>}>
          {d.bills.length ? (
            <ul className="divide-y divide-slate-100 text-sm">
              {d.bills.map((b) => (
                <li key={b.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                  <span>{b.supplier}{b.invoiceNo ? ` · no. ${b.invoiceNo}` : ""}{b.building ? <span className="text-slate-500"> · {b.building}</span> : null}</span>
                  <span><span className={clsx("mr-2 text-xs", b.bucket === "OVERDUE" ? "font-semibold text-red-700" : "text-amber-700")}>{b.bucket === "OVERDUE" ? `overdue since ${fmt(b.due)}` : b.bucket === "TODAY" ? "due today" : `due ${fmt(b.due)}`}</span><strong className="num">{m(b.totalCents)}</strong></span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-slate-500">Nothing due this week.</p>}
        </Card>

        <Card title="Rent late this month" subtitle="Not in 5 days after it was due." data-testid="today-rent" action={<Link className="text-sm text-brand-700 hover:underline" href="/reports/rent-roll">Rent roll</Link>}>
          {d.rentLate.length ? (
            <ul className="divide-y divide-slate-100 text-sm">
              {d.rentLate.slice(0, 12).map((r) => (
                <li key={r.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                  <Link className="hover:text-brand-700" href={`/reports/rent-roll/tenants/${r.id}`}>{r.name}<span className="text-slate-500"> · {r.building ?? ""} {r.unit ?? ""}</span></Link>
                  <span className="num font-semibold text-red-700">{m(r.dueCents - r.paidCents)}{r.paidCents ? <span className="ml-1 text-xs font-normal text-slate-500">of {m(r.dueCents)}</span> : null}</span>
                </li>
              ))}
              {d.rentLate.length > 12 && <li className="py-1.5 text-slate-500">…and {d.rentLate.length - 12} more</li>}
            </ul>
          ) : <p className="text-sm text-emerald-700">No rent is late.</p>}
        </Card>

        <Card title="Next 14 days" data-testid="today-calendar" action={<Link className="text-sm text-brand-700 hover:underline" href="/portfolio/calendar">Calendar</Link>}>
          {d.calendar.length ? (
            <ul className="divide-y divide-slate-100 text-sm">
              {d.calendar.map((i, k) => (
                <li key={k} className="flex flex-wrap gap-2 py-1.5">
                  <span className={clsx("w-16 shrink-0", i.overdue && i.date < d.today ? "font-semibold text-red-700" : "text-slate-500")}>{fmt(i.date)}</span>
                  <span className="flex-1">{i.href ? <Link className="hover:text-brand-700" href={i.href}>{i.title}</Link> : i.title}</span>
                  {i.amountCents ? <span className="num">{m(i.amountCents)}</span> : null}
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-slate-500">Nothing in the next two weeks.</p>}
        </Card>

        <Card title="Also worth a look" data-testid="today-other">
          <ul className="space-y-2 text-sm">
            {d.notices.length > 0 && <li className="flex gap-2"><AlertTriangle className="h-4 w-4 text-amber-600" /><Link className="hover:text-brand-700" href="/portfolio/units"><strong>{d.notices.length}</strong> rent increase notice{d.notices.length === 1 ? "" : "s"} to send now (window open)</Link></li>}
            {d.vacant.length > 0 && <li className="flex gap-2"><AlertTriangle className="h-4 w-4 text-red-600" /><Link className="hover:text-brand-700" href="/portfolio/units"><strong>{d.vacant.length}</strong> empty unit{d.vacant.length === 1 ? "" : "s"}{d.lostCents ? `, ${m(d.lostCents)} of rent lost so far` : ""}</Link></li>}
            {d.talOpen > 0 && <li className="flex gap-2"><AlertTriangle className="h-4 w-4 text-amber-600" /><Link className="hover:text-brand-700" href="/portfolio/tal"><strong>{d.talOpen}</strong> open TAL file{d.talOpen === 1 ? "" : "s"}</Link></li>}
            {d.reviewCount > 0 && <li className="flex gap-2"><AlertTriangle className="h-4 w-4 text-amber-600" /><Link className="hover:text-brand-700" href="/review"><strong>{d.reviewCount}</strong> transaction{d.reviewCount === 1 ? "" : "s"} to review</Link></li>}
            {!d.notices.length && !d.vacant.length && !d.talOpen && !d.reviewCount && <li className="text-slate-500">Nothing else.</li>}
          </ul>
        </Card>
      </div>
    </>
  );
}
