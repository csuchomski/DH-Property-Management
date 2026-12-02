-- The Contact page's form also lands in quote_requests (staff see it under Requests),
-- tagged with who is writing: an owner with a question, a tenant, an applicant, a vendor, or other.
alter table public.quote_requests drop constraint quote_requests_service_check;
alter table public.quote_requests add constraint quote_requests_service_check
  check (service in ('full', 'leasing', 'question', 'tenant', 'applicant', 'vendor', 'other'));

create or replace function public.alert_lead()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_who text;
begin
  if tg_table_name = 'quote_requests' and new.service in ('full', 'leasing') then
    perform public.queue_staff_email(
      'lead.quote', 'Quote request · ' || new.name || coalesce(' · ' || new.unit_count || ' units', ''),
      array_remove(array[
        new.name || ' asked for a ' || case when new.service = 'leasing' then 'leasing-only' else 'full management' end || ' quote.',
        'Email: ' || new.email,
        case when new.phone is not null then 'Phone: ' || new.phone end,
        case when new.addresses is not null then 'Properties: ' || new.addresses end,
        nullif(new.message, '')
      ], null),
      '/requests');
  elsif tg_table_name = 'quote_requests' then
    v_who := case new.service
      when 'question' then 'Owner question'
      when 'tenant' then 'Tenant'
      when 'applicant' then 'Applicant'
      when 'vendor' then 'Vendor'
      else 'Message' end;
    perform public.queue_staff_email(
      'lead.contact', 'Contact form · ' || v_who || ' · ' || new.name,
      array_remove(array[
        new.name || ' wrote in from the Contact page (' || lower(v_who) || ').',
        'Email: ' || new.email,
        case when new.phone is not null then 'Phone: ' || new.phone end,
        case when new.addresses is not null then 'Property: ' || new.addresses end,
        nullif(new.message, '')
      ], null),
      '/requests');
  else
    perform public.queue_staff_email(
      'lead.application', 'Rental application · ' || new.full_name,
      array_remove(array[
        new.full_name || ' started a rental application.',
        'Email: ' || new.email,
        case when new.phone is not null then 'Phone: ' || new.phone end,
        case when new.monthly_income is not null then 'Monthly income: $' || to_char(new.monthly_income, 'FM999,990') end,
        nullif(new.message, '')
      ], null),
      '/requests');
  end if;
  return new;
end;
$$;
revoke execute on function public.alert_lead() from public, anon, authenticated;
