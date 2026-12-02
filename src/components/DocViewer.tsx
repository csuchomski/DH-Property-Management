// Documents shown inside the page: a preview (PDF or photo), and a grouped list where any file
// opens in a viewer without leaving the page. Files are fetched with the signed-in user's access
// and shown from a local blob, so the storage site never needs to be framed.
import { useEffect, useState, type ReactNode } from "react";
import { BUCKET, KIND_LABEL, downloadUrl, fileSize, isImage, type DocumentKind, type DocumentRow } from "../lib/documents";
import { shortDate } from "../lib/format";
import { supabase } from "../lib/supabase";
import { UploadForm, useSignedLinks, type UploadValues } from "./Documents";

const canPreview = (d: DocumentRow) => d.mime_type === "application/pdf" || /\.pdf$/i.test(d.storage_path) || isImage(d);

// The file itself, inside the page.
export function DocPreview({ doc, height = "75vh" }: { doc: DocumentRow; height?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const links = useSignedLinks([doc]);
  const signed = links.get(doc.storage_path);

  useEffect(() => {
    let live = true;
    let made: string | null = null;
    setUrl(null);
    setError(null);
    if (!canPreview(doc)) return;
    void supabase.storage
      .from(BUCKET)
      .download(doc.storage_path)
      .then(({ data, error }) => {
        if (!live) return;
        if (error || !data) return setError(error?.message ?? "Couldn't load the file.");
        const pdf = doc.mime_type === "application/pdf" || /\.pdf$/i.test(doc.storage_path);
        made = URL.createObjectURL(pdf ? new Blob([data], { type: "application/pdf" }) : data);
        setUrl(made);
      });
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [doc.id, doc.storage_path, doc.mime_type]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="doc-preview">
      <div className="doc-preview-bar">
        <div>
          <b>{doc.title}</b>
          <span className="muted">
            {" "}
            · {KIND_LABEL[doc.kind]} · added {shortDate(doc.created_at.slice(0, 10))}
            {doc.size_bytes ? ` · ${fileSize(doc.size_bytes)}` : ""}
          </span>
        </div>
        <div className="doc-actions">
          {url && (
            <a href={url} target="_blank" rel="noreferrer">
              Full screen
            </a>
          )}
          {signed && <a href={downloadUrl(signed, doc)}>Download</a>}
        </div>
      </div>
      {!canPreview(doc) ? (
        <div className="doc-preview-empty">
          <p>This kind of file (Word or similar) can't be shown in the browser.</p>
          {signed && (
            <a className="btn btn-primary btn-sm" href={downloadUrl(signed, doc)}>
              Download to open it
            </a>
          )}
        </div>
      ) : error ? (
        <div className="doc-preview-empty">
          <p className="form-msg err">{error}</p>
        </div>
      ) : !url ? (
        <div className="doc-preview-empty">
          <p className="muted">Loading…</p>
        </div>
      ) : isImage(doc) ? (
        <div className="doc-preview-img" style={{ maxHeight: height }}>
          <img src={url} alt={doc.title} />
        </div>
      ) : (
        <iframe className="doc-frame" src={url} title={doc.title} style={{ height }} />
      )}
    </div>
  );
}

// Grouping for lists that mix every kind of file.
const GROUPS: { label: string; kinds: DocumentKind[] }[] = [
  { label: "Agreements and tax", kinds: ["management_agreement", "tax_form", "owner_w9"] },
  { label: "Leases and addenda", kinds: ["lease", "addendum"] },
  { label: "Move-in and move-out", kinds: ["move_in_checklist", "move_out_checklist", "deposit_statement"] },
  { label: "Insurance", kinds: ["renters_insurance", "owner_insurance"] },
  { label: "Invoices", kinds: ["invoice"] },
  { label: "Inspection reports", kinds: ["inspection_report"] },
  { label: "Property records", kinds: ["rental_license", "lead_disclosure", "warranty", "notice"] },
  { label: "Vendor files", kinds: ["vendor_coi", "vendor_w9"] },
  { label: "Photos", kinds: ["maintenance_photo", "inspection_photo"] },
  { label: "Other", kinds: ["other", "move_in_template", "move_out_template"] },
];

// A full-screen viewer over the page.
export function ViewerDialog({ doc, onClose }: { doc: DocumentRow; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose]);
  return (
    <div className="doc-dialog" role="dialog" aria-modal="true" aria-label={doc.title} onClick={onClose}>
      <div className="doc-dialog-in" onClick={(e) => e.stopPropagation()}>
        <button className="btn btn-ghost btn-xs doc-close" onClick={onClose}>
          Close
        </button>
        <DocPreview doc={doc} height="calc(100vh - 150px)" />
      </div>
    </div>
  );
}

// Every file for a property, unit, tenant or lease, grouped, each opening in the viewer.
export function DocumentsPanel({
  docs,
  title = "Documents",
  empty = "No documents yet.",
  context,
  action,
  onDelete,
  upload,
}: {
  docs: DocumentRow[];
  title?: string;
  empty?: string;
  context?: (d: DocumentRow) => ReactNode;
  action?: ReactNode;
  onDelete?: (d: DocumentRow) => void;
  upload?: { kinds: DocumentKind[]; label?: string; extra?: ReactNode; hint?: ReactNode; onUpload: (v: UploadValues) => Promise<void> };
}) {
  const [open, setOpen] = useState<DocumentRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const photos = docs.filter((d) => d.kind === "maintenance_photo" || d.kind === "inspection_photo");
  const thumbs = useSignedLinks(photos);
  return (
    <div className="card">
      <div className="card-head">
        <h2>
          {title} {docs.length > 0 && <span className="muted count">({docs.length})</span>}
        </h2>
        <span className="card-head-actions">
          {action}
          {upload && (
            <button className="btn btn-ghost btn-xs" onClick={() => setAdding(!adding)}>
              {adding ? "Cancel" : upload.label ?? "Upload"}
            </button>
          )}
        </span>
      </div>
      {upload && adding && (
        <div className="lease-upload">
          {upload.hint && <p className="muted sm">{upload.hint}</p>}
          <UploadForm
            kinds={upload.kinds}
            askExpiry
            extra={upload.extra}
            defaultTitle={(k) => KIND_LABEL[k]}
            onUpload={async (v) => {
              await upload.onUpload(v);
              setAdding(false);
            }}
          />
        </div>
      )}
      {docs.length === 0 && <p className="muted">{empty}</p>}
      {GROUPS.map((g) => {
        const items = docs.filter((d) => g.kinds.includes(d.kind));
        if (!items.length) return null;
        return (
          <div key={g.label} className="doc-group">
            <h3>{g.label}</h3>
            {g.label === "Photos" ? (
              <div className="photo-strip">
                {items.map((d) => {
                  const u = thumbs.get(d.storage_path);
                  return (
                    <button key={d.id} className="photo" title={d.title} onClick={() => setOpen(d)}>
                      {u && isImage(d) ? <img src={u} alt={d.title} loading="lazy" /> : <span>{d.title}</span>}
                    </button>
                  );
                })}
              </div>
            ) : (
              <ul className="doc-list">
                {items.map((d) => (
                  <li key={d.id}>
                    <div className="doc-main">
                      <button className="link-btn doc-open" onClick={() => setOpen(d)}>
                        {d.title}
                      </button>
                      <span className="muted">
                        {KIND_LABEL[d.kind]} · {shortDate(d.created_at.slice(0, 10))}
                        {d.uploaded_by_role === "tenant" ? " · from tenant" : ""}
                        {d.expires_on ? ` · ends ${shortDate(d.expires_on)}` : ""}
                        {context ? <> · {context(d)}</> : null}
                      </span>
                    </div>
                    <div className="doc-actions">
                      <button className="link-btn" onClick={() => setOpen(d)}>
                        View
                      </button>
                      {onDelete &&
                        (confirm === d.id ? (
                          <>
                            <button className="link-btn danger" onClick={() => onDelete(d)}>Confirm delete</button>
                            <button className="link-btn" onClick={() => setConfirm(null)}>Keep</button>
                          </>
                        ) : (
                          <button className="link-btn danger" onClick={() => setConfirm(d.id)}>Delete</button>
                        ))}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
      {open && <ViewerDialog doc={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
