// One inspection. Staff fill in the checklist, notes and photos, then share it with the owner (who
// gets an email); owners see the shared report. Printable.
import { useState } from "react";
import { useParams } from "react-router-dom";
import { ViewerDialog } from "../../components/DocViewer";
import { useSignedLinks } from "../../components/Documents";
import { FormMessage } from "../../components/Forms";
import { Loading } from "../../components/Status";
import { useAuth } from "../../lib/auth";
import { withBase } from "../../lib/base";
import { checkFile, isImage, staffDelete, staffUpload, type DocumentRow } from "../../lib/documents";
import { dayDate, fullDate } from "../../lib/format";
import {
  CONDITION_CLASS, CONDITION_LABEL, KIND_LABEL, OVERALL_LABEL,
  type Condition, type Inspection, type InspectionItem, type InspectionKind, type Overall,
} from "../../lib/inspections";
import { supabase } from "../../lib/supabase";
import { useQuery } from "../../lib/useQuery";
import { useStickyHead } from "../../lib/useStickyHead";

type Full = Inspection & {
  units: { id: string; label: string; properties: { id: string; address: string; city: string; owners: { id: string; name: string } | null } | null } | null;
};
interface Data {
  insp: Full;
  items: InspectionItem[];
  photos: DocumentRow[];
}

export default function InspectionPage() {
  const { id = "" } = useParams();
  const { profile } = useAuth();
  const staff = profile?.role === "staff";
  const data = useQuery<Data>(async () => {
    const [i, it, ph] = await Promise.all([
      supabase.from("inspections").select("*, units(id, label, properties(id, address, city, owners(id, name)))").eq("id", id).single(),
      supabase.from("inspection_items").select("*").eq("inspection_id", id).order("sort"),
      supabase.from("documents").select("*").eq("inspection_id", id).order("created_at"),
    ]);
    const error = i.error ?? it.error ?? ph.error;
    if (error) return { data: null, error: { message: i.error ? "This inspection isn't available." : error.message } };
    return { data: { insp: i.data as unknown as Full, items: (it.data ?? []) as InspectionItem[], photos: (ph.data ?? []) as DocumentRow[] }, error: null };
  }, [id]);
  if (!data.data) return <Loading error={data.error} loading={data.loading} />;
  return <View key={data.data.insp.id} d={data.data} staff={staff} reload={data.reload} />;
}

function View({ d, staff, reload }: { d: Data; staff: boolean; reload: () => void }) {
  const pinned = useStickyHead();
  const i = d.insp;
  const p = i.units?.properties;
  const place = `${p?.address ?? ""}${i.units?.label ? ` — Unit ${i.units.label}` : ""}`;
  const [items, setItems] = useState(d.items);
  const [head, setHead] = useState({ kind: i.kind, inspected_on: i.inspected_on, inspector: i.inspector ?? "", overall: i.overall ?? "", summary: i.summary ?? "" });
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [open, setOpen] = useState<DocumentRow | null>(null);
  const [newItem, setNewItem] = useState<Record<string, string>>({});
  const links = useSignedLinks(d.photos);
  const areas = [...new Set(items.map((x) => x.area))];
  const count = (c: Condition) => items.filter((x) => x.condition === c).length;
  const unrated = items.filter((x) => !x.condition).length;

  async function saveItem(it: InspectionItem, patch: Partial<InspectionItem>) {
    setItems((xs) => xs.map((x) => (x.id === it.id ? { ...x, ...patch } : x)));
    const { error } = await supabase.from("inspection_items").update(patch).eq("id", it.id);
    if (error) setError(error.message);
  }
  async function addItem(area: string) {
    const name = (newItem[area] ?? "").trim();
    if (!name) return;
    const sort = Math.max(0, ...items.filter((x) => x.area === area).map((x) => x.sort)) + 1;
    const { data, error } = await supabase.from("inspection_items").insert({ inspection_id: i.id, area, item: name, sort }).select("*").single();
    if (error) return setError(error.message);
    setItems((xs) => [...xs, data as InspectionItem].sort((a, b) => a.sort - b.sort));
    setNewItem({ ...newItem, [area]: "" });
  }
  async function removeItem(it: InspectionItem) {
    const { error } = await supabase.from("inspection_items").delete().eq("id", it.id);
    if (error) return setError(error.message);
    setItems((xs) => xs.filter((x) => x.id !== it.id));
  }
  async function saveHead(extra: Partial<Inspection> = {}) {
    setBusy(true);
    setError(null);
    setOk(null);
    const { error } = await supabase
      .from("inspections")
      .update({ kind: head.kind, inspected_on: head.inspected_on, inspector: head.inspector.trim() || null, overall: head.overall || null, summary: head.summary.trim() || null, ...extra })
      .eq("id", i.id);
    setBusy(false);
    if (error) return setError(error.message);
    setDirty(false);
    if (extra.status === "shared") setOk(`Shared. ${p?.owners?.name ?? "The owner"} has been emailed a link to the report.`);
    else if (extra.status === "draft") setOk("Back to draft: the owner can't see it until you share it again.");
    else setOk("Saved.");
    reload();
  }
  async function addPhotos(files: FileList) {
    setBusy(true);
    setError(null);
    try {
      for (const f of Array.from(files)) {
        const big = checkFile(f);
        if (big) throw new Error(big);
        await staffUpload({ inspectionId: i.id }, f, { kind: "inspection_photo", title: f.name.replace(/\.[^.]+$/, "").slice(0, 200) || "Photo" });
      }
      reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const setH = (k: keyof typeof head, v: string) => {
    setHead({ ...head, [k]: v });
    setDirty(true);
  };

  return (
    <div className="inspection">
      <div ref={pinned.ref} className={pinned.className}>
        <div>
          <p className="crumbs">
            {p && <a href={withBase(`/portal/properties/${p.id}`)}>{p.address}</a>}
            {staff && i.units && <> / <a href={withBase(`/portal/units/${i.units.id}`)}>{i.units.label ? `Unit ${i.units.label}` : "Unit"}</a></>} /
          </p>
          <h1>{KIND_LABEL[i.kind]}</h1>
          <p className="sub">
            {place} · {dayDate(i.inspected_on)}
            {i.inspector ? ` · by ${i.inspector}` : ""}
            {staff && <> · <span className={`tag ${i.status === "shared" ? "ok" : ""}`}>{i.status === "shared" ? `Shared ${i.shared_at ? fullDate(i.shared_at.slice(0, 10)) : ""}` : "Draft: owner can't see it yet"}</span></>}
          </p>
        </div>
        <div className="controls no-print">
          <button className="btn btn-ghost btn-sm" onClick={() => window.print()}>Print / PDF</button>
          {staff &&
            (i.status === "draft" ? (
              <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => void saveHead({ status: "shared" })}>
                Share with owner
              </button>
            ) : (
              <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void saveHead({ status: "draft" })}>
                Unshare
              </button>
            ))}
        </div>
      </div>
      <FormMessage ok={ok} error={error} />

      <div className="stats">
        <div><span>Overall</span><b className="overall">{i.overall ? OVERALL_LABEL[i.overall] : "—"}</b><small>{items.length} items checked</small></div>
        <div><span>Good</span><b>{count("good")}</b><small>items</small></div>
        <div><span>Fair</span><b>{count("fair")}</b><small>to watch</small></div>
        <div><span>Needs work</span><b className={count("poor") ? "neg" : undefined}>{count("poor")}</b><small>{staff && unrated ? `${unrated} not rated yet` : "items"}</small></div>
      </div>

      <div className="card">
        <h2>Summary</h2>
        {staff ? (
          <div className="form">
            <div className="row">
              <label className="field">
                <span>Kind</span>
                <select value={head.kind} onChange={(e) => setH("kind", e.target.value as InspectionKind)}>
                  {(Object.keys(KIND_LABEL) as InspectionKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                </select>
              </label>
              <label className="field"><span>Date</span><input type="date" value={head.inspected_on} onChange={(e) => setH("inspected_on", e.target.value)} /></label>
            </div>
            <div className="row">
              <label className="field"><span>Inspector</span><input value={head.inspector} maxLength={120} onChange={(e) => setH("inspector", e.target.value)} /></label>
              <label className="field">
                <span>Overall</span>
                <select value={head.overall} onChange={(e) => setH("overall", e.target.value as Overall)}>
                  <option value="">Not set</option>
                  {(Object.keys(OVERALL_LABEL) as Overall[]).map((k) => <option key={k} value={k}>{OVERALL_LABEL[k]}</option>)}
                </select>
              </label>
            </div>
            <label className="field">
              <span>What the owner should know</span>
              <textarea rows={4} maxLength={4000} value={head.summary} onChange={(e) => setH("summary", e.target.value)} placeholder="Unit is clean and well kept. Furnace filter was overdue; replaced on site. Bathroom caulk should be redone this spring (about $150)." />
            </label>
            <div className="btn-row">
              <button className="btn btn-primary btn-sm" disabled={busy || !dirty} onClick={() => void saveHead()}>Save summary</button>
              {dirty && <span className="muted sm">Unsaved changes</span>}
            </div>
          </div>
        ) : (
          <p className="insp-summary">{i.summary || "No summary written."}</p>
        )}
      </div>

      <div className="card">
        <h2>Checklist</h2>
        {staff && <p className="muted sm no-print">Rate each item; notes save when you click away. Add anything the list is missing.</p>}
        {areas.map((area) => (
          <div key={area} className="insp-area">
            <h3>{area}</h3>
            <ul className="insp-items">
              {items.filter((x) => x.area === area).map((it) => (
                <li key={it.id} className={`insp-item${it.condition === "poor" ? " poor" : ""}`}>
                  <div className="insp-name">{it.item}</div>
                  {staff ? (
                    <>
                      <div className="seg insp-cond" role="group" aria-label={`Condition: ${it.item}`}>
                        {(["good", "fair", "poor", "na"] as Condition[]).map((c) => (
                          <button key={c} className={it.condition === c ? `on c-${c}` : ""} onClick={() => void saveItem(it, { condition: it.condition === c ? null : c })}>
                            {CONDITION_LABEL[c]}
                          </button>
                        ))}
                      </div>
                      <input
                        className="insp-note"
                        defaultValue={it.note ?? ""}
                        maxLength={1000}
                        placeholder="Note"
                        aria-label={`Note: ${it.item}`}
                        onBlur={(e) => e.target.value !== (it.note ?? "") && void saveItem(it, { note: e.target.value.trim() || null })}
                      />
                      <button className="link-btn danger sm no-print" onClick={() => void removeItem(it)} aria-label={`Remove ${it.item}`}>×</button>
                    </>
                  ) : (
                    <>
                      <span>{it.condition ? <span className={`tag ${CONDITION_CLASS[it.condition]}`}>{CONDITION_LABEL[it.condition]}</span> : <span className="muted">—</span>}</span>
                      <span className="muted insp-note-text">{it.note}</span>
                    </>
                  )}
                </li>
              ))}
            </ul>
            {staff && (
              <div className="inline-add no-print insp-add">
                <input value={newItem[area] ?? ""} placeholder={`Add to ${area}`} onChange={(e) => setNewItem({ ...newItem, [area]: e.target.value })} onKeyDown={(e) => e.key === "Enter" && void addItem(area)} aria-label={`Add item to ${area}`} />
                <button className="btn btn-ghost btn-xs" onClick={() => void addItem(area)}>Add</button>
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Photos ({d.photos.length})</h2>
          {staff && (
            <label className="btn btn-primary btn-xs no-print">
              {busy ? "Uploading…" : "Add photos"}
              <input type="file" accept="image/*,application/pdf" multiple hidden disabled={busy} onChange={(e) => e.target.files?.length && void addPhotos(e.target.files)} />
            </label>
          )}
        </div>
        {d.photos.length === 0 && <p className="muted">No photos.</p>}
        <div className="insp-photos">
          {d.photos.map((ph) => {
            const u = links.get(ph.storage_path);
            return (
              <figure key={ph.id}>
                <button className="photo-btn" onClick={() => setOpen(ph)}>
                  {u && isImage(ph) ? <img src={u} alt={ph.title} loading="lazy" /> : <span>{ph.title}</span>}
                </button>
                <figcaption>
                  {ph.title}
                  {staff && <button className="link-btn danger sm no-print" style={{ display: "block", marginTop: 2 }} onClick={() => void staffDelete(ph).then(reload, (e: Error) => setError(e.message))}>Remove</button>}
                </figcaption>
              </figure>
            );
          })}
        </div>
      </div>
      {open && <ViewerDialog doc={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
