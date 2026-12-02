// Inspections for a unit (staff: start one; owner: shared reports only) or a whole property.
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { withBase } from "../lib/base";
import { fullDate } from "../lib/format";
import { KIND_LABEL, OVERALL_LABEL, startInspection, type Inspection, type InspectionKind } from "../lib/inspections";
import { supabase } from "../lib/supabase";
import { useQuery } from "../lib/useQuery";
import { FormMessage } from "./Forms";
import { Loading } from "./Status";

type Row = Inspection & { units: { label: string } | null };

export function InspectionsCard({ unitId, propertyId, staff }: { unitId?: string; propertyId?: string; staff?: boolean }) {
  const { profile } = useAuth();
  const nav = useNavigate();
  const q = useQuery<Row[]>(async () => {
    let r = supabase.from("inspections").select("*, units(label)").order("inspected_on", { ascending: false });
    r = unitId ? r.eq("unit_id", unitId) : r.eq("property_id", propertyId!);
    return r;
  }, [unitId, propertyId]);
  const [kind, setKind] = useState<InspectionKind>("periodic");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rows = q.data ?? [];
  if (!staff && q.data && rows.length === 0) return null;

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const id = await startInspection(unitId!, kind, profile?.full_name ?? null);
      nav(`/portal/inspections/${id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <div className="card-head">
        <h2>Inspections</h2>
        {staff && unitId && (
          <span className="inline-add">
            <select value={kind} onChange={(e) => setKind(e.target.value as InspectionKind)} aria-label="Kind of inspection">
              {(Object.keys(KIND_LABEL) as InspectionKind[]).map((k) => (
                <option key={k} value={k}>{KIND_LABEL[k]}</option>
              ))}
            </select>
            <button className="btn btn-primary btn-xs" disabled={busy} onClick={() => void start()}>
              {busy ? "Starting…" : "Start inspection"}
            </button>
          </span>
        )}
      </div>
      <FormMessage error={error} />
      <Loading error={q.error} loading={q.loading && !q.data} />
      {q.data && rows.length === 0 && <p className="muted">No inspections yet. Start one on a walk-through: a checklist by room with photos, shared with the owner when you're done.</p>}
      <ul className="plain-list">
        {rows.map((i) => (
          <li key={i.id} className="repair-line">
            <span>
              <a href={withBase(`/portal/inspections/${i.id}`)}><b>{KIND_LABEL[i.kind]}</b></a>
              <span className="muted sm">
                {" "}· {fullDate(i.inspected_on)}
                {!unitId && i.units ? ` · ${i.units.label ? `Unit ${i.units.label}` : "House"}` : ""}
                {i.overall ? ` · ${OVERALL_LABEL[i.overall]}` : ""}
              </span>
            </span>
            {staff && <span className={`tag ${i.status === "shared" ? "ok" : ""}`}>{i.status === "shared" ? "Shared" : "Draft"}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
