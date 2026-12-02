// Owners: their own paperwork (agreement, W-9, tax forms) and every file on each property — leases,
// checklists, invoices, inspection reports, licenses — viewable in the page. They can send us their
// W-9, insurance policy, licenses and warranties. Photos show on repairs and inspection reports.
import { useState } from "react";
import { DocumentsPanel } from "../../../components/DocViewer";
import { UploadForm } from "../../../components/Documents";
import { useOwnerSelection } from "../../../components/OwnerPicker";
import { Loading } from "../../../components/Status";
import { useAuth } from "../../../lib/auth";
import { withBase } from "../../../lib/base";
import { KIND_LABEL, OWNER_UPLOAD_KINDS, ownerUpload, type DocumentRow } from "../../../lib/documents";
import { supabase } from "../../../lib/supabase";
import { useQuery } from "../../../lib/useQuery";

interface Data {
  account: DocumentRow[];
  props: { id: string; address: string; city: string; units: { id: string; label: string }[] }[];
  byProperty: DocumentRow[];
}

export default function OwnerDocuments() {
  const { ownerId, picker } = useOwnerSelection();
  const { profile } = useAuth();
  const isOwner = profile?.role === "owner";
  const data = useQuery<Data>(async () => {
    if (!ownerId) return { data: { account: [], props: [], byProperty: [] }, error: null };
    const [a, p, d] = await Promise.all([
      supabase.from("documents").select("*").eq("owner_id", ownerId).is("property_id", null).order("created_at", { ascending: false }),
      supabase.from("properties").select("id, address, city, units(id, label)").eq("owner_id", ownerId).order("address"),
      supabase
        .from("documents")
        .select("*, properties!inner(owner_id)")
        .eq("properties.owner_id", ownerId)
        .not("kind", "in", "(maintenance_photo,inspection_photo)")
        .order("created_at", { ascending: false }),
    ]);
    const error = a.error ?? p.error ?? d.error;
    if (error) return { data: null, error };
    return {
      data: {
        account: (a.data ?? []) as DocumentRow[],
        props: (p.data ?? []) as Data["props"],
        byProperty: (d.data ?? []) as unknown as DocumentRow[],
      },
      error: null,
    };
  }, [ownerId]);
  const [sending, setSending] = useState(false);
  const [target, setTarget] = useState("");
  const [sent, setSent] = useState<string | null>(null);

  const d = data.data;
  const unitLabel = new Map((d?.props ?? []).flatMap((p) => p.units.map((u) => [u.id, u.label ? `Unit ${u.label}` : ""] as const)));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Documents</h1>
          <p className="sub">
            Your agreement and tax forms, plus every lease, checklist, invoice, inspection report and record for each property.
            Click any file to view it here.
          </p>
        </div>
        <div className="controls">
          {picker}
          {isOwner && !sending && (
            <button className="btn btn-primary" onClick={() => { setSending(true); setSent(null); }}>
              Send us a document
            </button>
          )}
        </div>
      </div>
      {sent && <p className="form-msg ok">{sent}</p>}

      {sending && ownerId && d && (
        <div className="card">
          <h2>Send us a document</h2>
          <p className="muted sm">Your W-9, landlord insurance policy (with DH listed as additional insured), rental license, lead paint disclosure or warranties. We're notified right away.</p>
          <UploadForm
            kinds={OWNER_UPLOAD_KINDS}
            askExpiry
            defaultTitle={(k) => KIND_LABEL[k]}
            buttonLabel="Send"
            extra={
              <label className="field">
                <span>For</span>
                <select value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value="">My account (not one property)</option>
                  {d.props.map((p) => (
                    <option key={p.id} value={p.id}>{p.address}</option>
                  ))}
                </select>
              </label>
            }
            onUpload={async (v) => {
              await ownerUpload(target ? { propertyId: target } : { ownerId }, v.file, { kind: v.kind, title: v.title, expiresOn: v.expiresOn });
              setSending(false);
              setSent(`Sent: ${v.title}. Thank you.`);
              data.reload();
            }}
          />
          <button className="btn btn-ghost btn-sm" style={{ marginTop: 8 }} onClick={() => setSending(false)}>
            Cancel
          </button>
        </div>
      )}

      <Loading error={data.error} loading={data.loading && !d} />
      {d && (
        <>
          <DocumentsPanel
            docs={d.account}
            title="Your account"
            empty="Your management agreement, W-9 and tax forms will appear here."
          />
          {d.props.map((p) => (
            <DocumentsPanel
              key={p.id}
              docs={d.byProperty.filter((x) => x.property_id === p.id)}
              title={`${p.address}, ${p.city}`}
              empty="No documents for this property yet."
              context={(x) => (x.unit_id ? unitLabel.get(x.unit_id) || null : null)}
              action={<a className="sm" href={withBase(`/portal/properties/${p.id}`)}>Property page →</a>}
            />
          ))}
        </>
      )}
    </>
  );
}
