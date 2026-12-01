import clsx from "clsx";
import { Mail, Phone, Search } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { Card, PageHeader } from "@/components/ui";
import { OpsTabs } from "@/components/Nav";
import { ActionForm } from "@/components/ActionForm";
import { listContacts } from "@/lib/services/ops";
import { formatMoney } from "@/lib/engine/money";
import { CONTACT_KIND } from "@/lib/engine/ops";
import { deleteContactAction, saveContactAction } from "@/app/ops-actions";

export const metadata = { title: "Contacts" };

type C = Awaited<ReturnType<typeof listContacts>>[number];

function ContactForm({ x }: { x?: C }) {
  const k = x?.id ?? "new";
  return (
    <ActionForm action={saveContactAction} className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4 lg:items-end" resetOnSuccess={!x}>
      {x && <input type="hidden" name="id" value={x.id} />}
      <div><label className="label" htmlFor={`n-${k}`}>Name</label><input id={`n-${k}`} name="name" className="input" defaultValue={x?.name ?? ""} /></div>
      <div><label className="label" htmlFor={`co-${k}`}>Company</label><input id={`co-${k}`} name="company" className="input" defaultValue={x?.company ?? ""} /></div>
      <div><label className="label" htmlFor={`k-${k}`}>Type</label><select id={`k-${k}`} name="kind" className="input" defaultValue={x?.kind ?? "CONTRACTOR"}>{Object.entries(CONTACT_KIND).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
      <div><label className="label" htmlFor={`t-${k}`}>Trade / role</label><input id={`t-${k}`} name="trade" className="input" defaultValue={x?.trade ?? ""} placeholder="e.g. plumber, elevator" /></div>
      <div><label className="label" htmlFor={`p-${k}`}>Phone</label><input id={`p-${k}`} name="phone" className="input" defaultValue={x?.phone ?? ""} /></div>
      <div><label className="label" htmlFor={`e-${k}`}>Email</label><input id={`e-${k}`} name="email" type="email" className="input" defaultValue={x?.email ?? ""} /></div>
      <div><label className="label" htmlFor={`l-${k}`}>RBQ / licence</label><input id={`l-${k}`} name="licence" className="input" defaultValue={x?.licence ?? ""} /></div>
      <div><label className="label" htmlFor={`a-${k}`}>Address</label><input id={`a-${k}`} name="address" className="input" defaultValue={x?.address ?? ""} /></div>
      <div className="lg:col-span-3"><label className="label" htmlFor={`no-${k}`}>Notes</label><input id={`no-${k}`} name="notes" className="input" defaultValue={x?.notes ?? ""} placeholder="rates, availability, quality…" /></div>
      <button className="btn-primary">{x ? "Save" : "Add contact"}</button>
    </ActionForm>
  );
}

export default async function ContactsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  const q = (await searchParams).q?.trim() || undefined;
  const contacts = await listContacts(user.id, q);
  const kinds = Object.keys(CONTACT_KIND).filter((k) => contacts.some((c) => c.kind === k));
  return (
    <>
      <OpsTabs />
      <PageHeader title="Contacts" subtitle="Contractors, suppliers, lenders, insurers and professionals, with their work orders and bills." />
      <Card className="mb-6" title="Add a contact" data-testid="contact-new"><ContactForm /></Card>
      <form className="mb-4 flex gap-2" method="get"><input name="q" className="input max-w-sm" defaultValue={q ?? ""} placeholder="Search by name, company or trade" aria-label="Search contacts" /><button className="btn-secondary"><Search className="h-4 w-4" /> Search</button></form>
      {kinds.map((k) => (
        <Card key={k} className="mb-6" padded={false} title={CONTACT_KIND[k as keyof typeof CONTACT_KIND]} data-testid="contact-group">
          <ul className="divide-y divide-slate-100 text-sm">
            {contacts.filter((c) => c.kind === k).map((c) => (
              <li key={c.id} className="px-5 py-3" data-contact={c.name}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div><strong>{c.name}</strong>{c.company ? <span className="text-slate-500"> · {c.company}</span> : null}{c.trade ? <span className="text-slate-500"> · {c.trade}</span> : null}</div>
                  <div className="flex flex-wrap gap-3 text-slate-600">
                    {c.phone && <a className="inline-flex items-center gap-1 hover:text-brand-700" href={`tel:${c.phone.replace(/[^\d+]/g, "")}`}><Phone className="h-3.5 w-3.5" />{c.phone}</a>}
                    {c.email && <a className="inline-flex items-center gap-1 hover:text-brand-700" href={`mailto:${c.email}`}><Mail className="h-3.5 w-3.5" />{c.email}</a>}
                  </div>
                </div>
                <div className="mt-0.5 flex flex-wrap gap-x-4 text-xs text-slate-500">
                  {c.licence && <span>Licence {c.licence}</span>}
                  {c.totalWork > 0 && <span className={clsx(c.openWork && "font-semibold text-amber-700")}>{c.openWork} open / {c.totalWork} work order{c.totalWork === 1 ? "" : "s"}</span>}
                  {c.invoices > 0 && <span>{c.invoices} invoice{c.invoices === 1 ? "" : "s"} on file · {formatMoney(c.invoicedCents, user.baseCurrency)}</span>}
                  {c.notes && <span>{c.notes}</span>}
                </div>
                <details className="mt-1"><summary className="cursor-pointer text-xs text-brand-700">Edit</summary><ContactForm x={c} />
                  <ActionForm action={deleteContactAction} className="mt-1"><input type="hidden" name="id" value={c.id} /><button className="btn-ghost btn-sm text-red-700">Remove</button></ActionForm></details>
              </li>
            ))}
          </ul>
        </Card>
      ))}
      {!contacts.length && <p className="text-sm text-slate-500">{q ? "No contact matches." : "No contact yet."}</p>}
    </>
  );
}
