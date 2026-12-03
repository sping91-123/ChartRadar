-- Read-only report for the isolated development database. Timestamps in UTC.
-- Only first, live observations from the three exchange notice adapters qualify.
-- Counts of notice rows describe deliveries; event counts describe detections.
begin transaction read only;
set local time zone 'UTC';
with events as (
  select r.id, r.source_id, v.version, v.published_at, r.first_seen_at,
         v.detected_at as first_version_recorded_at
  from public.event_radar_releases r
  join public.event_radar_release_versions v on v.event_id = r.id
  where r.source_id in ('upbit_notices', 'bithumb_notices', 'binance_notices')
    and v.version = 1 and v.live_observation
    -- The worker can first see an old article in a live poll. Match the
    -- delivery freshness window before treating it as a new-event sample.
    and v.published_at between v.detected_at - interval '1 hour' and v.detected_at
    and v.detected_at >= now() - interval '24 hours'
), deliveries as (
  select e.*, n.requested_at, n.provider_accepted_at, n.client_received_at,
         n.client_opened_at, n.received_at as receipt_ack_at, n.opened_at as open_ack_at
  from events e
  left join public.event_radar_notices n
    on n.event_id = e.id and n.version = e.version and not n.replay
)
select source_id, id as event_id, published_at, first_seen_at, first_version_recorded_at, requested_at,
       provider_accepted_at, client_received_at, receipt_ack_at, client_opened_at, open_ack_at,
       extract(epoch from first_seen_at - published_at) as publish_to_first_seen_seconds,
       extract(epoch from first_version_recorded_at - first_seen_at) as first_seen_to_version_seconds,
       extract(epoch from provider_accepted_at - requested_at) as request_to_accept_seconds,
       extract(epoch from client_received_at - published_at) as publish_to_device_seconds
from deliveries order by first_version_recorded_at desc, requested_at;
commit;
