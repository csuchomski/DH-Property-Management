import { useState, type FormEvent } from "react";
import { Field, FormMessage, formValues, orNull } from "../../components/Forms";
import MapEmbed from "../../components/MapEmbed";
import { withBase } from "../../lib/base";
import { SITE } from "../../lib/site";
import { supabase, supabaseConfigured } from "../../lib/supabase";
import { usePageTitle } from "../../lib/usePageTitle";

type Who = "question" | "tenant" | "applicant" | "vendor" | "other";

const WHO: { id: Who; label: string }[] = [
  { id: "question", label: "A property owner" },
  { id: "tenant", label: "A current tenant" },
  { id: "applicant", label: "Looking to rent" },
  { id: "vendor", label: "A contractor or vendor" },
  { id: "other", label: "Something else" },
];

const placeholder = (s: string) => s.startsWith("[");

function Guidance({ who }: { who: Who }) {
  if (who === "question")
    return (
      <div className="contact-guide">
        <p>
          Want a number for your property? The <a href={withBase("/#quote")}>quote form</a> gets you a rent estimate and
          expense model within a day. For anything else, such as switching managers or how we'd handle a situation, ask
          below.
        </p>
      </div>
    );
  if (who === "tenant")
    return (
      <div className="contact-guide">
        <p>
          <b>Emergency</b> (no heat, flooding, gas smell, no water): call <a href={SITE.phoneHref}>{SITE.phone}</a> and
          press 1, day or night. Don't use this form.
        </p>
        <p>
          <b>Repairs</b> go fastest through <a href={withBase("/portal/maintenance")}>the tenant portal</a>, where you can
          add photos and track the work. <b>Rent questions</b>: see <a href={withBase("/tenants#pay")}>paying rent</a>.
          For anything else, write below.
        </p>
      </div>
    );
  if (who === "applicant")
    return (
      <div className="contact-guide">
        <p>
          See what's open on <a href={withBase("/rentals")}>available rentals</a>, where you can apply online. Questions
          about a listing, a showing or our criteria? Ask below and include the address.
        </p>
      </div>
    );
  if (who === "vendor")
    return (
      <div className="contact-guide">
        <p>
          We're always looking for licensed, insured trades who answer the phone. Tell us your trade, the area you cover
          and your rates; we'll ask for your W-9 and certificate of insurance before the first job.
        </p>
      </div>
    );
  return null;
}

export default function Contact() {
  usePageTitle("Contact us");
  const [who, setWho] = useState<Who>("question");
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const v = formValues(form);
    if (v.website) return; // honeypot
    if (!supabaseConfigured) {
      setError(`The form isn't connected yet. Call ${SITE.phone} instead.`);
      return;
    }
    setBusy(true);
    setError(null);
    setOk(null);
    const { error } = await supabase.from("quote_requests").insert({
      name: v.name,
      email: v.email,
      phone: orNull(v.phone),
      service: who,
      addresses: orNull(v.address),
      message: orNull(v.message),
    });
    setBusy(false);
    if (error) {
      setError(`That didn't go through (${error.message}). Try again, or call ${SITE.phone}.`);
    } else {
      form.reset();
      setOk("Got it. We reply within one business day, usually sooner.");
    }
  }

  const office = `${SITE.officeLines.join(", ")}`;

  return (
    <>
      <div className="hero hero-sm">
        <div className="wrap">
          <div style={{ maxWidth: "62ch" }}>
            <span className="kicker">Contact us</span>
            <h1 style={{ fontSize: "clamp(2.1rem,5.2vw,3.3rem)" }}>Call, write or stop by</h1>
            <p className="lede">A person answers the phone during office hours, and the emergency line runs around the clock.</p>
          </div>
        </div>
      </div>

      <section>
        <div className="wrap">
          <div className="contact-cards">
            <div className="pay">
              <h3>Phone</h3>
              <p><a className="contact-big" href={SITE.phoneHref}>{SITE.phone}</a></p>
              <p className="meta">Press 1 for a maintenance emergency, 24/7</p>
            </div>
            <div className="pay">
              <h3>Email</h3>
              <p>
                {placeholder(SITE.email) ? <span className="contact-big">{SITE.email}</span> : <a className="contact-big" href={`mailto:${SITE.email}`}>{SITE.email}</a>}
              </p>
              <p className="meta">Replies within one business day</p>
            </div>
            <div className="pay">
              <h3>Hours</h3>
              {SITE.hours.map((h) => (
                <p key={h}>{h}</p>
              ))}
            </div>
          </div>

          <div className="contact-grid">
            <div>
              <h2>Send us a message</h2>
              <fieldset className="who-pick">
                <legend>I am…</legend>
                <div className="who-opts">
                  {WHO.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      className={who === w.id ? "on" : undefined}
                      aria-pressed={who === w.id}
                      onClick={() => {
                        setWho(w.id);
                        setOk(null);
                      }}
                    >
                      {w.label}
                    </button>
                  ))}
                </div>
              </fieldset>
              <Guidance who={who} />
              <form className="form" onSubmit={submit} style={{ marginTop: 18 }}>
                <div className="row">
                  <Field label="Your name">
                    <input name="name" required maxLength={200} autoComplete="name" />
                  </Field>
                  <Field label="Email">
                    <input name="email" type="email" required maxLength={320} autoComplete="email" />
                  </Field>
                </div>
                <div className="row">
                  <Field label="Phone">
                    <input name="phone" type="tel" maxLength={40} autoComplete="tel" />
                  </Field>
                  <Field label={who === "vendor" ? "Your trade and area (optional)" : "Property address (optional)"}>
                    <input name="address" maxLength={400} />
                  </Field>
                </div>
                <Field label="Message">
                  <textarea name="message" required maxLength={4000} />
                </Field>
                <label className="hp" aria-hidden="true">
                  Website <input name="website" tabIndex={-1} autoComplete="off" />
                </label>
                <FormMessage ok={ok} error={error} />
                <div className="btn-row">
                  <button className="btn btn-primary" type="submit" disabled={busy}>
                    {busy ? "Sending…" : "Send message"}
                  </button>
                </div>
              </form>
            </div>

            <div className="contact-side">
              <div className="block" style={{ marginTop: 0 }}>
                <h3>Office</h3>
                <p>{SITE.officeLines.map((l) => <span key={l} style={{ display: "block" }}>{l}</span>)}</p>
                <p className="muted-s">Drop-offs welcome during office hours. Call ahead if you want to meet.</p>
                <h3 style={{ marginTop: 18 }}>Mailing address</h3>
                <p>{SITE.mailingLines.map((l) => <span key={l} style={{ display: "block" }}>{l}</span>)}</p>
                <p className="muted-s">Rent checks and notices go here, payable to {SITE.name}.</p>
              </div>
              <div style={{ marginTop: 16 }}>
                <MapEmbed address={office} height={240} />
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
