-- Run as a read-only operator report. Bind month_start to the first KST calendar date
-- and orders to a JSON array of reviewed ChartRadar Play subscription orders.
-- Use a single current store snapshot per complete order number, including its renewal suffix.
-- Hash the order number locally with SHA-256 (UTF-8, lower-case hex). Unknown facts are null.
with bounds as (
  select (:'month_start'::date::timestamp at time zone 'Asia/Seoul') as lo,
         ((:'month_start'::date + interval '1 month') at time zone 'Asia/Seoul') as hi
), evidence as (
  select distinct *
  from jsonb_to_recordset(:'orders'::jsonb) as entry(
    order_hash text, product_id text, charged_at timestamptz, state text,
    charged numeric, refunded numeric, is_test boolean, is_trial boolean
  )
), versions as (
  select evidence.*, count(*) over (partition by order_hash) as versions
  from evidence
), owners as (
  -- The active entitlement groups periods under provider_order_id. The exact store
  -- transaction for a period lives in provider_payment_id, and can change on renewal.
  select encode(sha256(convert_to(provider_payment_id, 'UTF8')), 'hex') as order_hash,
         count(distinct user_id) as owner_count, min(user_id::text) as account,
         count(*) filter (where user_id is null or provider_product_id is null) as incomplete,
         count(distinct split_part(provider_product_id, ':', 1)) as products,
         min(split_part(provider_product_id, ':', 1)) as product
  from public.subscriptions
  where provider = 'revenuecat' and provider_payment_id ~ '^GPA\.[0-9]{4}-[0-9]{4}-[0-9]{4}-[0-9]{5}(\.\.[0-9]+)?$'
  group by provider_payment_id
), decisions as (
  select distinct e.order_hash, o.account,
    case
      when e.order_hash is null or e.order_hash !~ '^[0-9a-f]{64}$' or e.versions <> 1 then 'review'
      when e.charged_at < b.lo or e.charged_at >= b.hi then 'outside_month'
      when e.state in ('REFUNDED','CANCELED') or e.is_test is true or e.is_trial is true then 'excluded'
      when e.charged = 0 and e.state = 'PROCESSED' then 'excluded'
      when e.charged_at is null or e.charged_at > now()
        or e.is_test is null or e.is_trial is null
        or e.state is null or e.state not in ('PROCESSED','PARTIALLY_REFUNDED')
        or e.charged is null or e.charged <= 0 or e.charged::text in ('NaN','Infinity')
        or e.refunded is null or e.refunded < 0 or e.refunded > e.charged
        or e.refunded::text in ('NaN','Infinity') then 'review'
      when e.refunded = e.charged then 'excluded'
      when (e.state = 'PARTIALLY_REFUNDED') <> (e.refunded > 0) then 'review'
      when o.owner_count is distinct from 1 or o.incomplete <> 0 or o.products <> 1
        or e.product_id is null or e.product_id <> o.product then 'review'
      else 'matched'
    end as result
  from versions e cross join bounds b left join owners o using (order_hash)
)
select count(*) as reviewed_orders,
       case when count(*) > 0 then count(distinct account) filter (where result = 'matched') end as matched_paid_accounts,
       count(*) filter (where result = 'matched') as matched_paid_orders,
       count(*) filter (where result = 'review') as orders_needing_review,
       count(*) filter (where result = 'excluded') as excluded_orders,
       count(*) filter (where result = 'outside_month') as outside_month
from decisions;
