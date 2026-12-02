-- Owner property finances: what they paid, the mortgage, costs they pay outside the trust account,
-- and the property's value over time. Owners enter and edit these for their own properties (staff
-- for anyone); the portal works out cash flow, cap rate, cash-on-cash, return on equity and IRR from
-- these plus the trust ledger.
--
-- Values have no automatic source: Zillow's Zestimate has no public API. Each value records where it
-- came from (owner, staff, Zillow looked up by hand, appraisal, ...) and its date.

create table public.property_finances (
  property_id uuid primary key references public.properties(id) on delete cascade,
  purchase_price numeric(12, 2) check (purchase_price >= 0),
  purchase_date date,
  closing_costs numeric(12, 2) check (closing_costs >= 0),
  improvements numeric(12, 2) check (improvements >= 0),       -- capital improvements paid outside the trust account
  original_loan numeric(12, 2) check (original_loan >= 0),     -- 0 or empty: bought with cash
  lender text check (length(lender) <= 120),
  loan_balance numeric(12, 2) check (loan_balance >= 0),
  loan_balance_as_of date,
  interest_rate numeric(6, 3) check (interest_rate >= 0 and interest_rate < 30),   -- percent a year
  monthly_payment numeric(10, 2) check (monthly_payment >= 0), -- principal and interest
  monthly_escrow numeric(10, 2) check (monthly_escrow >= 0),   -- taxes and insurance paid with the mortgage
  mortgage_paid_by text not null default 'owner' check (mortgage_paid_by in ('owner', 'trust')),
  other_monthly_costs numeric(10, 2) check (other_monthly_costs >= 0), -- insurance, taxes, HOA the owner pays directly
  selling_cost_pct numeric(5, 2) not null default 6 check (selling_cost_pct between 0 and 20),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

create table public.property_values (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  value numeric(12, 2) not null check (value > 0),
  as_of date not null default public.local_today(),
  source text not null default 'owner' check (source in ('owner', 'staff', 'zillow', 'appraisal', 'broker', 'tax', 'other')),
  note text check (length(note) <= 300),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index on public.property_values (property_id, as_of desc);

alter table public.property_finances enable row level security;
alter table public.property_values enable row level security;
create policy staff_all on public.property_finances for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy owner_all on public.property_finances for all to authenticated
  using (coalesce(public.owner_of_property(property_id) = (select public.my_owner_id()), false))
  with check (coalesce(public.owner_of_property(property_id) = (select public.my_owner_id()), false));
create policy staff_all on public.property_values for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy owner_all on public.property_values for all to authenticated
  using (coalesce(public.owner_of_property(property_id) = (select public.my_owner_id()), false))
  with check (coalesce(public.owner_of_property(property_id) = (select public.my_owner_id()), false));
revoke all on public.property_finances, public.property_values from anon;
revoke truncate, references, trigger on public.property_finances, public.property_values from authenticated;

create or replace function public.touch_property_finances()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;
create trigger property_finances_touch before insert or update on public.property_finances
  for each row execute function public.touch_property_finances();
revoke execute on function public.touch_property_finances() from public, anon, authenticated;

create trigger audit_property_finances after insert or update or delete on public.property_finances
  for each row execute function public.audit_row();
create trigger audit_property_values after insert or update or delete on public.property_values
  for each row execute function public.audit_row();
