-- When each unit's market rent was last set, so the portal can flag estimates more than a year old.
-- Filled in automatically whenever market_rent changes; existing estimates start from the unit's creation date.
alter table public.units add column market_rent_updated_on date;
update public.units set market_rent_updated_on = (created_at at time zone 'America/Chicago')::date where market_rent is not null;

create or replace function public.track_market_rent()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.market_rent_updated_on := case when new.market_rent is not null then public.local_today() end;
  elsif new.market_rent is distinct from old.market_rent then
    new.market_rent_updated_on := case when new.market_rent is not null then public.local_today() end;
  end if;
  return new;
end;
$$;
create trigger units_track_market_rent before insert or update of market_rent on public.units
  for each row execute function public.track_market_rent();
revoke execute on function public.track_market_rent() from public, anon, authenticated;
