// Invoices attached to ledger entries: a hook for the invoices on a set of entries, a cell that shows
// or attaches one (staff), and a link that opens it in the viewer (owners' statements).
import { useRef, useState } from "react";
import { ACCEPT, checkFile, staffUpload, type DocumentRow } from "../lib/documents";
import { supabase } from "../lib/supabase";
import { useQuery } from "../lib/useQuery";
import { friendlyUploadError } from "./Documents";
import { ViewerDialog } from "./DocViewer";

// Invoices for the given ledger entries (or every invoice when no ids are given), by entry.
export function useInvoices(txnIds?: string[]) {
  const key = txnIds ? [...txnIds].sort().join(",") : "all";
  const q = useQuery<DocumentRow[]>(async () => {
    if (txnIds && txnIds.length === 0) return { data: [], error: null };
    let r = supabase.from("documents").select("*").eq("kind", "invoice").not("transaction_id", "is", null);
    if (txnIds) r = r.in("transaction_id", txnIds);
    return r.order("created_at");
  }, [key]);
  const byTxn = new Map<string, DocumentRow[]>();
  for (const d of q.data ?? []) byTxn.set(d.transaction_id!, [...(byTxn.get(d.transaction_id!) ?? []), d]);
  return { byTxn, reload: q.reload, error: q.error };
}

export function InvoiceLinks({ docs }: { docs: DocumentRow[] }) {
  const [open, setOpen] = useState<DocumentRow | null>(null);
  if (!docs.length) return null;
  return (
    <>
      {docs.map((d, i) => (
        <button key={d.id} className="link-btn invoice-link" onClick={() => setOpen(d)} title={d.title}>
          {docs.length > 1 ? `Invoice ${i + 1}` : "Invoice"}
        </button>
      ))}
      {open && <ViewerDialog doc={open} onClose={() => setOpen(null)} />}
    </>
  );
}

// Staff ledger: view the invoice or attach one.
export function InvoiceCell({ txn, docs, onChange }: { txn: { id: string; kind: string; payee_payer?: unknown; reference?: unknown; description?: unknown }; docs: DocumentRow[]; onChange: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (txn.kind !== "disbursement" && !docs.length) return <span className="muted">—</span>;

  async function attach(file: File) {
    const tooBig = checkFile(file);
    if (tooBig) return setError(tooBig);
    setBusy(true);
    setError(null);
    try {
      const title = ["Invoice", txn.payee_payer, txn.reference].filter((x) => x && String(x).trim()).join(" · ");
      await staffUpload({ transactionId: txn.id }, file, { kind: "invoice", title: title.slice(0, 200) });
      onChange();
    } catch (e) {
      setError(friendlyUploadError((e as Error).message));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <span className="invoice-cell">
      <InvoiceLinks docs={docs} />
      <button className="link-btn" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? "Uploading…" : docs.length ? "+ add" : "Attach"}
      </button>
      <input ref={input} type="file" accept={ACCEPT} hidden onChange={(e) => e.target.files?.[0] && void attach(e.target.files[0])} />
      {error && <span className="form-msg err sm">{error}</span>}
    </span>
  );
}
