create table radar_member_maps.entries (
  asset text not null check (asset in ('BTC','ETH')),
  venue text not null check (venue in ('all','binance','bybit','gate','okx','hyperliquid','bitget','mexc')),
  snapshot bigint not null,
  item jsonb not null,
  primary key (asset, snapshot, venue)
);
revoke all on radar_member_maps.entries from public, anon, authenticated;

create function public.chart_radar_map_publish_item(p_asset text, p_venue text, p_snapshot bigint, p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare secret text := current_setting('request.headers',true)::jsonb->>'x-chart-radar-publisher';
  now_ms bigint := (extract(epoch from statement_timestamp())*1000)::bigint;
begin
  if length(secret) is distinct from 64 or not exists
    (select 1 from radar_member_maps.publisher where digest=sha256(convert_to(secret,'UTF8'))) then raise insufficient_privilege; end if;
  if p_snapshot is null or p_snapshot not between now_ms-900000 and now_ms+30000 or
     p_data->>'asset' is distinct from p_asset or jsonb_typeof(p_data->'cells') is distinct from 'array' or
     (p_venue='all' and ((p_data->>'generatedAt')::bigint is distinct from p_snapshot or p_data ? 'venue')) or
     (p_venue<>'all' and p_data->>'venue' is distinct from p_venue) then raise exception 'invalid map item'; end if;
  insert into radar_member_maps.entries values (p_asset,p_venue,p_snapshot,p_data)
    on conflict(asset,snapshot,venue) do update set item=excluded.item;
  if p_venue='all' then
    delete from radar_member_maps.entries where asset=p_asset and snapshot<p_snapshot-900000;
  end if;
  return '{"ok":true}';
end $$;
revoke all on function public.chart_radar_map_publish_item(text,text,bigint,jsonb) from public, authenticated;
grant execute on function public.chart_radar_map_publish_item(text,text,bigint,jsonb) to anon;
create or replace function public.chart_radar_member_map(p_asset text, p_venue text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare member radar_member_maps.members; feed jsonb; item jsonb; source jsonb;
  now_ms bigint := (extract(epoch from statement_timestamp())*1000)::bigint;
begin
  select m.* into member from radar_member_maps.members m where m.user_id=auth.uid()
    and exists (select 1 from auth.identities i where i.user_id=m.user_id and i.provider='google'
                and i.identity_data->>'sub'=m.google_sub);
  if not found then return '{"status":"forbidden"}'; end if;
  if not member.allowed or member.valid_until is null or member.valid_until<=statement_timestamp()
    then return '{"status":"forbidden"}'; end if;
  if p_venue='access' then return '{"status":"allowed"}'; end if;
  if p_asset not in ('BTC','ETH') or p_venue not in ('all','binance','bybit','gate','okx','hyperliquid','bitget','mexc')
    then return '{"status":"invalid"}'; end if;
  update radar_member_maps.members set last_viewed=statement_timestamp() where user_id=member.user_id and
    (last_viewed is null or last_viewed<statement_timestamp()-interval '2 minutes');
  select head.item, target.item into feed,item from radar_member_maps.entries head
    left join radar_member_maps.entries target on (target.asset,target.snapshot,target.venue)=(head.asset,head.snapshot,p_venue)
    where head.asset=p_asset and head.venue='all' and head.snapshot between now_ms-900000 and now_ms+30000
    order by head.snapshot desc limit 1;
  if not found then
    select bundle->'all',bundle->p_venue into feed,item from radar_member_maps.maps
      where asset=p_asset and source_time between now_ms-900000 and now_ms+30000;
  end if;
  if item is null then return '{"status":"unavailable"}'; end if;
  if p_venue<>'all' then
    select value into source from jsonb_array_elements(feed->'sources') where value->>'venue'=p_venue;
    if source is null or source->>'state'<>'ready' or (source->>'asOf')::bigint is distinct from (item->>'asOf')::bigint or
       (item->>'asOf')::bigint not between now_ms-(case when p_venue='hyperliquid' then 900000 else 1200000 end) and now_ms+30000
       then return '{"status":"unavailable"}'; end if;
  end if;
  return jsonb_build_object('status','ok','data',item);
end $$;
