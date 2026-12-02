# DH Property Management

Public website and owner, tenant and staff portal for DH Property Management, which manages properties for owners of 1–20 units in Waukesha, Walworth and Milwaukee counties.

The marketing pages (home, owners, tenants, sample owner reports) are ported from the design prototype. The quote form, rental listings, applications and portals are backed by Supabase.

## What's in it

| Area | Who | What it does |
| --- | --- | --- |
| `/`, `/owners`, `/tenants` | Public | Prototype pages. The quote form saves to `quote_requests`. |
| `/rentals` | Public | Lists units a staff member marked **Listed**; the application form saves to `rental_applications`. |
| `/sample-reports` | Public | The prototype's four sample reports, printable. |
| `/portal` (owner) | Owners | Rent roll, occupancy, approving or declining work orders above their threshold, monthly statements, the work order log, and a year-end Schedule E summary with CSV export. |
| `/portal` (tenant) | Tenants | Lease details, payment history, and maintenance requests with their status. |
| `/portal` (staff) | DH staff | Today view, leads, work orders, ledger, leases, units, properties, owners, tenants and sign-in accounts. |

Statements and tax summaries are calculated from the `transactions` ledger. The management fee is the owner's rate × rent and late fees collected, rounded per month. Seeding the demo data reproduces the prototype's August 2026 statement exactly: $9,365.00 collected, $1,005.48 operating, $749.20 fee, $7,610.32 net.

## Stack

- Vite + React 19 + TypeScript, React Router
- Supabase: Postgres with row level security, passwordless email sign-in
- A static build (`dist/`) that runs on any static host. `vercel.json` and `public/_redirects` send every route to `index.html`.

## Deployment

`.github/workflows/deploy-pages.yml` builds the site and publishes it to GitHub Pages on every push to `claude/upbeat-curie-v1kvq0` or `main`: https://csuchomski.github.io/DH-Property-Management/

- It builds with `BASE_PATH=/DH-Property-Management/`, because project pages are served from a sub-path. All internal links go through `withBase()` in `src/lib/base.ts`.
- It copies `index.html` to `404.html` so that links like `/portal` load the app.
- One-time setup: in the repo settings under Pages, set the source to **GitHub Actions**.
- If you move to a custom domain, drop `BASE_PATH` (or set it to `/`).

## Local development

```bash
npm install
cp .env.example .env.local   # fill in your Supabase URL and publishable (anon) key
npm run dev
```

The marketing site runs without `.env.local`. Without it, the forms and portal show a "not connected" message. `npm run build` reads `.env.production`, which points at the DH Property Management Supabase project (`tnohtkfgaaabiddukaoc`). Both values in it are public.

`npm run build` runs the typecheck and produces `dist/`.

## Supabase setup

1. **Apply the schema.** Already done on the DH Property Management project: every file in `supabase/migrations/` is applied there, and each file name starts with the version the live database recorded, so `supabase db push` sees the two as in step. For a new project, run them in order in the SQL editor, or with the CLI: `supabase link --project-ref <ref>` then `supabase db push`. When you change the live database, save the same SQL here under the version it was applied with.
2. **Demo data (optional, never in production).** `supabase/seed.sql` loads the fictional Kettle Ridge portfolio from the sample reports. Its owner is `owner.demo@example.com` and one tenant is `tenant.demo@example.com`. Change those to addresses you control if you want to sign in as them.
3. **Auth settings** (Authentication → URL Configuration): set the Site URL to where the site is hosted, and add `https://<your-domain>/portal/**` (plus `http://localhost:5173/portal/**` for development) to the redirect URLs. The email provider needs to be enabled; the portal uses one-time sign-in links.
4. **Make yourself staff.** Sign in once at `/portal`, then run in the SQL editor:
   ```sql
   update public.profiles set role = 'staff' where email = 'you@example.com';
   ```

### Sign-in email (Gmail SMTP)

Supabase's built-in sender only allows a few emails an hour, so sign-in emails go out through the company Gmail account.

1. In Google, turn on 2-Step Verification, then create an app password at https://myaccount.google.com/apppasswords (name it "Supabase").
2. In Supabase, go to Authentication → Emails → SMTP Settings and turn on custom SMTP:
   - Host `smtp.gmail.com`, port `587`
   - Username and sender email `dhpropertymgmtmke@gmail.com`, sender name `DH Property Management`
   - Password: the 16-character app password
3. Under Authentication → Rate Limits, raise "emails sent per hour" (for example to 30). Gmail allows about 500 a day.
4. Under Authentication → Emails → Templates, set the subject `Your DH Property Management sign-in link` and paste `supabase/templates/magic_link.html` into both the **Magic Link** and **Confirm signup** templates.

### Email alerts

Database triggers queue messages in `email_outbox`. The `send-emails` Edge Function (`supabase/functions/send-emails`) delivers them, and pg_cron wakes it once a minute while anything is waiting. Failed sends retry up to five times. Staff can read the outbox.

| Who | When |
| --- | --- |
| Staff (every staff account, or the list in `app_settings.staff_alert_emails`) | New tenant maintenance request (urgent ones flagged), owner approved or declined a bid, move-out notice or change, tenant upload, quote request, rental application |
| Owner | A bid needs their approval; a tenant gave notice |
| Tenant | Their request was scheduled or completed; lease, addendum or deposit statement posted; walkthrough scheduled; deposit settled |

Sender settings (Supabase → Edge Functions → Secrets):
- **Gmail:** `SMTP_USER` = `dhpropertymgmtmke@gmail.com`, `SMTP_PASS` = the Gmail app password, and `EMAIL_FROM` = `DH Property Management <dhpropertymgmtmke@gmail.com>`. `SMTP_HOST` and `SMTP_PORT` default to `smtp.gmail.com` and `465`.
- **Or an email service:** `RESEND_API_KEY`, which needs a domain verified in Resend, plus `EMAIL_FROM` on that domain. Use this if Supabase blocks the SMTP connection.

### How access works

- Every sign-in creates a `profiles` row with no role, which sees nothing.
- On sign-in the app calls `link_my_account()`. If the user's confirmed email matches an `owners.email` or `tenants.email`, the profile is linked as that owner or tenant. Staff can also link or fix accounts on the **Accounts** screen.
- Owners can read only their own properties, units, leases, tenants, work orders and ledger. Their one write action is approving or declining work orders that are waiting on them, through `decide_work_order()`.
- Tenants can read their own leases, units and receipts, and see their work orders through `my_work_orders()`, which leaves out bids, costs, vendors and owner notes. They can file requests only for units on a current lease, through `submit_maintenance_request()`.
- Anonymous visitors can submit quote requests and applications but can't read them back. They see listings only through `public_listings()`.

These rules were tested against a local Postgres 16 database with a stubbed `auth` schema, then applied to the live project and spot-checked there as the `anon` role.

## Before going live

- **Placeholders.** The phone number and office address in `src/lib/site.ts` come from the prototype and are fake (`555` number). The same number appears in the sample reports.
- **Legal copy.** The prototype flagged that the Wisconsin references (for example the 21-day deposit return, ATCP 134) need checking before use with real clients.
- **Not built yet:**
  - Online rent payment. The tenant page describes autopay, which needs a payment processor such as Stripe or your PM software.
  - Document storage for leases and invoices.
  - Owner ACH distributions.
  - Email notifications, for example to an owner when a bid needs approval or to staff on a new lead.

## Trust accounting

Rent goes into one pooled **rent trust account**; security deposits go into a separate **deposit trust account**. The
ledger keeps a balance for each owner (receipts minus disbursements on their properties):

- **Ledger categories.** Owner contributions (money in), the management-fee transfer to DH and owner payouts (money out)
  are *transfers*: they change the trust balance but never count as income or expense on statements or Schedule E.
- **No borrowing.** The database refuses any ledger entry that would take an owner's balance below zero. Record the
  rent or an owner contribution first.
- **Payouts** (Portal → Trust): each owner's balance, fee due, reserve target and the amount available. "Record" moves
  the fee to DH and records the payout in one step. Send the bank transfer yourself.
- **Month-end reconciliation** (Portal → Trust): enter each bank statement balance plus in-transit/outstanding items.
  The page checks bank vs. book vs. the sum of owner ledgers, saves the record, and prints.
- Owners see their trust balance on their overview and statements, and payouts under "Transfers".

## Vendors

- **Staff → Vendors**: your own list, each vendor tagged with trades, the counties they'll work in (or all areas), where they're based,
  plus license, insurance date, W-9 and a rating. "Find someone for a repair" takes a property and a trade and lists
  the owner's approved pick first, then your vendors who cover that property's county. Properties get their county
  from the city automatically (editable on the Properties page).
- **Owner → Vendors**: owners name the plumber, electrician and so on they want called first, for all their
  properties or one. Staff approve (adding the vendor to the list, or matching an existing one) or decline with a
  note; the owner is emailed either way, and staff are emailed when a suggestion comes in.
- **Staff → Settings → Vendor trades**: rename, reorder, hide, add or delete trades. Renames show everywhere; hidden
  trades stay on existing vendors but aren't offered; a trade can only be deleted when no vendor or owner pick uses it.
- **Vendor history**: each vendor card has a History view with every ledger entry linked to that vendor and totals by
  year. In the Ledger, pick the vendor from your list (or type a payee that exactly matches a vendor's name) and the
  entry is linked automatically; History also lists near-matches (e.g. "… LLC") with a one-click Link.
- **Trust books** (Money → Trust books): the rent trust account's journal with running balance, a ledger for each
  owner (opening balance, entries, running and closing balance), and the month-end trial balance checked against the
  book balance and that month's saved reconciliation. Each prints.
- **Reconciliations** save and print the amount held for every owner (rent account) and every tenant's deposit
  (deposit account) on the reconciliation date.
- The **Ledger** can be filtered by owner and property as well as month.
- **Property pages** (Records → Properties → click an address): owner and terms, preferred vendors, units and
  current tenants with contact details, every lease with its signed files, work orders, the last 12 months of money,
  trust balance, move-outs in progress and other documents. The Properties list shows tenants by unit; the Tenants
  list shows each tenant's property and owner.
- **Owner pages** and **tenant pages** (click a name on the Owners or Tenants list, or anywhere it's linked): owners
  show contact and terms, portal sign-in, properties with tenants and trust balance per property, open work orders,
  preferred vendors and payouts; tenants show contact, portal sign-in, home and roommates, lease history with files,
  payments, maintenance requests and move-out status.
- **Sorting and filtering**: on the Properties, Owners and Tenants lists, click a heading to sort and use the filter
  row under the headings (on phones: Search and Sort by).
- **Unit pages** (click a unit on the Units list or a property page): tenants and lease history, a map, every
  listing detail (rent, deposit, fees, terms, size, utilities, appliances, laundry, parking, heating/cooling, pets,
  smoking, features, photo and listing links), private showing instructions, and a ready-to-paste listing with Copy
  buttons. Setting the status to Listed publishes it on the Rentals page with those details.
- **Maps**: property and unit pages show a Google map of the address (no API key needed).

## Response-time tracker

The staff Today page opens with **Waiting on you**: everything that needs a response, red when late, yellow when
due soon, green when on track, with one-click actions (Acknowledge, Still on track, I nudged them, Mark contacted,
Start screening). Targets: emergency requests acknowledged within 1 hour, others within 8; open repairs updated
every 3 days (urgent: daily); owners nudged after 2 days on a bid or alert; owner questions answered within a day; messages answered within 8 hours; leads answered within a day; deposit statements
21 days after move-out. Acknowledging a tenant's request emails them that a person has it. Below the list: median
first-response time and on-time share for maintenance and leads over 30 and 90 days (`staff_queue()`,
`response_stats()`).

## Security

- Every table has row level security; owners see only their own records, tenants only their own lease, and
  signed-out visitors can only submit the quote and rental application forms (rate-limited: 5 per hour per
  connection, 40 per hour overall) and read listed rentals.
- `audit_log` records every insert, change and delete on transactions, reconciliations, owners, properties,
  leases, accounts and settings, with who and before/after values. Staff can read it (Trust books → Change log);
  no one can edit or delete it through the app.
- The site sends a Content-Security-Policy (index.html, filled in by vite.config.ts) allowing only this site,
  Supabase, Google Fonts and embedded Google Maps.
- Secrets (service role key, SMTP password) live only in Supabase Edge Function secrets.

## Owner updates

- **Event emails** (owners on "Everything as it happens"): repair opened (urgent flagged), scheduled, finished
  with cost and photo count; rent not received after the grace period (daily check at about 8:15am Central, only
  for leases whose rent is recorded in the Ledger).
- **Every owner**: payout sent (one email per payout), statement ready on the 12th, bid approvals and tenant
  move-out notices.
- **Monday summary** (about 7:30am Central, owners on "Everything" or "A weekly summary"): rent collected and
  unpaid, anything waiting on them, repairs opened/finished, payouts, what's coming up, vacancies, trust balance.
  "Quiet week" when nothing happened.
- Owners choose on their Overview; staff can change it on the owner page or Owners form, preview the summary and
  send it immediately. Sent one-off notices are recorded in `owner_notices` so nothing repeats.

## Owner alerts (problem, plan, price)

- Staff → **Owner alerts** (or **Send an alert** on an owner or property page): pick the owner and optionally a
  property, unit and work order, then write the headline, the problem, the plan and the price. A live preview shows
  the email. Untick "Needs their decision" for a heads-up.
- Every owner gets it right away, whatever their update setting. Owners answer on **Decisions** (or their
  Overview): approve, decline, or ask a question. A question emails staff and shows on Today; the staff answer is
  emailed back with the alert and it returns to them for a decision. Staff can record an answer given by phone, or
  withdraw an alert (the owner is told why).
- Approving or declining an alert linked to a work order that's waiting on approval settles that bid too.
- Open decisions and the week's heads-ups appear in the Monday summary; Today nudges staff after 2 days (or by the
  decide-by date) and wants owner questions answered within a day (`owner_alerts`, `respond_owner_alert()`).

## Messages

- **Messages** for every role (staff sidebar under Today; owners and tenants in their top menu), with an unread
  count. Conversations are kept with the property, unit or work order they're about.
- Owners and tenants start a conversation or reply; tenants' messages are tied to their home automatically. Links:
  "Message us about this" on a tenant's maintenance requests, "Ask about this" on an owner's work orders, and
  **Message** / **Message owner** buttons on staff owner, tenant and property pages.
- Every new message emails the other side (staff alert addresses, or the owner's / tenant's email on file).
- Unanswered messages show on Today with an 8-hour target ("No reply needed" closes one); median reply time
  appears with the other response numbers. Owners and tenants can send at most 20 messages an hour.
- Owners and tenants only write through `start_thread()` / `post_message()`; they can read only their own
  conversations (`message_threads`, `messages`).

## Heads-up calendar

- Staff **Calendar** (sidebar, under Messages): lease ends, renewal conversations (60 days before), move-outs,
  deposit statement deadlines, renters insurance and vendor insurance expiring, units coming available, owner
  decisions due and hard freezes at vacant units, week by week, with the 7-day forecast lows. Owners see their own
  items under **Coming up** on their Overview; staff see it on each owner page.
- A daily job (about 8:20am Central, `daily_heads_up()`) sends: owners on "Everything" a note 90 days before a
  lease ends; tenants a reminder 14 days before their renters insurance expires (staff are told if it lapses);
  staff a note 30 days before a vendor's insurance expires and 5 days before a deposit statement is due; and, when
  the forecast low within 3 days is at or below 20°F while a unit is vacant, owners on "Everything" or "Weekly" an
  email saying what's being done, plus a checklist for staff. Each goes once (`owner_notices`).
- Weather comes from Open-Meteo (free, no key) for one point covering the portfolio, fetched daily at about 8:05am
  Central through pg_net. Change `weather_lat`, `weather_lon` or `freeze_alert_f` in `app_settings`.

## Vacancy updates

- On a listed unit's page, **Leasing activity** logs inquiries, showings and no-shows in one click (with an
  optional note and date). Website applications for the unit count on their own. Listing a unit starts its
  days-on-market count (`units.listed_on`).
- Owners see each listed unit's days on market and this week's inquiries, showings and applications under
  **Leasing** on their Overview and in the Monday summary. Owners on "Only what needs me" get the same lines as a
  short Monday email. After three weeks with no application the line says a price or marketing recommendation is
  coming.

## Leases and documents

- **Leases** lists every lease (current, ended or all; filter by owner; search; sort), each joining a unit and its
  tenants, with whether a signed lease is on file. **New lease** picks the unit, existing or new tenants and the
  terms in one form, then opens the lease's page.
- Each lease has a page (`/portal/leases/<id>`): terms (editable), the signed lease and addenda shown in the page,
  tenants on the lease (add existing or new, remove), the unit, property and owner, move-out, every document on the
  lease (upload, view, delete) and payments recorded against it.
- Property, unit and lease pages list all their documents, grouped (leases and addenda, move-in/out, renters
  insurance, maintenance photos, other); any file opens in a viewer in the page. PDFs and photos display; Word
  files download. Files are fetched with the signed-in user's access and shown from a local blob (CSP allows
  `blob:` frames).

## Owner properties and returns

- Owners get **Properties**: each property's occupancy, rent, value, equity, monthly cash flow and cash-on-cash,
  with portfolio totals. Each opens a property page: returns, current value, purchase and mortgage, units and
  tenants, repairs, location and documents. Staff see the same investment panel on their property page.
- **Value:** Zillow has no public Zestimate API, so values are entered by hand (with a "Look it up on Zillow"
  link), dated and sourced (Zillow, appraisal, broker, tax assessment, estimate), with history.
- **Owner's numbers** (`property_finances`): purchase price and date, closing costs, improvements, original loan,
  current balance and date, rate, monthly payment, escrow, who pays the mortgage (owner or trust), other costs
  paid directly, selling cost %. Owners edit their own; nobody else can see them.
- **Returns** (`src/lib/returns.ts`), from those plus the trust ledger over the last 12 months: cash flow, cash-on-
  cash (ROI), return on equity (with and without principal paydown), IRR since purchase (months before the
  ledger starts use the average month on record), cap rate, equity and loan-to-value, appreciation. The mortgage
  balance rolls forward monthly from the last statement balance.

## Owner documents, invoices, year-end packet, 1099s and inspections

- **Documents can be filed to** a lease, work order, ledger entry (invoice), inspection, property (optionally a
  unit), owner (management agreement, W-9, tax forms) or vendor (insurance certificate, W-9; staff only). Upload
  from the property, unit, owner and vendor pages. Owners see their account files and every file on their
  properties (inspection files once shared) on **Documents**, viewable in the page, and can **Send us a document**
  (W-9, insurance, rental license, lead disclosure, warranty). Owner uploads email staff; posted agreements, tax
  forms and notices email the owner.
- **Invoices:** the Ledger has an Invoice column (attach a PDF or photo to any bill, or view it); owners' statements
  link each bill's invoice.
- **Year-end packet:** Year-end tax → one PDF per property (Schedule E summary, each month's receipts and bills, and
  the vendor invoices appended), built in the browser with pdf-lib. The page also tells owners their 1099-MISC amount.
- **1099 prep** (staff, Money): owners' rents collected (1099-MISC box 1) and vendors paid from trust (1099-NEC) over
  the threshold ($2,000 from 2026, $600 before; editable), W-9 status, CSVs for a filing service, and posting each
  owner's filed copy. No taxpayer IDs are stored.
- **Inspections:** start one from a unit page (routine, move-in, move-out, drive-by) with a checklist by area, rate
  each item, add notes and photos, write a summary, then **Share with owner** (emails them a link). Owners see
  shared reports on their property page; printable.

## Performance

- Owners' **Properties** page (whole portfolio) and each **property page** (also inside staff property pages, under
  Owner's investment) show Performance for the last 12 or 24 months or all time: cash flow, rolling cash-on-cash,
  operating cost ratio and collection rate, plain-language notes (costs above typical ranges with the biggest item,
  collection, missing numbers), and charts: cash flow by month, costs as a share of rent (stacked by bucket), returns
  over time (rolling cash-on-cash and cap rate), equity built (down payment, principal paid, appreciation) and rent
  health (collected vs due, economic and physical occupancy), each with a hover readout and a numbers table, plus a
  "this period vs typical" table.
- Cost buckets: repairs and maintenance; capital improvements; turnover and leasing (turnover, advertising, leasing
  fee); management fees (computed at the owner's rate); taxes and insurance (plus escrow and costs owners pay
  directly); utilities and grounds; other; vacancy and unpaid rent (empty unit-months at market rent, plus rent due
  minus rent collected, from leases).
- New ledger categories: **Capital improvement** (depreciated; shown on statements and in the year-end packet but not
  on Schedule E lines, kept out of NOI and cap rate, counted in cash flow), **Turnover** (Schedule E line 7) and
  **Leasing fee** (line 8, commissions). Calculations: `src/lib/performance.ts`; charts: `src/components/Charts.tsx`.
