create schema if not exists radar_member_maps;
revoke all on schema radar_member_maps from public, anon, authenticated;

create table radar_member_maps.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  google_sub text not null,
  allowed boolean not null default false,
  valid_until timestamptz,
  last_viewed timestamptz
);
create table radar_member_maps.maps (
  asset text primary key check (asset in ('BTC','ETH')),
  source_time bigint not null,
  bundle jsonb not null
);
create table radar_member_maps.publisher (
  singleton boolean primary key default true check (singleton),
  digest bytea not null check (octet_length(digest)=32)
);
revoke all on all tables in schema radar_member_maps from public, anon, authenticated;

create function public.chart_radar_member_map(p_asset text, p_venue text)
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
  select bundle into feed from radar_member_maps.maps where asset=p_asset and source_time between now_ms-900000 and now_ms+30000;
  item:=feed->p_venue;
  if item is null then return '{"status":"unavailable"}'; end if;
  if p_venue<>'all' then
    select value into source from jsonb_array_elements(feed->'all'->'sources') where value->>'venue'=p_venue;
    if source is null or source->>'state'<>'ready' or (source->>'asOf')::bigint is distinct from (item->>'asOf')::bigint or
       (item->>'asOf')::bigint not between now_ms-(case when p_venue='hyperliquid' then 900000 else 1200000 end) and now_ms+30000
       then return '{"status":"unavailable"}'; end if;
  end if;
  return jsonb_build_object('status','ok','data',item);
end $$;
revoke all on function public.chart_radar_member_map(text,text) from public, anon;
grant execute on function public.chart_radar_member_map(text,text) to authenticated;

create function public.chart_radar_map_publish(p_action text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare key_text text := current_setting('request.headers',true)::jsonb->>'x-chart-radar-publisher';
  batch jsonb; sym text; stamp bigint; now_ms bigint := (extract(epoch from statement_timestamp())*1000)::bigint; v jsonb;
begin
  if key_text is null or length(key_text)<>64 or not exists(select 1 from radar_member_maps.publisher
       where digest=sha256(convert_to(key_text,'UTF8'))) then raise insufficient_privilege; end if;
  if p_action='members' then
    return (select coalesce(jsonb_agg(jsonb_build_object('id',user_id,'sub',google_sub,'viewed',last_viewed)), '[]'::jsonb)
      from radar_member_maps.members);
  elsif p_action='grants' and jsonb_typeof(p_payload)='array' then
    for v in select value from jsonb_array_elements(p_payload) loop
      update radar_member_maps.members set allowed=(v->>'allowed')::boolean,
        valid_until=least(statement_timestamp()+interval '150 seconds',to_timestamp((v->>'until')::double precision/1000))
        where user_id=(v->>'id')::uuid and google_sub=v->>'sub';
    end loop;
  elsif p_action='asset' then
    sym:=p_payload->>'asset'; batch:=p_payload->'bundle'; stamp:=(batch->'all'->>'generatedAt')::bigint;
    if sym is null or sym not in ('BTC','ETH') or (batch->'all'->>'asset') is distinct from sym
       or stamp is null or stamp not between now_ms-900000 and now_ms+30000 or jsonb_typeof(batch->'all'->'cells') is distinct from 'array'
       then raise exception 'invalid map'; end if;
    insert into radar_member_maps.maps(asset,source_time,bundle) values (sym,stamp,batch)
    on conflict(asset) do update set source_time=excluded.source_time,bundle=excluded.bundle
      where radar_member_maps.maps.source_time<=excluded.source_time;
  else raise exception 'unknown map operation'; end if;
  return '{"ok":true}';
end $$;
revoke all on function public.chart_radar_map_publish(text,jsonb) from public, authenticated;
grant execute on function public.chart_radar_map_publish(text,jsonb) to anon;
