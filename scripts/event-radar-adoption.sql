-- Weekly, aggregate-only. Supply the currently published source IDs using psql -v source_ids='id1,id2'.
-- Actor = authenticated account or anonymous installation. The two cannot be joined across login.
with bounds as (select now()-interval '7 days' lo,now() hi),
actions as (
  select coalesce('user:'||user_id::text,'install:'||anonymous_id_hash) actor,user_id,event_id,occurred_at,
    properties->>'action' action,properties->>'instrument' instrument,properties->>'reference' ref,properties->>'revision' revision
  from public.product_events,bounds where traffic_class='user' and event_name='radar_activity'
    and occurred_at>=hi-interval '90 days' and occurred_at<hi and (user_id is not null or anonymous_id_hash is not null)
), week as (select * from actions,bounds where occurred_at>=lo),
changes as (
  select *,lead(occurred_at) over(partition by actor,instrument order by occurred_at,event_id) until_at
  from actions where action in ('save','remove')
), opportunities as (
  select distinct c.actor,case when v.facts->>'kind'='filing'
    then 'sec-'||case when c.instrument='nvda' then '' else c.instrument||'-' end||e.external_id
    else e.id::text end ref,e.first_seen_at available_at from changes c join public.event_radar_links l on l.asset_id=c.instrument
  join public.event_radar_releases e on e.id=l.event_id
  join public.event_radar_release_versions v on v.event_id=e.id and v.version=1
  cross join bounds
  where c.action='save' and e.source_id=any(string_to_array(:'source_ids',','))
    and v.published_at>=greatest(c.occurred_at,lo) and v.published_at<coalesce(c.until_at,hi)
    and e.first_seen_at>=c.occurred_at and e.first_seen_at<coalesce(c.until_at,hi)
), opportunity_counts as (select actor,count(distinct ref) n from opportunities group by actor),
watch_details as (
  select w.* from week w where w.action='detail' and exists (
    select 1 from changes c where c.actor=w.actor and c.instrument=w.instrument and c.action='save'
      and w.occurred_at>=c.occurred_at and (c.until_at is null or w.occurred_at<c.until_at))
), repeat_users as (
  select distinct a.actor from watch_details a join watch_details b on a.actor=b.actor and a.ref<>b.ref
    and (a.occurred_at at time zone 'Asia/Seoul')::date < (b.occurred_at at time zone 'Asia/Seoul')::date
), new_reads as (
  select distinct d.actor,d.ref,(d.occurred_at at time zone 'Asia/Seoul')::date day_read
  from watch_details d join opportunities o on o.actor=d.actor and o.ref=d.ref and d.occurred_at>=o.available_at
), repeat_new as (
  select distinct a.actor from new_reads a join new_reads b on a.actor=b.actor and a.ref<>b.ref and a.day_read<b.day_read
), price_visitors as (select actor,user_id,min(occurred_at) first_view from week where action='pricing' group by actor,user_id)
select (select lo from bounds) window_start,(select hi from bounds) window_end,
 count(distinct actor) filter(where action='visit') visited,
 count(distinct actor) filter(where action='save') saved,
 (select count(distinct actor) from watch_details) watched_detail,
 count(distinct actor) filter(where action='source') opened_original,
 count(distinct actor) filter(where action='chart') saw_chart,
 (select count(*) from opportunity_counts where n>=2) two_new_linked_events_available,
 (select count(*) from repeat_users) readers_of_distinct_watched_events_on_distinct_days,
 (select count(*) from repeat_new) returned_to_two_distinct_new_events,
 (select count(*) from (select actor,ref from week where action='detail' group by actor,ref having count(distinct revision)>1) x) revisited_revised_actor_event_pairs,
 (select count(*) from price_visitors) saw_pricing,
 (select count(distinct p.user_id) from price_visitors p join public.product_events v on v.user_id=p.user_id
   where v.traffic_class='user' and v.event_source='server' and v.event_name='trial_converted'
     and v.occurred_at>=p.first_view and v.occurred_at<(select hi from bounds)) verified_trial_conversions_after_pricing
from week;
