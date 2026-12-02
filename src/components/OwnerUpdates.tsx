// How an owner hears from DH: their email setting, and a preview of this week's Monday summary.
import { useState } from "react";
import { supabase } from "../lib/supabase";
import { FormMessage } from "./Forms";

export type NotifyMode = "all" | "weekly" | "decisions";

export const NOTIFY_OPTIONS: { value: NotifyMode; label: string; detail: string }[] = [
  {
    value: "all",
    label: "Everything as it happens",
    detail: "An email when a repair is opened, scheduled and finished, when rent is late, when a lease is 90 days from ending, when we pay you, and a Monday summary.",
  },
  {
    value: "weekly",
    label: "A weekly summary",
    detail: "Decisions, payouts, statements and freeze alerts right away; everything else in one email on Monday morning.",
  },
  {
    value: "decisions",
    label: "Only what needs me",
    detail: "Decisions, payouts and your monthly statement, plus a short Monday update while a unit is for rent. No Monday summary.",
  },
];

export default function OwnerUpdates({
  ownerId,
  mode,
  email,
  staff,
  onSaved,
}: {
  ownerId: string;
  mode: NotifyMode;
  email: string | null;
  staff: boolean;
  onSaved?: () => void;
}) {
  const [pick, setPick] = useState<NotifyMode>(mode);
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string[] | null>(null);

  async function save(next: NotifyMode) {
    setPick(next);
    setBusy(true);
    setOk(null);
    setError(null);
    const res = staff
      ? await supabase.from("owners").update({ notify_mode: next }).eq("id", ownerId)
      : await supabase.rpc("set_my_notify_mode", { p_mode: next });
    setBusy(false);
    if (res.error) return setError(res.error.message);
    setOk("Saved.");
    onSaved?.();
  }

  async function showPreview() {
    setError(null);
    const res = await supabase.rpc("owner_digest_lines", { p_owner: ownerId });
    if (res.error) return setError(res.error.message);
    setPreview((res.data ?? []) as string[]);
  }

  async function sendNow() {
    if (!window.confirm(`Email this week's summary to ${email} now?`)) return;
    setBusy(true);
    setError(null);
    const res = await supabase.rpc("send_owner_digest_now", { p_owner: ownerId });
    setBusy(false);
    if (res.error) return setError(res.error.message);
    setOk(res.data ? `Sent to ${email}.` : "No email address on file.");
  }

  return (
    <div className="card owner-updates">
      <h2>Email updates</h2>
      <p className="muted" style={{ fontSize: ".9rem" }}>
        {staff ? "How this owner hears from you" : "How you'd like to hear from us"}
        {email ? ` at ${email}.` : ". Add an email address first."}
      </p>
      <div className="notify-options" role="radiogroup" aria-label="Email updates">
        {NOTIFY_OPTIONS.map((o) => (
          <label key={o.value} className={pick === o.value ? "notify-option on" : "notify-option"}>
            <input
              type="radio"
              name={`notify-${ownerId}`}
              value={o.value}
              checked={pick === o.value}
              disabled={busy}
              onChange={() => void save(o.value)}
            />
            <span>
              <b>{o.label}</b>
              <small>{o.detail}</small>
            </span>
          </label>
        ))}
      </div>
      <FormMessage ok={ok} error={error} />
      <div className="btn-row">
        <button className="btn btn-ghost btn-sm" onClick={() => void (preview ? setPreview(null) : showPreview())}>
          {preview ? "Hide preview" : "Preview this week's summary"}
        </button>
        {staff && email && (
          <button className="btn btn-ghost btn-sm" onClick={() => void sendNow()} disabled={busy}>
            Send it now
          </button>
        )}
      </div>
      {preview && (
        <div className="digest-preview">
          {preview.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
      )}
    </div>
  );
}
