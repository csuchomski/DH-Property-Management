-- Everything needed to list a unit for rent, kept on the unit so it can be reused next time.
-- Showing instructions (lockbox codes, access notes) live in a staff-only table, since owners
-- and tenants can read their own unit rows.

alter table public.units
  add column sqft int check (sqft > 0 and sqft < 100000),
  add column floor_level text check (length(floor_level) <= 40),
  add column deposit_amount numeric(10,2) check (deposit_amount >= 0),
  add column application_fee numeric(10,2) check (application_fee >= 0),
  add column lease_terms text check (length(lease_terms) <= 200),
  add column dogs_allowed boolean,
  add column cats_allowed boolean,
  add column pet_rent numeric(10,2) check (pet_rent >= 0),
  add column pet_deposit numeric(10,2) check (pet_deposit >= 0),
  add column pet_policy text check (length(pet_policy) <= 1000),
  add column smoking_allowed boolean,
  add column utilities_included text[] not null default '{}' check (cardinality(utilities_included) <= 20),
  add column appliances text[] not null default '{}' check (cardinality(appliances) <= 20),
  add column laundry text check (length(laundry) <= 60),
  add column parking text check (length(parking) <= 200),
  add column heating text check (length(heating) <= 60),
  add column cooling text check (length(cooling) <= 60),
  add column amenities text check (length(amenities) <= 2000),
  add column school_district text check (length(school_district) <= 120),
  add column photos_url text check (length(photos_url) <= 500),
  add column listing_url text check (length(listing_url) <= 500);

alter table public.units add constraint units_listing_title_len check (length(listing_title) <= 200);
alter table public.units add constraint units_listing_description_len check (length(listing_description) <= 8000);

create table public.unit_showing (
  unit_id uuid primary key references public.units(id) on delete cascade,
  instructions text check (length(instructions) <= 2000),
  updated_at timestamptz not null default now()
);
alter table public.unit_showing enable row level security;
create policy staff_all on public.unit_showing for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- The public rentals page gets the new listing details (never the showing instructions).
drop function public.public_listings();
create function public.public_listings()
returns table (
  unit_id uuid,
  title text,
  city text,
  neighborhood_address text,
  label text,
  beds numeric,
  baths numeric,
  sqft int,
  asking_rent numeric,
  deposit_amount numeric,
  application_fee numeric,
  available_on date,
  lease_terms text,
  description text,
  pets_allowed boolean,
  dogs_allowed boolean,
  cats_allowed boolean,
  pet_policy text,
  smoking_allowed boolean,
  utilities_included text[],
  appliances text[],
  laundry text,
  parking text,
  heating text,
  cooling text,
  amenities text,
  photos_url text
)
language sql stable security definer set search_path = ''
as $$
  select u.id, coalesce(u.listing_title, p.kind), p.city,
         p.address, u.label, u.beds, u.baths, u.sqft, u.asking_rent, u.deposit_amount, u.application_fee,
         u.available_on, u.lease_terms, u.listing_description,
         coalesce(u.pets_allowed, u.dogs_allowed or u.cats_allowed), u.dogs_allowed, u.cats_allowed, u.pet_policy,
         u.smoking_allowed, u.utilities_included, u.appliances, u.laundry, u.parking, u.heating, u.cooling,
         u.amenities, u.photos_url
  from public.units u
  join public.properties p on p.id = u.property_id
  where u.status = 'listed'
  order by u.available_on nulls last, u.asking_rent;
$$;
revoke execute on function public.public_listings() from public;
grant execute on function public.public_listings() to anon, authenticated;
