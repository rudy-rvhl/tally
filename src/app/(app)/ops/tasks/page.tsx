import Link from "next/link";
import clsx from "clsx";
import { requireUser } from "@/lib/auth";
import { Card, PageHeader } from "@/components/ui";
import { OpsTabs } from "@/components/Nav";
import { ActionForm } from "@/components/ActionForm";
import { listTasks } from "@/lib/services/ops";
import { buildingsInScope } from "@/lib/services/portfolio";
import { deleteTaskAction, saveTaskAction, toggleTaskAction } from "@/app/ops-actions";

export const metadata = { title: "Tasks" };
const fmt = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }) : "");
const BUCKET: Record<string, { title: string; cls: string }> = {
  OVERDUE: { title: "Late", cls: "text-red-700" }, TODAY: { title: "Today", cls: "text-amber-700" }, THIS_WEEK: { title: "This week", cls: "text-slate-800" },
  LATER: { title: "Later", cls: "text-slate-800" }, NO_DATE: { title: "No date", cls: "text-slate-500" },
};

export default async function TasksPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  const show = (await searchParams).show === "all" ? "all" : "open";
  const [tasks, buildings] = await Promise.all([listTasks(user.id, show), buildingsInScope(user.id)]);
  const today = new Date().toISOString().slice(0, 10);
  const open = tasks.filter((t) => !t.done), done = tasks.filter((t) => t.done);
  return (
    <>
      <OpsTabs />
      <PageHeader title="Tasks" subtitle="Your to-dos. Late and today's tasks also show on Today." />
      <Card className="mb-6" title="New task">
        <ActionForm action={saveTaskAction} className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto] sm:items-end" resetOnSuccess>
          <div><label className="label" htmlFor="title">What</label><input id="title" name="title" className="input" placeholder="e.g. Call the insurer about the renewal" /></div>
          <div><label className="label" htmlFor="dueDate">When</label><input id="dueDate" name="dueDate" type="date" className="input" defaultValue={today} /></div>
          <div><label className="label" htmlFor="buildingId">Building</label><select id="buildingId" name="buildingId" className="input"><option value="">—</option>{buildings.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
          <button className="btn-primary">Add</button>
        </ActionForm>
      </Card>
      {(["OVERDUE", "TODAY", "THIS_WEEK", "LATER", "NO_DATE"] as const).map((b) => {
        const list = open.filter((t) => t.bucket === b);
        if (!list.length) return null;
        return (
          <Card key={b} className="mb-4" padded={false} title={<span className={BUCKET[b].cls}>{BUCKET[b].title} · {list.length}</span>} data-testid={`tasks-${b.toLowerCase()}`}>
            <ul className="divide-y divide-slate-100 text-sm">
              {list.map((t) => (
                <li key={t.id} className="flex items-center gap-3 px-5 py-2" data-task={t.title}>
                  <ActionForm action={toggleTaskAction}><input type="hidden" name="id" value={t.id} /><button className="h-4 w-4 rounded border border-slate-400 hover:bg-emerald-100" aria-label={`Done: ${t.title}`} /></ActionForm>
                  <span className="flex-1">{t.title}{t.building ? <span className="text-slate-500"> · {t.building.name}</span> : null}</span>
                  <span className={clsx("text-xs", BUCKET[b].cls)}>{fmt(t.dueDate)}</span>
                  <ActionForm action={deleteTaskAction}><input type="hidden" name="id" value={t.id} /><button className="text-xs text-slate-400 hover:text-red-600" aria-label={`Remove: ${t.title}`}>×</button></ActionForm>
                </li>
              ))}
            </ul>
          </Card>
        );
      })}
      {!open.length && <p className="mb-4 rounded-xl bg-emerald-50 px-4 py-3 text-emerald-800">Nothing to do. </p>}
      {show === "all" ? done.length > 0 && (
        <Card padded={false} title="Done">
          <ul className="divide-y divide-slate-100 text-sm">{done.map((t) => (
            <li key={t.id} className="flex items-center gap-3 px-5 py-2 text-slate-500 line-through">
              <ActionForm action={toggleTaskAction}><input type="hidden" name="id" value={t.id} /><button className="h-4 w-4 rounded border border-emerald-500 bg-emerald-500" aria-label={`Reopen: ${t.title}`} /></ActionForm>{t.title}</li>))}
          </ul>
        </Card>
      ) : <Link className="text-sm text-brand-700 hover:underline" href="/ops/tasks?show=all">Show done tasks</Link>}
    </>
  );
}
