-- Categories that let owners see costs by kind:
--   capital_improvement  roof, furnace, appliances: paid from trust, depreciated (not a Schedule E expense line)
--   turnover             cleaning, paint and make-ready between tenants (Schedule E line 7)
--   leasing_fee          DH's fee for placing a tenant (Schedule E line 8, commissions)
alter table public.transactions drop constraint transactions_category_check;
alter table public.transactions add constraint transactions_category_check check (
  (kind = 'receipt' and category in ('rent', 'late_fee', 'other_income', 'owner_contribution'))
  or (kind = 'disbursement' and category in (
    'repairs', 'cleaning_maintenance', 'grounds', 'utilities', 'supplies', 'advertising',
    'legal_professional', 'insurance', 'taxes', 'other', 'management_fee', 'owner_distribution',
    'mortgage_payment', 'capital_improvement', 'turnover', 'leasing_fee'))
);
