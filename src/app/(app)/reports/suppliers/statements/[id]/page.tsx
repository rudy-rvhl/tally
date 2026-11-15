import { notFound } from "next/navigation";
import { Trash2 } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { BackLink } from "@/components/BackLink";
import { SupplierCheckView } from "@/components/SupplierCheckView";
import { getSupplierStatement } from "@/lib/services/supplierImport";
import { deleteSupplierStatementAction, supplierStatementNameAction } from "@/app/actions";

export const metadata = { title: "Supplier statement" };

export default async function SupplierStatementPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const r = await getSupplierStatement(user.id, id);
  if (!r) notFound();
  return (
    <>
      <PageHeader back={<BackLink fallback="/reports/suppliers" />} title={r.statement.supplier ?? "Supplier statement"}
        subtitle="Checked against your bank transactions as they are now: import more bank statements and this updates." />
      <SupplierCheckView r={r} currency={user.baseCurrency} />
      <div className="mt-6 flex flex-wrap items-end justify-between gap-4 print:hidden">
        <form action={supplierStatementNameAction} className="flex flex-wrap items-end gap-2" data-testid="statement-name-form">
          <input type="hidden" name="id" value={r.id} />
          <div><label className="label" htmlFor="name">Name on your bank statements, if different</label>
            <input id="name" name="name" className="input w-72" defaultValue={r.otherName ?? ""} placeholder="e.g. the person you e-transfer" /></div>
          <button className="btn-secondary">Save and check again</button>
        </form>
        <form action={deleteSupplierStatementAction}>
          <input type="hidden" name="id" value={r.id} />
          <button className="btn-secondary text-red-700"><Trash2 className="h-4 w-4" /> Remove this statement</button>
        </form>
      </div>
    </>
  );
}
