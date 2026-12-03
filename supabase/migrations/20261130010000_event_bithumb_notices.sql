insert into public.event_radar_assets(id,enabled,market_scope)
select id,true,'crypto' from unnest(array['btw','tia','init','cvc','rei','xpla','ai','baby','stable','gram','0g']) id;
insert into public.event_radar_source_catalog(id,assets,family,interval_minutes) values
 ('bithumb_notices','{btc,eth,xrp,bch,ada,xlm,dot,atom,doge,sol,avax,stx,arb,sui,fil,btw,tia,init,cvc,rei,xpla,ai,baby,stable,gram,0g}','event',5);

-- Uncertain subjects stay in a private queue. A matching notice may be resolved on a later poll.
create table public.event_bithumb_review (
 external_id text primary key, title text not null, published_at timestamptz not null,
 source_updated_at timestamptz not null, first_seen_at timestamptz not null
);
alter table public.event_bithumb_review enable row level security;
revoke all on public.event_bithumb_review from public,anon,authenticated;
grant select,insert,update,delete on public.event_bithumb_review to service_role;

alter function public.store_event_radar_fact(text,jsonb,timestamptz) rename to store_event_radar_prior_fact;
create function public.store_event_radar_fact(p_source text,p_item jsonb,p_seen timestamptz)
returns text language plpgsql security invoker set search_path='' as $$
declare
 f jsonb:=p_item->'facts'; ext text:=p_item->>'externalId'; link text:=p_item->>'url'; stage text:=f->>'status';
 posted timestamptz:=(p_item->>'published')::timestamptz; updated timestamptz:=(p_item->>'updated')::timestamptz;
 ids text[]; eid uuid; prev public.event_radar_release_versions; queued public.event_bithumb_review; change text;
begin
 if p_source<>'bithumb_notices' then return public.store_event_radar_prior_fact(p_source,p_item,p_seen); end if;
 if (ext~'^[1-9][0-9]{0,11}$' and link='https://feed.bithumb.com/notice/'||ext and f->>'kind'='factor' and f->>'factor'='exchange_notice'
  and length(f->>'title') between 1 and 300 and length(f::text)<3000 and f->>'importance' in ('normal','high')
  and jsonb_typeof(p_item->'assets')='array' and p_seen is not null and posted<=updated and updated<=p_seen+interval '5 minutes'
  and (f->>'noticeModifiedAt')::timestamptz<=updated and stage in ('review','unrelated','notice_revision','krw_listing','delisting_notice','warning','warning_extended','warning_lifted',
   'wallet_resumption_notice','deposit_resumption_notice','withdrawal_resumption_notice','wallet_pause_notice','deposit_pause_notice','withdrawal_pause_notice')) is not true
 then raise exception 'invalid_bithumb_notice'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(ext,3331));
 select * into queued from public.event_bithumb_review where external_id=ext;
 select id into eid from public.event_radar_releases where source_id=p_source and external_id=ext for update;
 select * into prev from public.event_radar_release_versions where event_id=eid order by version desc limit 1;
 if updated<greatest(queued.source_updated_at,prev.source_updated_at) then return 'unchanged'; end if;
 if stage in ('review','unrelated') then
   if stage='review' or eid is not null then
     insert into public.event_bithumb_review values(ext,f->>'title',posted,updated,p_seen)
     on conflict(external_id) do update set title=excluded.title,source_updated_at=excluded.source_updated_at;
   elsif queued.external_id is not null then delete from public.event_bithumb_review where external_id=ext; end if;
   if eid is null then return 'unchanged'; end if;
   ids:=array(select asset_id from public.event_radar_links where event_id=eid order by asset_id);
   f:=f||jsonb_build_object('status','review','importance','normal','noticeAssets',ids);
 else
   ids:=array(select distinct a from jsonb_array_elements_text(p_item->'assets') a order by a);
   if cardinality(ids) not between 1 and 12 or f->'noticeAssets' is distinct from to_jsonb(ids)
    or not exists(select 1 from public.event_radar_source_catalog c where c.id=p_source and c.enabled and ids<@c.assets)
    or exists(select 1 from unnest(ids) a where not exists(select 1 from public.event_radar_assets s where s.id=a and s.enabled))
    then raise exception 'unverified_bithumb_asset'; end if;
 end if;
 if prev.version is not null and f=prev.facts then return 'unchanged'; end if;
 if prev.version is not null and updated=prev.source_updated_at and f->>'status'<>'review' and prev.facts->>'status'<>'review' then return 'conflict'; end if;
 if stage not in ('review','unrelated') then delete from public.event_bithumb_review where external_id=ext; end if;
 if eid is null then
   insert into public.event_radar_releases(source_id,external_id,asset_id,first_seen_at)
    values(p_source,ext,ids[1],coalesce(queued.first_seen_at,p_seen)) returning id into eid;
 else
   update public.event_radar_releases set asset_id=ids[1] where id=eid;
 end if;
 change:=case when prev.version is null then 'first' when f->'noticeAssets' is distinct from prev.facts->'noticeAssets'
   or stage='notice_revision' and f->>'title'<>prev.facts->>'title' then 'correction'
   when f->>'status'<>prev.facts->>'status' then 'update' else 'metadata' end;
 insert into public.event_radar_release_versions(event_id,version,tag,source_url,published_at,source_updated_at,detected_at,change_kind,live_observation,facts,source_event_at)
 values(eid,coalesce(prev.version,0)+1,'빗썸 공지 '||ext,link,coalesce(prev.published_at,queued.published_at,posted),updated,p_seen,change,
  coalesce((p_item->>'live')::boolean,false) and stage not in ('review','unrelated') and queued.external_id is null, f,updated);
 delete from public.event_radar_links where event_id=eid and not(asset_id=any(ids));
 insert into public.event_radar_links select eid,unnest(ids) on conflict do nothing;
 return change;
end $$;
revoke all on function public.store_event_radar_fact(text,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.store_event_radar_fact(text,jsonb,timestamptz) to service_role;

alter table public.event_radar_alert_settings add column bithumb_alerts boolean not null default false;
create function public.set_event_radar_preferences_v4(p_owner uuid,p_asset text,p_releases boolean,p_corrections boolean,p_minimum text,p_quiet_from integer,p_quiet_to integer,p_revision integer,p_security boolean,p_incidents boolean,p_factors boolean,p_bithumb boolean)
returns text language plpgsql security definer set search_path='' as $$
declare result text;
begin
 if p_bithumb and (not public.exchange_user_has_coin_pro(p_owner) or not exists(
   select 1 from public.event_radar_source_catalog where id='bithumb_notices' and enabled and p_asset=any(assets))) then return 'forbidden'; end if;
 result:=public.set_event_radar_preferences_v3(p_owner,p_asset,p_releases,p_corrections,p_minimum,p_quiet_from,p_quiet_to,p_revision,p_security,p_incidents,p_factors);
 if result='ok' then update public.event_radar_alert_settings set bithumb_alerts=p_bithumb where user_id=p_owner and asset_id=p_asset; end if;
 return result;
end $$;
revoke all on function public.set_event_radar_preferences_v4(uuid,text,boolean,boolean,text,integer,integer,integer,boolean,boolean,boolean,boolean) from public,anon,authenticated;
grant execute on function public.set_event_radar_preferences_v4(uuid,text,boolean,boolean,text,integer,integer,integer,boolean,boolean,boolean,boolean) to service_role;

create or replace view public.event_radar_eligible with (security_invoker=true) as
 select s.user_id,s.asset_id,s.changed_at,e.source_id,r.event_id,r.version,r.tag,jsonb_set(r.facts,'{importance}',to_jsonb((case when r.facts->>'kind'='incident' and r.facts->'timeline'->-1 ? 'highAssets' and not ((r.facts->'timeline'->-1->'highAssets') ? s.asset_id) then 'normal' else r.facts->>'importance' end)::text)) as facts,r.change_kind,r.published_at,r.live_observation,
 case when r.change_kind='first' then r.published_at else coalesce(r.source_event_at,r.source_updated_at) end as effective_at
 from public.event_radar_alert_settings s join public.event_radar_assets a on a.id=s.asset_id and a.enabled
 join public.event_radar_links l on l.asset_id=s.asset_id join public.event_radar_releases e on e.id=l.event_id
 join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled
 join public.event_radar_release_versions r on r.event_id=e.id
 where (s.minimum='normal' or (case when r.facts->>'kind'='incident' and r.facts->'timeline'->-1 ? 'highAssets' and not ((r.facts->'timeline'->-1->'highAssets') ? s.asset_id) then 'normal' else r.facts->>'importance' end)='high' or r.change_kind in ('update','correction','tag_changed') and exists(select 1 from public.event_radar_inbox prev where prev.user_id=s.user_id and prev.event_id=r.event_id and prev.asset_id=s.asset_id and prev.version<r.version and not prev.replay))
 and case r.facts->>'kind' when 'release' then (s.releases and r.change_kind='first' or s.corrections and r.change_kind='tag_changed')
 when 'factor' then (r.facts->>'factor'='exchange_notice' and s.bithumb_alerts and r.facts->>'status'<>'review' and r.change_kind in ('first','update','correction')) or s.factor_alerts and ((r.facts->>'factor'='escrow' and r.facts->>'status' in ('executed','cancelled')) or r.facts->>'factor'='governance') and r.change_kind in ('first','update','correction')
 when 'advisory' then s.security_advisories and (r.change_kind in ('first','update') or s.corrections and r.change_kind='correction')
 when 'incident' then s.exchange_incidents and (r.facts->'timeline'->-1->'assets') ? s.asset_id and (r.change_kind in ('first','update') or s.corrections and r.change_kind='correction') else false end
 and (s.quiet_from is null or (s.quiet_from<s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') not between s.quiet_from and s.quiet_to-1)
 or (s.quiet_from>s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') between s.quiet_to and s.quiet_from-1))
 and not exists(select 1 from public.event_radar_release_versions n where n.event_id=r.event_id and n.version>r.version and n.change_kind<>'metadata')
 and not exists(select 1 from public.account_deletion_requests d where d.user_id=s.user_id and d.status in ('pending','processing','failed'))
 and public.exchange_user_has_coin_pro(s.user_id);

create or replace function public.event_factor_cards(p_sources text[],p_asset text,p_upcoming boolean,p_limit int)
returns table(id uuid,source text,asset text,tag text,facts jsonb,original text,observed timestamptz,updated timestamptz,published timestamptz)
language sql stable security invoker set search_path='' as $$
 with latest as (
   select e.id,e.source_id,coalesce(p_asset,e.asset_id) as asset_id,e.external_id,v.*,e.first_seen_at
   from public.event_radar_releases e join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled and c.id=any(p_sources)
   join public.event_radar_assets a on a.id=e.asset_id and a.enabled
   join lateral (select s.* from public.event_radar_release_versions s where s.event_id=e.id order by version desc limit 1) v on true
   where (p_asset is null or exists(select 1 from public.event_radar_links l where l.event_id=e.id and l.asset_id=p_asset)) and v.facts->>'kind'='factor'
 ), dated as (
   select l.*, case when facts ? 'period' then ((facts->>'period')||'-01')::date::timestamp at time zone 'UTC' else (facts->>'effectiveAt')::timestamptz end target from latest l
 ), ranked as (
   select d.*,row_number() over(partition by source_id order by case when not p_upcoming and source_id='xrp_escrows' and facts->>'status'='scheduled' then 1 else 0 end,case when p_upcoming then target end asc,
      case when not p_upcoming then case when version=1 and not coalesce((facts->>'observationOnly')::boolean,false) then published_at else source_updated_at end end desc,case when source_id='bls_macro' then facts->>'period' end desc,id) rank from dated d
   where not p_upcoming or ((source_id in ('arb_vesting','atom_gov') or exists(select 1 from public.event_factor_snapshots snap where snap.source_id=d.source_id and d.external_id=any(snap.external_ids))) and facts->>'status' in ('plan','scheduled','voting_period','observed') and
    case when facts ? 'period' then facts->>'period'>=to_char(now() at time zone 'UTC','YYYY-MM') else target>=now() end)
 ) select id,source_id,asset_id,tag,facts,source_url,first_seen_at,source_updated_at,published_at from ranked
 where rank<=greatest(1,least(p_limit,50))
 order by case when p_upcoming then target end,
   case when not p_upcoming and source_id='xrp_escrows' and facts->>'status'='scheduled' then 1 else 0 end,
   case when not p_upcoming then case when version=1 and not coalesce((facts->>'observationOnly')::boolean,false) then published_at else source_updated_at end end desc,
   case when source_id='bls_macro' then facts->>'period' end desc,id
$$;
revoke all on function public.event_factor_cards(text[],text,boolean,int) from public,anon,authenticated;
grant execute on function public.event_factor_cards(text[],text,boolean,int) to service_role;
notify pgrst,'reload schema';

-- One venue-specific window per notice and linked spot pair. Only closed, returned candles are stored.
create table public.event_bithumb_frames (
 event_id uuid not null references public.event_radar_releases on delete cascade,
 asset_id text not null references public.event_radar_assets,
 bars jsonb not null default '{}', checked_at timestamptz, complete boolean not null default false,
 next_attempt timestamptz, lease uuid, lease_until timestamptz, error_code text,
 primary key(event_id,asset_id)
);
alter table public.event_bithumb_frames enable row level security;
revoke all on public.event_bithumb_frames from public,anon,authenticated;
grant select,insert,update on public.event_bithumb_frames to service_role;

create function public.claim_bithumb_frame()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare job record; key uuid:=gen_random_uuid();
begin
 if not pg_catalog.pg_try_advisory_xact_lock(82615013) then return null; end if;
 select e.id,l.asset_id,v.published_at into job from public.event_radar_releases e
 join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled
 join public.event_radar_links l on l.event_id=e.id
 join lateral(select r.published_at,r.facts from public.event_radar_release_versions r where r.event_id=e.id order by r.version desc limit 1) v on true
 left join public.event_bithumb_frames b on b.event_id=e.id and b.asset_id=l.asset_id
 where e.source_id='bithumb_notices' and v.facts->>'status'<>'review' and not coalesce(b.complete,false)
 and (b.next_attempt is null or b.next_attempt<=now()) and (b.lease_until is null or b.lease_until<=now())
 order by b.next_attempt nulls first,v.published_at desc,e.id,l.asset_id limit 1;
 if not found then return null; end if;
 insert into public.event_bithumb_frames(event_id,asset_id,lease,lease_until) values(job.id,job.asset_id,key,now()+interval '2 minutes')
 on conflict(event_id,asset_id) do update set lease=key,lease_until=excluded.lease_until;
 return jsonb_build_object('id',job.id,'asset',job.asset_id,'published',job.published_at,'lease',key);
end $$;

create function public.finish_bithumb_frame(p_event uuid,p_asset text,p_lease uuid,p_result jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare anchor timestamptz; bucket timestamptz; target_end timestamptz; item jsonb; bar_start timestamptz; observed timestamptz:=clock_timestamp(); additions jsonb:='{}';
begin
 perform 1 from public.event_bithumb_frames where event_id=p_event and asset_id=p_asset and lease=p_lease and lease_until>now() for update;
 if not found then return false; end if;
 if p_result ? 'error' then
   update public.event_bithumb_frames set error_code=left(p_result->>'error',60),next_attempt=greatest(now()+interval '5 minutes',(p_result->>'retryAt')::timestamptz),
     lease=null,lease_until=null where event_id=p_event and asset_id=p_asset;
   return true;
 end if;
 select v.published_at into strict anchor from public.event_radar_release_versions v where v.event_id=p_event and v.version=1;
 bucket:=date_bin(interval '5 minutes',anchor,timestamptz '2000-01-01 00:00Z');
 target_end:=(p_result->>'end')::timestamptz;
 if (jsonb_typeof(p_result->'bars')='array' and jsonb_array_length(p_result->'bars')<=25 and target_end between bucket-interval '1 hour' and least(observed,bucket+interval '65 minutes')
  and date_bin(interval '5 minutes',target_end,bucket)=target_end) is not true then raise exception 'invalid_bithumb_frame'; end if;
 for item in select value from jsonb_array_elements(p_result->'bars') loop
  bar_start:=(item->>'start')::timestamptz;
  if (bar_start>=bucket-interval '1 hour' and bar_start+interval '5 minutes'<=target_end and date_bin(interval '5 minutes',bar_start,bucket)=bar_start
    and jsonb_typeof(item->'close')='number' and (item->>'close')::numeric>0 and jsonb_typeof(item->'volume')='number' and (item->>'volume')::numeric>=0) is not true
    then raise exception 'invalid_bithumb_candle'; end if;
  additions:=additions||jsonb_build_object(item->>'start',jsonb_build_object('close',item->'close','volume',item->'volume','observed',observed));
 end loop;
 update public.event_bithumb_frames set bars=additions||bars,checked_at=observed,complete=target_end>=bucket+interval '65 minutes',
  next_attempt=observed+interval '5 minutes',lease=null,lease_until=null,error_code=null where event_id=p_event and asset_id=p_asset;
 return true;
end $$;
revoke all on function public.claim_bithumb_frame(),public.finish_bithumb_frame(uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.claim_bithumb_frame(),public.finish_bithumb_frame(uuid,text,uuid,jsonb) to service_role;
notify pgrst,'reload schema';

-- Attach the exact notice revision the recipient qualified for, including during retries.
alter function public.claim_event_radar_notice(uuid,uuid,uuid) rename to claim_event_radar_notice_core;
create function public.claim_event_radar_notice(p_owner uuid,p_token uuid,p_replay_event uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare notice jsonb; headline text;
begin
 notice:=public.claim_event_radar_notice_core(p_owner,p_token,p_replay_event);
 if notice->>'source'='bithumb_notices' then
   select left(v.facts->>'title',120) into strict headline from public.event_radar_notices n
   join public.event_radar_release_versions v on (v.event_id,v.version)=(n.event_id,n.version)
   where n.id=(notice->>'id')::uuid and n.user_id=p_owner;
   notice:=jsonb_set(notice,'{tag}',to_jsonb(headline));
 end if;
 return notice;
end $$;
revoke all on function public.claim_event_radar_notice(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_event_radar_notice(uuid,uuid,uuid) to service_role;
notify pgrst,'reload schema';
