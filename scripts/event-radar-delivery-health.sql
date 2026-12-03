-- Read-only counts for the last 24 hours. Inbox eligibility may change after insertion.
with inbox as (
  select b.user_id,b.event_id,b.version,b.delivered_at,n.status,n.provider_accepted_at,n.client_received_at,n.client_opened_at
  from public.event_radar_inbox b left join public.event_radar_notices n
    on (n.user_id,n.event_id,n.version,n.replay)=(b.user_id,b.event_id,b.version,b.replay)
  where b.push_eligible and not b.replay and b.delivered_at>=now()-interval '24 hours'
)
select count(distinct (user_id,event_id,version)) inbox_items, count(status) device_notice_rows,
 count(*) filter(where status is null and delivered_at>=now()-interval '1 hour') recent_unclaimed,
 count(*) filter(where status is null and delivered_at<now()-interval '1 hour') unclaimed_past_inbox_window,
 max(now()-delivered_at) filter(where status is null and delivered_at>=now()-interval '1 hour') oldest_recent_unclaimed,
 count(*) filter(where status='retry_pending') waiting_retry,count(*) filter(where status='failed') failed,
 count(*) filter(where status='requested') in_flight, count(*) filter(where status='unknown') unconfirmed,count(provider_accepted_at) provider_accepted,
 count(client_received_at) device_ack,count(client_opened_at) tap_ack
from inbox;
