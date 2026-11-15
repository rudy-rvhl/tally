"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { UploadCloud, Loader2, CheckCircle2, XCircle, Copy } from "lucide-react";
import type { ImportResult } from "@/lib/services/supplierImport";
import { formatMoney } from "@/lib/engine/money";

/** Drop any number of supplier / payee statements and invoices at once; each is sorted, read and kept. */
export function SupplierImport({ currency }: { currency: string }) {
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [results, setResults] = useState<ImportResult[] | null>(null);
  const [error, setError] = useState("");
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const m = (v: number | null | undefined) => (v === null || v === undefined ? "" : formatMoney(v, currency));

  async function send(list: FileList | File[] | null | undefined) {
    const files = [...(list ?? [])];
    if (!files.length) return;
    setError(""); setResults([]);
    const all: ImportResult[] = [];
    // A few at a time, so a big pile shows progress and no single request gets too large.
    for (let i = 0; i < files.length; i += 5) {
      setBusy({ done: i, total: files.length });
      try {
        const fd = new FormData();
        for (const f of files.slice(i, i + 5)) fd.append("file", f);
        const res = await fetch("/api/suppliers/import", { method: "POST", body: fd });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error);
        all.push(...body.results);
        setResults([...all]);
      } catch (e) { setError((e as Error).message || "The files couldn't be imported."); break; }
    }
    setBusy(null);
    router.refresh();
  }

  const added = results?.filter((r) => r.ok && !r.duplicate) ?? [];
  const statements = added.filter((r) => r.kind === "STATEMENT").length, invoices = added.filter((r) => r.kind === "INVOICE").length;
  const skipped = (results?.length ?? 0) - added.length;
  return (
    <div>
      <div onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); send(e.dataTransfer.files); }}
        onClick={() => input.current?.click()} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") input.current?.click(); }}
        className={clsx("flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed p-8 text-center", drag ? "border-brand-500 bg-brand-50" : "border-slate-300 hover:border-brand-400")}>
        {busy ? <Loader2 className="h-8 w-8 animate-spin text-brand-600" /> : <UploadCloud className="h-8 w-8 text-brand-600" />}
        <div className="font-semibold">{busy ? `Reading ${Math.min(busy.done + 5, busy.total)} of ${busy.total}…` : "Drop statements and invoices from your suppliers and payees here"}</div>
        <p className="max-w-2xl text-sm text-slate-500">As many as you like, from any number of suppliers, all at once: PDF (also scanned), CSV or Excel. Each file is recognised as a statement (“État de compte”) or an invoice (“Facture”), read, filed under its supplier, and kept encrypted on this computer. Statements are checked against your bank; invoices are matched to your payments.</p>
        <input ref={input} type="file" multiple className="sr-only" accept=".pdf,.csv,.xlsx,application/pdf" data-testid="supplier-import-input" onChange={(e) => { send(e.target.files); e.target.value = ""; }} />
      </div>
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {results && results.length > 0 && (
        <div className="mt-3 rounded-lg bg-slate-50 p-3 text-sm" data-testid="supplier-import-results">
          <p className="mb-1 font-medium">{statements} statement{statements === 1 ? "" : "s"} and {invoices} invoice{invoices === 1 ? "" : "s"} added{skipped ? ` · ${skipped} not added` : ""}{busy ? "…" : "."}</p>
          <ul className="space-y-0.5">
            {results.map((r, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2" data-kind={r.kind ?? ""} data-ok={r.ok && !r.duplicate ? "1" : "0"}>
                {r.ok && !r.duplicate ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : r.duplicate ? <Copy className="h-4 w-4 text-slate-400" /> : <XCircle className="h-4 w-4 text-red-600" />}
                <span className="text-slate-700">{r.fileName}</span>
                {r.kind && <span className="rounded bg-white px-1.5 text-xs font-semibold text-slate-600">{r.kind === "STATEMENT" ? "statement" : "invoice"}</span>}
                <span className="text-slate-500">
                  {r.duplicate ? "already imported"
                    : !r.ok ? r.error
                    : r.kind === "STATEMENT" ? <>{r.supplier} · {r.date ?? ""} · owes {m(r.totalCents)} · {r.payments?.found} of {r.payments?.total} payments in your bank{r.payments?.notFound ? <span className="font-semibold text-red-700"> · {r.payments.notFound} not found</span> : null}{r.id && <> · <Link className="text-brand-700 hover:underline" href={`/reports/suppliers/statements/${r.id}`}>open</Link></>}</>
                    : <>{r.supplier} · no. {r.invoiceNo ?? "?"} · {r.date ?? ""} · {m(r.totalCents)}</>}
                </span>
                {r.notes?.map((n) => <span key={n} className="text-amber-700">{n}</span>)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
