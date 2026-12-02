// One unit: who lives there, its history, and everything needed to list it for rent (saved for next time).
import { useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { FormMessage } from "../../../components/Forms";
import MapEmbed from "../../../components/MapEmbed";
import { LeaseTag, Loading, PriorityTag, WorkOrderTag } from "../../../components/Status";
import { withBase } from "../../../lib/base";
import { PROPERTY_KINDS, signedLinks, staffDelete, staffUpload, type DocumentRow } from "../../../lib/documents";
import { DocumentsPanel } from "../../../components/DocViewer";
import { acct, fullDate, money, shortDate } from "../../../lib/format";
import { SITE } from "../../../lib/site";
import { supabase } from "../../../lib/supabase";
import type { Lease, UnitStatus, WorkOrder } from "../../../lib/types";
import { useQuery } from "../../../lib/useQuery";
import { LeasingLog } from "../../../components/HeadsUp";
import { InspectionsCard } from "../../../components/InspectionsCard";
import { rentFlag } from "../../../components/MarketRent";
import { useStickyHead } from "../../../lib/useStickyHead";

type TenantLite = { id: string; full_name: string; email: string | null; phone: string | null };
type LeaseFull = Omit<Lease, "lease_tenants"> & { lease_tenants: { tenants: TenantLite | null }[] };

interface UnitFull {
  id: string;
  property_id: string;
  label: string;
  status: UnitStatus;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  floor_level: string | null;
  market_rent: number | null;
  market_rent_updated_on: string | null;
  asking_rent: number | null;
  deposit_amount: number | null;
  application_fee: number | null;
  available_on: string | null;
  lease_terms: string | null;
  listing_title: string | null;
  listing_description: string | null;
  pets_allowed: boolean | null;
  dogs_allowed: boolean | null;
  cats_allowed: boolean | null;
  pet_rent: number | null;
  pet_deposit: number | null;
  pet_policy: string | null;
  smoking_allowed: boolean | null;
  utilities_included: string[];
  appliances: string[];
  laundry: string | null;
  parking: string | null;
  heating: string | null;
  cooling: string | null;
  amenities: string | null;
  school_district: string | null;
  photos_url: string | null;
  listing_url: string | null;
  properties: {
    id: string;
    address: string;
    city: string;
    state: string;
    zip: string | null;
    kind: string | null;
    owners: { id: string; name: string } | null;
  } | null;
  leases: LeaseFull[];
}

interface Data {
  unit: UnitFull;
  showing: string;
  workOrders: WorkOrder[];
  docs: DocumentRow[];
  links: Map<string, string>;
}

const STATUS: { value: UnitStatus; label: string }[] = [
  { value: "occupied", label: "Occupied" },
  { value: "vacant", label: "Vacant" },
  { value: "turnover", label: "Turnover" },
  { value: "listed", label: "Listed (shows on the rentals page)" },
];
const UTILITIES = ["Water", "Sewer", "Trash", "Gas", "Electric", "Heat", "Internet", "Lawn care", "Snow removal"];
const APPLIANCES = ["Refrigerator", "Range / oven", "Dishwasher", "Microwave", "Garbage disposal", "Washer", "Dryer"];
const LAUNDRY = ["In unit", "Shared, on site", "Hookups only", "None"];
const HEATING = ["Forced air (gas)", "Boiler / radiators", "Electric baseboard", "Heat pump", "Other"];
const COOLING = ["Central air", "Window units", "Ductless mini-split", "None"];

// Editable listing fields (strings in the form; converted when saved).
const TEXT = ["label", "floor_level", "lease_terms", "listing_title", "listing_description", "pet_policy", "laundry", "parking", "heating", "cooling", "amenities", "school_district", "photos_url", "listing_url"] as const;
const NUM = ["beds", "baths", "sqft", "market_rent", "asking_rent", "deposit_amount", "application_fee", "pet_rent", "pet_deposit"] as const;
const TRI = ["dogs_allowed", "cats_allowed", "smoking_allowed"] as const;
type Form = Record<(typeof TEXT)[number] | (typeof NUM)[number] | (typeof TRI)[number] | "available_on" | "status", string> & {
  utilities_included: string[];
  appliances: string[];
};

const toForm = (u: UnitFull): Form => {
  const f = { status: u.status, available_on: u.available_on ?? "", utilities_included: u.utilities_included ?? [], appliances: u.appliances ?? [] } as Form;
  for (const k of TEXT) f[k] = (u[k] as string | null) ?? "";
  for (const k of NUM) f[k] = u[k] === null || u[k] === undefined ? "" : String(Number(u[k]));
  for (const k of TRI) f[k] = u[k] === null || u[k] === undefined ? "" : u[k] ? "yes" : "no";
  return f;
};

const currentLease = (u: UnitFull) =>
  [...u.leases].filter((l) => l.status !== "ended").sort((a, b) => b.start_date.localeCompare(a.start_date))[0] ?? null;

const unitName = (u: UnitFull) => `${u.properties?.address ?? ""}${u.label ? ` — Unit ${u.label}` : ""}`;

// Ad-style money and dates: "$1,395", "January 1, 2027".
const usd = (n: number | null) => (n === null ? "" : n % 1 ? money(n) : `$${n.toLocaleString("en-US")}`);
const longDate = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

// The whole listing as text, ready to paste into Zillow, Facebook Marketplace or Craigslist.
function listingText(u: UnitFull, f: Form) {
  const money = usd;
  const fullDate = longDate;
  const n = (s: string) => (s ? Number(s) : null);
  const yesNo = (s: string) => (s === "yes" ? true : s === "no" ? false : null);
  const facts = [
    n(f.asking_rent) !== null ? `${money(n(f.asking_rent))}/month` : null,
    n(f.beds) !== null ? `${n(f.beds)} bed` : null,
    n(f.baths) !== null ? `${n(f.baths)} bath` : null,
    n(f.sqft) !== null ? `${n(f.sqft)!.toLocaleString()} sq ft` : null,
    f.floor_level || null,
    `Available ${f.available_on ? fullDate(f.available_on) : "now"}`,
  ].filter(Boolean);
  const dogs = yesNo(f.dogs_allowed);
  const cats = yesNo(f.cats_allowed);
  const pets =
    dogs === null && cats === null
      ? null
      : dogs && cats
        ? "Dogs and cats considered"
        : dogs
          ? "Dogs considered, no cats"
          : cats
            ? "Cats considered, no dogs"
            : "No pets";
  const petMoney = [n(f.pet_deposit) !== null ? `${money(n(f.pet_deposit))} pet deposit` : null, n(f.pet_rent) !== null ? `${money(n(f.pet_rent))}/month pet rent` : null]
    .filter(Boolean)
    .join(", ");
  const details = [
    f.lease_terms && `Lease: ${f.lease_terms}`,
    (n(f.deposit_amount) !== null || n(f.application_fee) !== null) &&
      [n(f.deposit_amount) !== null ? `Security deposit: ${money(n(f.deposit_amount))}` : null, n(f.application_fee) !== null ? `Application fee: ${money(n(f.application_fee))}` : null]
        .filter(Boolean)
        .join(" · "),
    f.utilities_included.length ? `Utilities included: ${f.utilities_included.join(", ")}. Tenant pays the rest.` : "Tenant pays all utilities",
    f.laundry && `Laundry: ${f.laundry}`,
    f.parking && `Parking: ${f.parking}`,
    (f.heating || f.cooling) && `Heating / cooling: ${[f.heating, f.cooling].filter(Boolean).join(" · ")}`,
    f.appliances.length && `Appliances: ${f.appliances.join(", ")}`,
    pets && `Pets: ${pets}${petMoney ? ` (${petMoney})` : ""}${f.pet_policy ? `. ${f.pet_policy}` : ""}`,
    yesNo(f.smoking_allowed) !== null && `Smoking: ${yesNo(f.smoking_allowed) ? "allowed" : "not allowed"}`,
    f.amenities && `Also: ${f.amenities}`,
    f.school_district && `School district: ${f.school_district}`,
    f.photos_url && `Photos: ${f.photos_url}`,
  ].filter(Boolean);
  return [
    f.listing_title || unitName(u),
    `${unitName(u)}, ${u.properties?.city ?? ""}, ${u.properties?.state ?? "WI"}`,
    facts.join(" · "),
    "",
    f.listing_description.trim(),
    "",
    "Details",
    ...details.map((x) => `• ${x}`),
    "",
    `Contact ${SITE.name}: ${SITE.phone}`,
  ]
    .filter((x, i, a) => !(x === "" && a[i - 1] === ""))
    .join("\n")
    .trim();
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const t = document.createElement("textarea");
    t.value = text;
    document.body.appendChild(t);
    t.select();
    const ok = document.execCommand("copy");
    t.remove();
    return ok;
  }
}

export default function StaffUnit() {
  const { id = "" } = useParams();
  const data = useQuery<Data>(async () => {
    const u = await supabase
      .from("units")
      .select("*, properties(id, address, city, state, zip, kind, owners(id, name)), leases(*, lease_tenants(tenants(id, full_name, email, phone)))")
      .eq("id", id)
      .single();
    if (u.error) return { data: null, error: u.error };
    const [s, w, d] = await Promise.all([
      supabase.from("unit_showing").select("instructions").eq("unit_id", id).maybeSingle(),
      supabase.from("work_orders").select("*").eq("unit_id", id).order("opened_on", { ascending: false }).limit(30),
      supabase
        .from("documents")
        .select("*")
        .or(`unit_id.eq.${id},and(property_id.eq.${(u.data as { property_id: string }).property_id},unit_id.is.null)`)
        .order("created_at", { ascending: false }),
    ]);
    const error = s.error ?? w.error ?? d.error;
    if (error) return { data: null, error };
    const docs = (d.data ?? []) as DocumentRow[];
    let links = new Map<string, string>();
    try {
      links = await signedLinks(docs);
    } catch {
      /* list still shows */
    }
    return {
      data: {
        unit: u.data as unknown as UnitFull,
        showing: (s.data as { instructions: string | null } | null)?.instructions ?? "",
        workOrders: (w.data ?? []) as WorkOrder[],
        docs,
        links,
      },
      error: null,
    };
  }, [id]);

  if (!data.data) return <Loading error={data.error} loading={data.loading} />;
  return <UnitView key={data.data.unit.id} d={data.data} reload={data.reload} />;
}

function UnitView({ d, reload }: { d: Data; reload: () => void }) {
  const head = useStickyHead();
  const u = d.unit;
  const p = u.properties;
  const [f, setF] = useState<Form>(() => toForm(u));
  const [showing, setShowing] = useState(d.showing);
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const set = (k: keyof Form, v: string | string[]) => setF((x) => ({ ...x, [k]: v }));
  const toggle = (k: "utilities_included" | "appliances", v: string) =>
    setF((x) => ({ ...x, [k]: x[k].includes(v) ? x[k].filter((y) => y !== v) : [...x[k], v] }));

  const lease = currentLease(u);
  const leases = [...u.leases].sort((a, b) => Number(a.status === "ended") - Number(b.status === "ended") || b.start_date.localeCompare(a.start_date));
  const fullAddress = p ? `${p.address}, ${p.city}, ${p.state} ${p.zip ?? ""}`.trim() : "";
  const text = listingText(u, f);

  async function save() {
    setBusy(true);
    setOk(null);
    setError(null);
    const row: Record<string, unknown> = { status: f.status, available_on: f.available_on || null, utilities_included: f.utilities_included, appliances: f.appliances };
    for (const k of TEXT) row[k] = k === "label" ? f.label.trim() : f[k].trim() || null;
    for (const k of NUM) row[k] = f[k] === "" ? null : Number(f[k]);
    for (const k of TRI) row[k] = f[k] === "" ? null : f[k] === "yes";
    row.pets_allowed = row.dogs_allowed === null && row.cats_allowed === null ? null : !!(row.dogs_allowed || row.cats_allowed);
    if (f.status === "listed" && !f.asking_rent) {
      setBusy(false);
      return setError("Add an asking rent before setting the unit to Listed.");
    }
    const [a, b] = await Promise.all([
      supabase.from("units").update(row).eq("id", u.id),
      supabase.from("unit_showing").upsert({ unit_id: u.id, instructions: showing.trim() || null, updated_at: new Date().toISOString() }),
    ]);
    setBusy(false);
    const err = a.error ?? b.error;
    if (err) return setError(err.message);
    setOk(f.status === "listed" ? "Saved. It's live on the rentals page." : "Saved.");
    reload();
  }

  async function doCopy(what: string, value: string) {
    if (await copy(value)) {
      setCopied(what);
      window.setTimeout(() => setCopied((c) => (c === what ? null : c)), 2000);
    }
  }

  const field = (label: string, el: ReactNode, hint?: string) => (
    <label className="field">
      <span>{label}</span>
      {el}
      {hint && <small>{hint}</small>}
    </label>
  );
  const input = (k: keyof Form, props: Record<string, unknown> = {}) => (
    <input value={f[k] as string} onChange={(e) => set(k, e.target.value)} {...props} />
  );
  const choice = (k: keyof Form, options: string[], blank = "—") => (
    <select value={f[k] as string} onChange={(e) => set(k, e.target.value)}>
      <option value="">{blank}</option>
      {options.map((o) => (
        <option key={o} value={o}>{o}</option>
      ))}
      {(f[k] as string) && !options.includes(f[k] as string) && <option value={f[k] as string}>{f[k] as string}</option>}
    </select>
  );
  const tri = (k: (typeof TRI)[number], yes: string, no: string) => (
    <select value={f[k]} onChange={(e) => set(k, e.target.value)}>
      <option value="">Not set</option>
      <option value="yes">{yes}</option>
      <option value="no">{no}</option>
    </select>
  );

  return (
    <>
      <div ref={head.ref} className={head.className}>
        <div>
          <p className="crumbs">
            <a href={withBase("/portal/properties")}>Properties</a> /{" "}
            {p && <a href={withBase(`/portal/properties/${p.id}`)}>{p.address}</a>} /
          </p>
          <h1>{u.label ? `Unit ${u.label}` : p?.address ?? "Unit"}</h1>
          <p className="sub">
            {p ? `${p.address}, ${p.city}` : ""}
            {p?.owners ? (
              <>
                {" · "}
                <a href={withBase(`/portal/owners/${p.owners.id}`)}>{p.owners.name}</a>
              </>
            ) : null}
          </p>
        </div>
        <div className="controls">
          <button className="btn btn-primary btn-sm" onClick={() => void doCopy("all", text)}>
            {copied === "all" ? "Copied ✓" : "Copy listing"}
          </button>
        </div>
      </div>

      <div className="stats">
        <div>
          <span>Status</span>
          <b>{STATUS.find((s) => s.value === u.status)?.label.split(" (")[0]}</b>
          <small>{u.status === "listed" ? <a href={withBase("/rentals")}>On the rentals page</a> : "Not listed"}</small>
        </div>
        <div>
          <span>Current rent</span>
          <b>{lease ? money(lease.rent) : "—"}</b>
          <small>{lease ? lease.lease_tenants.map((x) => x.tenants?.full_name).filter(Boolean).join(", ") || "No tenant attached" : "Vacant"}</small>
        </div>
        <div>
          <span>Market / asking</span>
          <b>{u.market_rent ? money(u.market_rent) : "—"}</b>
          <small>
            {u.asking_rent ? `Asking ${money(u.asking_rent)}` : "No asking rent set"}
            {rentFlag(u) === "missing" && <span className="mr-flag">No market rent: owners' economic occupancy leaves this unit out</span>}
            {rentFlag(u) === "stale" && <span className="mr-flag">Market rent set {fullDate(u.market_rent_updated_on)}: over a year old</span>}
          </small>
        </div>
        <div>
          <span>Lease ends</span>
          <b>{lease ? (lease.end_date ? fullDate(lease.end_date) : "Month to month") : "—"}</b>
          <small>{lease?.notice_date ? `Notice given ${fullDate(lease.notice_date)}` : u.available_on ? `Available ${fullDate(u.available_on)}` : ""}</small>
        </div>
      </div>

      <DocumentsPanel
        docs={d.docs}
        empty="No documents for this unit yet. Add lease paperwork from the lease's page."
        context={(doc) => (doc.lease_id ? <a href={withBase(`/portal/leases/${doc.lease_id}`)}>lease</a> : null)}
        onDelete={(doc) => void staffDelete(doc).then(reload, (e: Error) => alert(e.message))}
        upload={{
          kinds: PROPERTY_KINDS,
          hint: "Lease paperwork goes on the lease's page; invoices on the Ledger entry. The owner sees everything here.",
          onUpload: async (v) => {
            await staffUpload({ propertyId: u.property_id, unitId: u.id }, v.file, { kind: v.kind, title: v.title, expiresOn: v.expiresOn });
            reload();
          },
        }}
      />

      <div className="detail-grid">
        <div className="card">
          <h2>Tenants</h2>
          {!lease && <p className="muted">Vacant.</p>}
          {lease && (
            <>
              <ul className="plain-list">
                {lease.lease_tenants.map((x) =>
                  x.tenants ? (
                    <li key={x.tenants.id}>
                      <a href={withBase(`/portal/tenants/${x.tenants.id}`)}>{x.tenants.full_name}</a>
                      {x.tenants.phone && <> · <a href={`tel:${x.tenants.phone.replace(/[^\d+]/g, "")}`}>{x.tenants.phone}</a></>}
                      {x.tenants.email && <> · <a href={`mailto:${x.tenants.email}`}>{x.tenants.email}</a></>}
                    </li>
                  ) : null,
                )}
              </ul>
              <p className="muted" style={{ fontSize: ".88rem", marginTop: 8 }}>
                {fullDate(lease.start_date)} – {lease.end_date ? fullDate(lease.end_date) : "month to month"} · rent {money(lease.rent)} · deposit{" "}
                {money(lease.deposit)} · <LeaseTag status={lease.status} />
              </p>
              <p style={{ marginTop: 6 }}>
                <a href={withBase(`/portal/leases/${lease.id}`)}>Open the lease →</a>
              </p>
            </>
          )}
          {leases.length > (lease ? 1 : 0) && (
            <details style={{ marginTop: 10 }}>
              <summary>Lease history ({leases.length})</summary>
              <ul className="plain-list">
                {leases.map((l) => (
                  <li key={l.id}>
                    <a href={withBase(`/portal/leases/${l.id}`)}>{fullDate(l.start_date)} – {l.end_date ? fullDate(l.end_date) : "m-t-m"}</a> · {money(l.rent)} ·{" "}
                    {l.lease_tenants.map((x) => x.tenants?.full_name).filter(Boolean).join(", ") || "—"} · {l.status === "ended" ? "ended" : "current"}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        <div className="card">
          <h2>Location</h2>
          {fullAddress ? <MapEmbed address={fullAddress} height={220} /> : <p className="muted">No address.</p>}
        </div>
      </div>

      <div className="card listing-card">
        <div className="card-head">
          <h2>Listing details</h2>
          <span className="muted">Saved with the unit, so next time you only update what changed.</span>
        </div>

        <h3>The basics</h3>
        <div className="form">
          <div className="row">
            {field("Status", (
              <select value={f.status} onChange={(e) => set("status", e.target.value)}>
                {STATUS.map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            ))}
            {field("Unit label", input("label", { placeholder: "A, 2, Upper…", maxLength: 40 }), "Blank for a single-family house.")}
            {field("Bedrooms", input("beds", { type: "number", step: "0.5", min: 0 }))}
            {field("Bathrooms", input("baths", { type: "number", step: "0.5", min: 0 }))}
            {field("Square feet", input("sqft", { type: "number", step: "1", min: 0 }))}
            {field("Floor / level", input("floor_level", { placeholder: "Upper, lower, 2nd floor…", maxLength: 40 }))}
          </div>
        </div>

        <h3>Price and terms</h3>
        <div className="form">
          <div className="row">
            {field("Asking rent", input("asking_rent", { type: "number", step: "1", min: 0 }), "Needed to list it.")}
            {field(
              "Market rent",
              input("market_rent", { type: "number", step: "1", min: 0 }),
              `What it would rent for today, from comparable rentals. Used for owners' economic occupancy. ${
                u.market_rent_updated_on ? `Last changed ${fullDate(u.market_rent_updated_on)}.` : "Not set yet."
              }`,
            )}
            {field("Security deposit", input("deposit_amount", { type: "number", step: "1", min: 0 }))}
            {field("Application fee", input("application_fee", { type: "number", step: "1", min: 0 }), "Wisconsin caps what you can charge for screening.")}
            {field("Available", input("available_on", { type: "date" }))}
            {field("Lease terms", input("lease_terms", { placeholder: "12 months; 6 months at $50 more", maxLength: 200 }))}
          </div>
        </div>

        <h3>Headline and description</h3>
        <div className="form">
          {field(
            "Headline",
            <span className="copy-row">
              {input("listing_title", { placeholder: "Bright 2-bed upper with garage parking", maxLength: 200 })}
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => void doCopy("title", f.listing_title)} disabled={!f.listing_title}>
                {copied === "title" ? "Copied ✓" : "Copy"}
              </button>
            </span>,
          )}
          {field(
            "Description",
            <>
              <textarea
                className="listing-desc"
                value={f.listing_description}
                onChange={(e) => set("listing_description", e.target.value)}
                maxLength={8000}
                placeholder="What a renter should know: layout, light, updates, the neighborhood, what's nearby."
              />
              <span className="copy-row" style={{ justifyContent: "space-between" }}>
                <small className="muted">{f.listing_description.length} characters</small>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={() => void doCopy("desc", f.listing_description)}
                  disabled={!f.listing_description}
                >
                  {copied === "desc" ? "Copied ✓" : "Copy description"}
                </button>
              </span>
            </>,
          )}
        </div>

        <h3>Utilities and features</h3>
        <fieldset className="checks">
          <legend>Utilities included in rent</legend>
          {UTILITIES.map((x) => (
            <label className="check" key={x}>
              <input type="checkbox" checked={f.utilities_included.includes(x)} onChange={() => toggle("utilities_included", x)} />
              <span>{x}</span>
            </label>
          ))}
        </fieldset>
        <fieldset className="checks">
          <legend>Appliances</legend>
          {APPLIANCES.map((x) => (
            <label className="check" key={x}>
              <input type="checkbox" checked={f.appliances.includes(x)} onChange={() => toggle("appliances", x)} />
              <span>{x}</span>
            </label>
          ))}
        </fieldset>
        <div className="form">
          <div className="row">
            {field("Laundry", choice("laundry", LAUNDRY))}
            {field("Heating", choice("heating", HEATING))}
            {field("Cooling", choice("cooling", COOLING))}
            {field("Parking", input("parking", { placeholder: "1-car garage stall, street", maxLength: 200 }))}
            {field("School district", input("school_district", { placeholder: "Waukesha School District", maxLength: 120 }))}
          </div>
          {field("Other features", <textarea value={f.amenities} onChange={(e) => set("amenities", e.target.value)} maxLength={2000} placeholder="Hardwood floors, basement storage, fenced yard, new windows…" />)}
        </div>

        <h3>Pets and smoking</h3>
        <div className="form">
          <div className="row">
            {field("Dogs", tri("dogs_allowed", "Considered", "No dogs"))}
            {field("Cats", tri("cats_allowed", "Considered", "No cats"))}
            {field("Pet deposit", input("pet_deposit", { type: "number", step: "1", min: 0 }))}
            {field("Pet rent / month", input("pet_rent", { type: "number", step: "1", min: 0 }))}
            {field("Smoking", tri("smoking_allowed", "Allowed", "Not allowed"))}
          </div>
          {field("Pet policy", input("pet_policy", { placeholder: "One pet up to 40 lb; no aggressive breeds per insurance", maxLength: 1000 }), "Service and assistance animals aren't pets and can't be charged pet fees.")}
        </div>

        <h3>Photos and links</h3>
        <div className="form">
          <div className="row">
            {field("Photo album link", input("photos_url", { placeholder: "Google Photos or Drive album", maxLength: 500 }))}
            {field("Live listing link", input("listing_url", { placeholder: "Zillow listing URL", maxLength: 500 }), "Private. For your reference.")}
          </div>
          {field(
            "Showing instructions (private)",
            <textarea value={showing} onChange={(e) => setShowing(e.target.value)} maxLength={2000} placeholder="Lockbox code, which door, tenant notice needed, dog in unit…" />,
            "Only staff can see this. Never shown to owners, tenants or the public.",
          )}
        </div>

        <FormMessage ok={ok} error={error} />
        <div className="btn-row">
          <button className="btn btn-primary btn-sm" onClick={() => void save()} disabled={busy}>
            {busy ? "Saving…" : "Save listing details"}
          </button>
          {f.listing_url && (
            <a className="btn btn-ghost btn-sm" href={/^https?:/i.test(f.listing_url) ? f.listing_url : `https://${f.listing_url}`} target="_blank" rel="noopener noreferrer">
              Open live listing
            </a>
          )}
        </div>
      </div>

      <InspectionsCard unitId={u.id} staff />

      <LeasingLog unitId={u.id} listed={u.status === "listed"} />

      <div className="card">
        <div className="card-head">
          <h2>Listing text, ready to paste</h2>
          <button className="btn btn-primary btn-xs" onClick={() => void doCopy("all", text)}>
            {copied === "all" ? "Copied ✓" : "Copy all"}
          </button>
        </div>
        <p className="muted" style={{ fontSize: ".85rem" }}>
          Built from the fields above as you type (unsaved changes included). Paste it into Zillow, Facebook Marketplace or Craigslist.
        </p>
        <pre className="listing-preview">{text}</pre>
      </div>

      <div className="card">
        <h2>Work orders</h2>
        {d.workOrders.length === 0 && <p className="muted">None for this unit.</p>}
        {d.workOrders.length > 0 && (
          <div className="tbl-wrap">
            <table className="tbl rt">
              <thead>
                <tr>
                  <th>Opened</th>
                  <th>Work order</th>
                  <th>Vendor</th>
                  <th className="n">Cost</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {d.workOrders.map((w) => {
                  const open = w.status !== "closed" && w.status !== "declined";
                  return (
                    <tr key={w.id}>
                      <td data-label="Opened"><div className="cell">{shortDate(w.opened_on)}</div></td>
                      <td data-label="Work order">
                        <div className="cell">
                          {w.title}
                          <span className="cell-sub">{w.number ? `${w.number} · ` : ""}{w.category}</span>
                        </div>
                      </td>
                      <td data-label="Vendor"><div className="cell">{w.vendor ?? <span className="muted">—</span>}</div></td>
                      <td data-label="Cost" className="n"><div className="cell">{w.cost !== null ? acct(Number(w.cost)) : w.bid_amount !== null ? `bid ${acct(Number(w.bid_amount))}` : "—"}</div></td>
                      <td data-label="Status">
                        <div className="cell">
                          <WorkOrderTag status={w.status} closedOn={w.closed_on} /> {open && w.priority && <PriorityTag priority={w.priority} />}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

    </>
  );
}
