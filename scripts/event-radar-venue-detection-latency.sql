-- First detections over the last 24 hours. Only bracketed observations contribute to latency.
with venues(source_id) as (values ('upbit_notices'),('binance_notices'),('bithumb_notices')),
observations as (
  select e.source_id,e.id,v.live_observation,
         extract(epoch from e.first_seen_at-v.published_at) as lag_seconds,
         v.live_observation and v.published_at<=e.first_seen_at and exists (
           select 1 from public.event_radar_source_runs r
           where r.source_id=e.source_id and r.status='stored'
             -- Venue facts and their completed poll are inserted in one transaction.
             -- Require positive attribution even when a manual import overlaps the poll.
             and r.xmin=v.xmin and r.xmin::text::bigint>2 and r.item_count>0
             and e.first_seen_at between r.started_at and r.finished_at
             and exists (
               select 1 from public.event_radar_source_runs prior
               where prior.source_id=r.source_id and prior.status='stored'
                 and prior.finished_at<=r.started_at and prior.finished_at<=v.published_at
                 and prior.finished_at>=r.started_at-interval '10 minutes'
             )
         ) as bracketed
  from public.event_radar_releases e join venues using(source_id)
  join public.event_radar_release_versions v on v.event_id=e.id and v.version=1
  where e.first_seen_at between now()-interval '24 hours' and now()
)
select source_id,count(id) as first_detections,count(*) filter(where live_observation) as live_flagged,
       count(*) filter(where bracketed) as bracketed_samples,
       round(avg(lag_seconds) filter(where bracketed),2) as mean_seconds,
       round(max(lag_seconds) filter(where bracketed),2) as max_seconds
from venues left join observations using(source_id)
group by source_id order by source_id;
