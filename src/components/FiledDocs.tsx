// Files filed straight to an owner (agreement, W-9, tax forms) or a vendor (insurance certificate,
// W-9), with staff upload and delete.
import { staffDelete, staffUpload, type DocumentKind, type DocumentRow } from "../lib/documents";
import { supabase } from "../lib/supabase";
import { useQuery } from "../lib/useQuery";
import { DocumentsPanel } from "./DocViewer";
import { Loading } from "./Status";

export function FiledDocs({
  ownerId,
  vendorId,
  kinds,
  title,
  empty,
  hint,
}: {
  ownerId?: string;
  vendorId?: string;
  kinds: DocumentKind[];
  title: string;
  empty: string;
  hint?: string;
}) {
  const docs = useQuery<DocumentRow[]>(async () => {
    let q = supabase.from("documents").select("*").order("created_at", { ascending: false });
    q = ownerId ? q.eq("owner_id", ownerId).is("property_id", null) : q.eq("vendor_id", vendorId!);
    return q;
  }, [ownerId, vendorId]);
  if (!docs.data) return <Loading error={docs.error} loading={docs.loading} />;
  return (
    <DocumentsPanel
      docs={docs.data}
      title={title}
      empty={empty}
      onDelete={(d) => void staffDelete(d).then(docs.reload, (e: Error) => alert(e.message))}
      upload={{
        kinds,
        hint,
        onUpload: async (v) => {
          await staffUpload(ownerId ? { ownerId } : { vendorId }, v.file, { kind: v.kind, title: v.title, expiresOn: v.expiresOn });
          docs.reload();
        },
      }}
    />
  );
}
