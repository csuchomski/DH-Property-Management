// Staff: everyone who has signed in, what each account can see, and changing that.
import { useState } from "react";
import { FormMessage } from "../../../components/Forms";
import { Loading } from "../../../components/Status";
import { useAuth } from "../../../lib/auth";
import { withBase } from "../../../lib/base";
import { shortDate } from "../../../lib/format";
import { supabase } from "../../../lib/supabase";
import { useQuery } from "../../../lib/useQuery";

type Role = "owner" | "tenant" | "staff";

interface Account {
  id: string;
  email: string | null;
  full_name: string | null;
  role: Role | null;
  owner_id: string | null;
  tenant_id: string | null;
  created_at: string;
}
interface Person {
  id: string;
  name: string;
  email: string | null;
}
interface Data {
  accounts: Account[];
  owners: Person[];
  tenants: Person[];
}

const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

const ACCESS: { value: Role | "none"; label: string; detail: string }[] = [
  { value: "owner", label: "Owner", detail: "Sees one owner's properties, statements, repairs and documents." },
  { value: "tenant", label: "Tenant", detail: "Sees one tenant's lease, maintenance requests and documents." },
  { value: "staff", label: "Staff", detail: "Full access to every record, the trust account and settings." },
  { value: "none", label: "No access", detail: "Can sign in but only sees a “not linked yet” message." },
];

export default function StaffAccounts() {
  const { profile } = useAuth();
  const data = useQuery<Data>(async () => {
    const [a, o, t] = await Promise.all([
      supabase.from("profiles").select("id, email, full_name, role, owner_id, tenant_id, created_at").order("created_at", { ascending: false }),
      supabase.from("owners").select("id, name, email").order("name"),
      supabase.from("tenants").select("id, full_name, email").order("full_name"),
    ]);
    const error = a.error ?? o.error ?? t.error;
    if (error) return { data: null, error };
    return {
      data: {
        accounts: (a.data ?? []) as Account[],
        owners: (o.data ?? []) as Person[],
        tenants: ((t.data ?? []) as { id: string; full_name: string; email: string | null }[]).map((x) => ({ id: x.id, name: x.full_name, email: x.email })),
      },
      error: null,
    };
  }, []);
  const [editing, setEditing] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const d = data.data;
  const unlinked = d?.accounts.filter((a) => !a.role) ?? [];
  const linked = d?.accounts.filter((a) => a.role) ?? [];

  const row = (a: Account) => (
    <AccountRow
      key={a.id}
      a={a}
      d={d!}
      self={a.id === profile?.id}
      open={editing === a.id}
      justSaved={saved === a.id}
      onEdit={() => {
        setSaved(null);
        setEditing(editing === a.id ? null : a.id);
      }}
      onSaved={() => {
        setEditing(null);
        setSaved(a.id);
        data.reload();
      }}
    />
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Accounts</h1>
          <p className="sub">
            Everyone who has signed in to the portal, and what each one can see. Owners and tenants are connected
            automatically when they sign in with the email on their record; use this page for the ones that aren't, or to
            add staff.
          </p>
        </div>
      </div>
      <Loading error={data.error} loading={data.loading && !d} />
      {d && (
        <>
          {unlinked.length > 0 && (
            <div className="card">
              <h2>Waiting for access ({unlinked.length})</h2>
              <p className="muted sm">
                Signed in, but their email doesn't match any owner or tenant record, so they can't see anything yet.
              </p>
              <ul className="acct-list">{unlinked.map(row)}</ul>
            </div>
          )}
          <div className="card">
            <h2>Accounts with access ({linked.length})</h2>
            {linked.length === 0 && <p className="muted">None yet.</p>}
            <ul className="acct-list">{linked.map(row)}</ul>
          </div>
        </>
      )}
    </>
  );
}

function describe(a: Account, d: Data) {
  const owner = d.owners.find((o) => o.id === a.owner_id);
  const tenant = d.tenants.find((t) => t.id === a.tenant_id);
  if (a.role === "staff") return <>Staff · full access</>;
  if (a.role === "owner")
    return owner ? (
      <>
        Owner portal for <a href={withBase(`/portal/owners/${owner.id}`)}>{owner.name}</a>
      </>
    ) : (
      <>Owner portal (record missing)</>
    );
  if (a.role === "tenant")
    return tenant ? (
      <>
        Tenant portal for <a href={withBase(`/portal/tenants/${tenant.id}`)}>{tenant.name}</a>
      </>
    ) : (
      <>Tenant portal (record missing)</>
    );
  return <>No access yet</>;
}

function AccountRow({
  a,
  d,
  self,
  open,
  justSaved,
  onEdit,
  onSaved,
}: {
  a: Account;
  d: Data;
  self: boolean;
  open: boolean;
  justSaved: boolean;
  onEdit: () => void;
  onSaved: () => void;
}) {
  const owner = d.owners.find((o) => o.id === a.owner_id);
  const tenant = d.tenants.find((t) => t.id === a.tenant_id);
  const record = a.role === "owner" ? owner : a.role === "tenant" ? tenant : null;
  const mismatch = record && record.email && !same(record.email, a.email);
  const match = !a.role ? d.owners.find((o) => same(o.email, a.email)) ?? d.tenants.find((t) => same(t.email, a.email)) : null;

  return (
    <li className={`acct${open ? " open" : ""}${!a.role ? " unlinked" : ""}`}>
      <div className="acct-row">
        <div className="acct-who">
          <span className="acct-name">
            <b>{a.full_name || a.email}</b>
            {a.full_name && <span className="muted"> · {a.email}</span>}
            {self && <> <span className="tag">You</span></>}
          </span>
          <span className="acct-what">
            <span className={`tag ${a.role === "staff" ? "trade" : a.role ? "ok" : "warn"}`}>{a.role ? a.role[0].toUpperCase() + a.role.slice(1) : "No access"}</span>{" "}
            {describe(a, d)}
          </span>
          <span className="muted sm">
            First signed in {shortDate(a.created_at.slice(0, 10))}
            {mismatch && <> · <span className="acct-warn">record's email is {record!.email}</span></>}
            {match && <> · email matches {match.name}</>}
          </span>
          {justSaved && <span className="form-msg ok acct-saved">Saved.</span>}
        </div>
        <button className={`btn btn-xs ${open ? "btn-ghost" : "btn-primary"}`} onClick={onEdit} aria-expanded={open}>
          {open ? "Close" : "Edit access"}
        </button>
      </div>
      {open && <AccountEditor a={a} d={d} self={self} onSaved={onSaved} onCancel={onEdit} />}
    </li>
  );
}

function AccountEditor({ a, d, self, onSaved, onCancel }: { a: Account; d: Data; self: boolean; onSaved: () => void; onCancel: () => void }) {
  const ownerMatch = d.owners.find((o) => same(o.email, a.email));
  const tenantMatch = d.tenants.find((t) => same(t.email, a.email));
  const [name, setName] = useState(a.full_name ?? "");
  const [access, setAccess] = useState<Role | "none">(a.role ?? (ownerMatch ? "owner" : tenantMatch ? "tenant" : "none"));
  const [ownerId, setOwnerId] = useState(a.owner_id ?? ownerMatch?.id ?? "");
  const [tenantId, setTenantId] = useState(a.tenant_id ?? tenantMatch?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const missing = (access === "owner" && !ownerId) || (access === "tenant" && !tenantId);
  const sorted = (list: Person[], match?: Person) => (match ? [match, ...list.filter((x) => x.id !== match.id)] : list);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (missing) return setError(access === "owner" ? "Choose which owner this account belongs to." : "Choose which tenant this account belongs to.");
    setBusy(true);
    setError(null);
    const { error } = await supabase
      .from("profiles")
      .update({
        full_name: name.trim() || null,
        role: access === "none" ? null : access,
        owner_id: access === "owner" ? ownerId : null,
        tenant_id: access === "tenant" ? tenantId : null,
      })
      .eq("id", a.id);
    setBusy(false);
    if (error) return setError(error.message);
    onSaved();
  }

  return (
    <form className="acct-editor" onSubmit={(e) => void save(e)}>
      <h3>
        Editing <span className="acct-email">{a.email}</span>
      </h3>
      <label className="field">
        <span>Name shown in the portal (optional)</span>
        <input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} placeholder={a.email ?? ""} />
      </label>

      <fieldset className="access-pick">
        <legend>What can this account see?</legend>
        {self && <p className="muted sm">This is your own account, so its access can't be changed here (you'd lock yourself out).</p>}
        <div className="access-options">
          {ACCESS.map((o) => (
            <label key={o.value} className={`access-opt${access === o.value ? " on" : ""}${self && o.value !== "staff" ? " off" : ""}`}>
              <input
                type="radio"
                name={`access-${a.id}`}
                value={o.value}
                checked={access === o.value}
                disabled={self}
                onChange={() => setAccess(o.value)}
              />
              <span>
                <b>{o.label}</b>
                <small>{o.detail}</small>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {access === "owner" && (
        <label className="field">
          <span>Which owner?</span>
          <select value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
            <option value="">Choose an owner…</option>
            {sorted(d.owners, ownerMatch).map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
                {o.id === ownerMatch?.id ? " (email matches)" : o.email ? ` (${o.email})` : ""}
              </option>
            ))}
          </select>
          <small>They'll see this owner's portfolio. More than one account can belong to the same owner.</small>
        </label>
      )}
      {access === "tenant" && (
        <label className="field">
          <span>Which tenant?</span>
          <select value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
            <option value="">Choose a tenant…</option>
            {sorted(d.tenants, tenantMatch).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.id === tenantMatch?.id ? " (email matches)" : t.email ? ` (${t.email})` : ""}
              </option>
            ))}
          </select>
          <small>They'll see this tenant's lease and requests.</small>
        </label>
      )}
      {access === "staff" && !self && (
        <p className="notice sm">Staff can see and change everything, including owners' money. Only give this to people who work for you.</p>
      )}

      <FormMessage error={error} />
      <div className="btn-row">
        <button className="btn btn-primary btn-sm" disabled={busy}>
          {busy ? "Saving…" : "Save changes"}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
