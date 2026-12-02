// Staff: January 1099 prep. Owners whose rents we collected (Form 1099-MISC, box 1) and vendors we
// paid from trust (Form 1099-NEC), with W-9 status, CSV files for a filing service, and a place to
// post each owner's filed copy. Taxpayer ID numbers are never stored here: they come from the W-9s.
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { FormMessage } from "../../../components/Forms";
import { Loading } from "../../../components/Status";
import { withBase } from "../../../lib/base";
import { ACCEPT, checkFile, staffUpload } from "../../../lib/documents";
import { acct } from "../../../lib/format";
import { supabase } from "../../../lib/supabase";
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from "../../../lib/types";
import { useQuery } from "../../../lib/useQuery";

interface T {
  kind: "receipt" | "disbursement";
  category: string;
  amount: number;
  vendor_id: string | null;
  payee_payer: string | null;
  properties: { owner_id: string } | null;
}
interface Data {
  txns: T[];
  owners: { id: string; name: string; email: string | null; contact_name: string | null }[];
  vendors: { id: string; name: string; email: string | null; w9_on_file: boolean; location: string | null }[];
  docs: { kind: string; owner_id: string | null; vendor_id: string | null; title: string; created_at: string }[];
}

function csv(name: string, rows: (string | number)[][]) {
  const body = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([body], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export default function Staff1099() {
  const [params, setParams] = useSearchParams();
  const year = Number(params.get("year") ?? new Date().getFullYear() - (new Date().getMonth() < 6 ? 1 : 0));
  const [threshold, setThreshold] = useState<number>(year >= 2026 ? 2000 : 600);
  const data = useQuery<Data>(async () => {
    const [t, o, v, d] = await Promise.all([
      supabase
        .from("transactions")
        .select("kind, category, amount, vendor_id, payee_payer, properties(owner_id)")
        .gte("txn_date", `${year}-01-01`)
        .lt("txn_date", `${year + 1}-01-01`),
      supabase.from("owners").select("id, name, email, contact_name").order("name"),
      supabase.from("vendors").select("id, name, email, w9_on_file, location").order("name"),
      supabase.from("documents").select("kind, owner_id, vendor_id, title, created_at").in("kind", ["owner_w9", "vendor_w9", "tax_form"]),
    ]);
    const error = t.error ?? o.error ?? v.error ?? d.error;
    if (error) return { data: null, error };
    return { data: { txns: (t.data ?? []) as unknown as T[], owners: o.data ?? [], vendors: v.data ?? [], docs: d.data ?? [] } as Data, error: null };
  }, [year]);

  const d = data.data;
  const income = (c: string) => (INCOME_CATEGORIES as readonly string[]).includes(c);
  const expense = (c: string) => (EXPENSE_CATEGORIES as readonly string[]).includes(c);
  const owners = (d?.owners ?? [])
    .map((o) => {
      const rents = d!.txns
        .filter((t) => t.properties?.owner_id === o.id && income(t.category))
        .reduce((s, t) => s + (t.kind === "receipt" ? 1 : -1) * Number(t.amount), 0);
      return {
        ...o,
        rents: Math.round(rents * 100) / 100,
        w9: d!.docs.some((x) => x.kind === "owner_w9" && x.owner_id === o.id),
        filed: d!.docs.filter((x) => x.kind === "tax_form" && x.owner_id === o.id && x.title.includes(String(year))),
      };
    })
    .filter((o) => o.rents > 0)
    .sort((a, b) => b.rents - a.rents);
  const vendorRows = (d?.vendors ?? [])
    .map((v) => {
      const paid = d!.txns.filter((t) => t.vendor_id === v.id && expense(t.category));
      const total = paid.reduce((s, t) => s + (t.kind === "disbursement" ? 1 : -1) * Number(t.amount), 0);
      const byOwner = new Map<string, number>();
      for (const t of paid) {
        const k = t.properties?.owner_id ?? "";
        byOwner.set(k, (byOwner.get(k) ?? 0) + (t.kind === "disbursement" ? 1 : -1) * Number(t.amount));
      }
      return {
        ...v,
        total: Math.round(total * 100) / 100,
        byOwner,
        w9: v.w9_on_file || d!.docs.some((x) => x.kind === "vendor_w9" && x.vendor_id === v.id),
      };
    })
    .filter((v) => v.total > 0)
    .sort((a, b) => b.total - a.total);
  // Payees typed in by name with no vendor record can't be checked; list them so nothing is missed.
  const loose = new Map<string, number>();
  for (const t of d?.txns ?? []) {
    if (!t.vendor_id && expense(t.category) && t.payee_payer?.trim()) {
      loose.set(t.payee_payer.trim(), (loose.get(t.payee_payer.trim()) ?? 0) + (t.kind === "disbursement" ? 1 : -1) * Number(t.amount));
    }
  }
  const looseOver = [...loose.entries()].filter(([, n]) => n >= threshold).sort((a, b) => b[1] - a[1]);
  const ownerName = new Map((d?.owners ?? []).map((o) => [o.id, o.name]));
  const years = Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - i);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>1099 prep</h1>
          <p className="sub">
            Who needs a 1099 for {year}, whether their W-9 is on file, and files to import into your filing service (Track1099,
            Tax1099, or your CPA). Due to recipients and the IRS by January 31, {year + 1}.
          </p>
        </div>
        <div className="controls">
          <label className="field">
            <span>Tax year</span>
            <select
              value={year}
              onChange={(e) => {
                const next = new URLSearchParams(params);
                next.set("year", e.target.value);
                setParams(next);
                setThreshold(Number(e.target.value) >= 2026 ? 2000 : 600);
              }}
            >
              {years.map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Threshold</span>
            <input type="number" min="0" step="1" value={threshold} onChange={(e) => setThreshold(Number(e.target.value) || 0)} style={{ width: 110 }} />
          </label>
        </div>
      </div>
      <p className="notice sm">
        The federal reporting threshold rose from $600 to $2,000 for payments made in 2026 and later; {year >= 2026 ? "$2,000" : "$600"} is
        filled in for {year}. Confirm with your CPA. Payments to corporations are generally exempt from 1099-NEC (attorneys are not).
      </p>
      <Loading error={data.error} loading={data.loading && !d} />

      {d && (
        <>
          <div className="card">
            <div className="card-head">
              <h2>Owners: Form 1099-MISC (rents, box 1)</h2>
              <button
                className="btn btn-ghost btn-xs"
                disabled={!owners.length}
                onClick={() =>
                  csv(`1099-MISC ${year} owners.csv`, [
                    ["Recipient name", "Contact", "Email", "Box 1 rents", "W-9 on file", "TIN (from W-9)"],
                    ...owners.filter((o) => o.rents >= threshold).map((o) => [o.name, o.contact_name ?? "", o.email ?? "", o.rents.toFixed(2), o.w9 ? "yes" : "NO", ""]),
                  ])
                }
              >
                Download CSV
              </button>
            </div>
            {owners.length === 0 && <p className="muted">No rents collected in {year}.</p>}
            {owners.length > 0 && (
              <div className="tbl-wrap">
                <table className="tbl rt">
                  <thead>
                    <tr>
                      <th>Owner</th>
                      <th className="n">Rents collected</th>
                      <th>1099-MISC</th>
                      <th>W-9</th>
                      <th>Filed copy</th>
                    </tr>
                  </thead>
                  <tbody>
                    {owners.map((o) => (
                      <tr key={o.id}>
                        <td data-label="Owner"><div className="cell"><a href={withBase(`/portal/owners/${o.id}`)}>{o.name}</a></div></td>
                        <td data-label="Rents" className="n"><div className="cell">{acct(o.rents)}</div></td>
                        <td data-label="1099-MISC"><div className="cell">{o.rents >= threshold ? <span className="tag warn">Required</span> : <span className="muted">Under threshold</span>}</div></td>
                        <td data-label="W-9"><div className="cell">{o.w9 ? <span className="tag ok">On file</span> : <span className="tag flag">Missing</span>}</div></td>
                        <td data-label="Filed copy">
                          <div className="cell">
                            {o.filed.length ? <span className="tag ok">Posted</span> : o.rents >= threshold ? <PostCopy ownerId={o.id} year={year} onDone={data.reload} /> : "—"}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="muted sm" style={{ marginTop: 8 }}>
              Rents include late fees and other income collected for the owner. Missing W-9s: ask the owner to upload it on their
              Documents page, or upload it on their owner page. Posting the filed copy puts it on their Documents page and emails them.
            </p>
          </div>

          <div className="card">
            <div className="card-head">
              <h2>Vendors: Form 1099-NEC</h2>
              <button
                className="btn btn-ghost btn-xs"
                disabled={!vendorRows.length}
                onClick={() =>
                  csv(`1099-NEC ${year} vendors.csv`, [
                    ["Recipient name", "Email", "Location", "Box 1 nonemployee compensation", "W-9 on file", "Paid on behalf of", "TIN (from W-9)"],
                    ...vendorRows
                      .filter((v) => v.total >= threshold)
                      .map((v) => [
                        v.name,
                        v.email ?? "",
                        v.location ?? "",
                        v.total.toFixed(2),
                        v.w9 ? "yes" : "NO",
                        [...v.byOwner.entries()].map(([k, n]) => `${ownerName.get(k) ?? "?"} ${n.toFixed(2)}`).join("; "),
                        "",
                      ]),
                  ])
                }
              >
                Download CSV
              </button>
            </div>
            {vendorRows.length === 0 && <p className="muted">No vendor payments recorded in {year}.</p>}
            {vendorRows.length > 0 && (
              <div className="tbl-wrap">
                <table className="tbl rt">
                  <thead>
                    <tr>
                      <th>Vendor</th>
                      <th className="n">Paid from trust</th>
                      <th>For</th>
                      <th>1099-NEC</th>
                      <th>W-9</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vendorRows.map((v) => (
                      <tr key={v.id}>
                        <td data-label="Vendor"><div className="cell">{v.name}</div></td>
                        <td data-label="Paid" className="n"><div className="cell">{acct(v.total)}</div></td>
                        <td data-label="For">
                          <div className="cell sm">
                            {[...v.byOwner.entries()].map(([k, n]) => (
                              <div key={k}>{ownerName.get(k) ?? "—"}: {acct(n)}</div>
                            ))}
                          </div>
                        </td>
                        <td data-label="1099-NEC"><div className="cell">{v.total >= threshold ? <span className="tag warn">Required</span> : <span className="muted">Under threshold</span>}</div></td>
                        <td data-label="W-9"><div className="cell">{v.w9 ? <span className="tag ok">On file</span> : <span className="tag flag">Missing</span>}</div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {looseOver.length > 0 && (
              <p className="notice sm" style={{ marginTop: 10 }}>
                Paid over the threshold but not linked to a vendor record, so W-9 status can't be checked:{" "}
                {looseOver.map(([n, amt]) => `${n} (${acct(amt)})`).join("; ")}. Add them on the Vendors page and the ledger links them.
              </p>
            )}
            <p className="muted sm" style={{ marginTop: 8 }}>
              Counts repairs and other operating bills paid from the trust account, not reimbursements. Vendor W-9s: mark "W-9 on
              file" on the vendor, or upload it from the vendor's history.
            </p>
          </div>
        </>
      )}
    </>
  );
}

function PostCopy({ ownerId, year, onDone }: { ownerId: string; year: number; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span>
      <label className="btn btn-ghost btn-xs">
        {busy ? "Uploading…" : "Post filed copy"}
        <input
          type="file"
          accept={ACCEPT}
          hidden
          disabled={busy}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const big = checkFile(f);
            if (big) return setError(big);
            setBusy(true);
            setError(null);
            try {
              await staffUpload({ ownerId }, f, { kind: "tax_form", title: `${year} Form 1099-MISC` });
              onDone();
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        />
      </label>
      <FormMessage error={error} />
    </span>
  );
}
