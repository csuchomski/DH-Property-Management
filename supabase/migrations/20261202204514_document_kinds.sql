-- New kinds of documents: owner and property paperwork, vendor certificates, invoices on ledger
-- entries, inspection reports and photos, and tax forms. (Added on their own: Postgres won't let a
-- new enum value be used in the same transaction that adds it.)
alter type public.document_kind add value if not exists 'management_agreement';
alter type public.document_kind add value if not exists 'owner_w9';
alter type public.document_kind add value if not exists 'owner_insurance';
alter type public.document_kind add value if not exists 'rental_license';
alter type public.document_kind add value if not exists 'lead_disclosure';
alter type public.document_kind add value if not exists 'warranty';
alter type public.document_kind add value if not exists 'notice';
alter type public.document_kind add value if not exists 'invoice';
alter type public.document_kind add value if not exists 'inspection_report';
alter type public.document_kind add value if not exists 'inspection_photo';
alter type public.document_kind add value if not exists 'vendor_coi';
alter type public.document_kind add value if not exists 'vendor_w9';
alter type public.document_kind add value if not exists 'tax_form';
