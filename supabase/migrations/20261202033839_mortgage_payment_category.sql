-- Mortgage payments made from trust on an owner's behalf. Like an owner payout, this moves the owner's
-- money out of trust; it is not an operating expense (only the interest is deductible, from the lender's 1098).
alter table public.transactions drop constraint transactions_category_check;
alter table public.transactions add constraint transactions_category_check check (
  (kind = 'receipt' and category in ('rent', 'late_fee', 'other_income', 'owner_contribution'))
  or (kind = 'disbursement' and category in (
    'repairs', 'cleaning_maintenance', 'grounds', 'utilities', 'supplies', 'advertising',
    'legal_professional', 'insurance', 'taxes', 'other', 'management_fee', 'owner_distribution',
    'mortgage_payment'))
);
