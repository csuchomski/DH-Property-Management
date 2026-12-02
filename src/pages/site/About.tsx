import { withBase } from "../../lib/base";
import { SITE } from "../../lib/site";
import { usePageTitle } from "../../lib/usePageTitle";

const PRINCIPLES = [
  {
    h: "Small portfolios are the whole point",
    p: "No door minimum. A one-duplex owner gets the same statements, portal and maintenance line as anyone else.",
  },
  {
    h: "Your money stays your money",
    p: "Rent and deposits go into a client trust account, on your own ledger, reconciled to the penny every month.",
  },
  {
    h: "You see everything",
    p: "Every rent payment, bill, work order and document is in the owner portal the day it happens, not in a year-end surprise.",
  },
  {
    h: "No surprise spending",
    p: "Anything above your approval threshold comes to you with a bid before work starts. No markup on repairs.",
  },
  {
    h: "Close enough to show up",
    p: "We only take properties inside a radius we can drive the same day. Outside it, we'll say so and point you elsewhere.",
  },
  {
    h: "Easy to leave",
    p: "Thirty days' notice after the first year, no penalty, and your records handed over in a format the next manager can load.",
  },
];

function initials(name: string) {
  if (name.startsWith("[")) return "DH";
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

export default function About() {
  usePageTitle("About us");
  const f = SITE.founder;
  return (
    <>
      <div className="hero hero-sm">
        <div className="wrap">
          <div style={{ maxWidth: "62ch" }}>
            <span className="kicker">About us</span>
            <h1 style={{ fontSize: "clamp(2.1rem,5.2vw,3.3rem)" }}>A local manager for owners the big firms turn away</h1>
            <p className="lede">
              {SITE.name} manages rentals across {SITE.counties} for owners with one unit or a handful. You deal with a
              person who knows your property, not a call center.
            </p>
          </div>
        </div>
      </div>

      <section>
        <div className="wrap">
          <div className="founder">
            <div className="founder-photo">
              {f.photo ? <img src={withBase(`/${f.photo}`)} alt={f.name} /> : <span aria-hidden="true">{initials(f.name)}</span>}
            </div>
            <div>
              <span className="kicker">Who you'll work with</span>
              <h2>{f.name}</h2>
              <p className="founder-title">{f.title}</p>
              {f.bio.map((para, i) => (
                <p key={i} className="founder-bio">{para}</p>
              ))}
              <div className="btn-row" style={{ marginTop: 24 }}>
                <a className="btn btn-primary" href={withBase("/contact")}>Get in touch</a>
                <a className="btn btn-ghost" href={SITE.phoneHref}>{SITE.phone}</a>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="steps">
        <div className="wrap">
          <span className="kicker">How we work</span>
          <h2>Six promises we put in writing</h2>
          <div className="step-grid principles">
            {PRINCIPLES.map((x) => (
              <div className="step" key={x.h}>
                <h3>{x.h}</h3>
                <p>{x.p}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section>
        <div className="wrap">
          <div className="area-grid">
            <div>
              <span className="kicker">Credentials</span>
              <h2>Licensed and accountable</h2>
              <p style={{ marginTop: 14 }}>
                Wisconsin requires a real estate license to manage rentals for other people. Ask us for proof of any of
                this before you sign; we'll send it.
              </p>
            </div>
            <div className="block" style={{ marginTop: 0 }}>
              <ul>
                <li>Wisconsin real estate broker license: {SITE.license}</li>
                <li>Client funds held in a dedicated trust account, separate from operating money</li>
                <li>Security deposits handled under Wisconsin's ATCP 134 rules, with itemized move-out statements</li>
                {SITE.memberships.map((m) => (
                  <li key={m}>Member: {m}</li>
                ))}
                <li>Equal Housing Opportunity: every applicant screened against the same written criteria</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section className="area">
        <div className="wrap">
          <span className="kicker">Where we work</span>
          <h2>Southeast Wisconsin, within a same-day drive</h2>
          <div className="area-grid">
            <div>
              <p>
                Our office is in {SITE.officeLines[1].split(",")[0]}. We cover {SITE.counties}, and we'll tell you
                straight if your property is outside the area.
              </p>
              <div className="btn-row" style={{ marginTop: 22 }}>
                <a className="btn btn-primary" href={withBase("/#area")}>See the full service area</a>
              </div>
            </div>
            <div className="area-cols">
              <span>Mukwonago</span><span>Elkhorn</span>
              <span>Waukesha</span><span>Delavan</span>
              <span>East Troy</span><span>Lake Geneva</span>
              <span>New Berlin</span><span>Whitewater</span>
              <span>Wauwatosa</span><span>Whitefish Bay</span>
            </div>
          </div>
        </div>
      </section>

      <section className="close">
        <div className="wrap">
          <span className="kicker">Next step</span>
          <h2>Tell us about your property</h2>
          <p>Send the addresses and we'll come back within a day with a rent estimate and a straight answer on whether we're a fit.</p>
          <div className="btn-row">
            <a className="btn btn-ghost" href={withBase("/#quote")}>Get a quote</a>
            <a className="btn btn-ghost" href={withBase("/contact")}>Contact us</a>
          </div>
        </div>
      </section>
    </>
  );
}
