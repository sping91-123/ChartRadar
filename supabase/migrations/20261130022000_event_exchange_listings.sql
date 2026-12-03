insert into public.event_radar_assets(id,enabled,market_scope)
select unnest('{kgen,flr,haedal,rpl,acu,dbr,on,strk,eigen,us,req,mantra,sanc,hype,hbd,predict,epic,quick,usdp,gas,hbar,hive,ksm,zama}'::text[]),true,'crypto';
insert into public.event_radar_source_catalog(id,assets,family,interval_minutes) values
 ('upbit_notices','{kgen,flr,haedal,rpl,acu,dbr,on,strk,eigen,us,req,mantra,sanc,hype,hbd,btc,eth,sol,xrp,bch,avax,dot,stx,ada,doge,atom,xlm,fil,arb,sui}','event',5),('binance_notices','{predict,epic,quick,usdp,gas,hbar,hive,ksm,zama,btc,eth,sol,xrp,bch,avax,dot,stx,ada,doge,atom,xlm,fil,arb,sui}','event',5);

alter table public.event_bithumb_review add column source_id text not null default 'bithumb_notices' references public.event_radar_source_catalog;
alter table public.event_bithumb_review drop constraint event_bithumb_review_pkey, add primary key(source_id,external_id);
create or replace function public.store_event_radar_fact(p_source text,p_item jsonb,p_seen timestamptz)
returns text language plpgsql security invoker set search_path='' as $$
declare
 f jsonb:=p_item->'facts'; ext text:=p_item->>'externalId'; link text:=p_item->>'url'; stage text:=f->>'status';
 posted timestamptz:=(p_item->>'published')::timestamptz; updated timestamptz:=(p_item->>'updated')::timestamptz;
 ids text[]; eid uuid; prev public.event_radar_release_versions; queued public.event_bithumb_review; change text;
begin
 if p_source not in ('bithumb_notices','upbit_notices','binance_notices') then return public.store_event_radar_prior_fact(p_source,p_item,p_seen); end if;
 if ((case p_source
   when 'bithumb_notices' then ext~'^[1-9][0-9]{0,11}$' and link='https://feed.bithumb.com/notice/'||ext
   when 'upbit_notices' then ext~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' and link='https://www.upbit.com/service_center/notice?id='||ext||'&view=share'
   when 'binance_notices' then ext~'^[a-f0-9]{32}$' and link='https://www.binance.com/en/support/announcement/detail/'||ext end) and f->>'kind'='factor' and f->>'factor'='exchange_notice'
  and length(f->>'title') between 1 and 300 and length(f::text)<3000 and f->>'importance' in ('normal','high')
  and jsonb_typeof(p_item->'assets')='array' and p_seen is not null and posted<=updated and updated<=p_seen+interval '5 minutes'
  and (f->>'noticeModifiedAt')::timestamptz<=updated and stage in ('spot_listing','spot_pair_removal','review','unrelated','notice_revision','krw_listing','delisting_notice','warning','warning_extended','warning_lifted',
   'wallet_resumption_notice','deposit_resumption_notice','withdrawal_resumption_notice','wallet_pause_notice','deposit_pause_notice','withdrawal_pause_notice')) is not true
 then raise exception 'invalid_bithumb_notice'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(ext,3331));
 select * into queued from public.event_bithumb_review where external_id=ext and source_id=p_source;
 select id into eid from public.event_radar_releases where source_id=p_source and external_id=ext for update;
 select * into prev from public.event_radar_release_versions where event_id=eid order by version desc limit 1;
 if updated<greatest(queued.source_updated_at,prev.source_updated_at) then return 'unchanged'; end if;
 if stage in ('review','unrelated') then
   if stage='review' or eid is not null then
     insert into public.event_bithumb_review values(ext,f->>'title',posted,updated,p_seen,p_source)
     on conflict(source_id,external_id) do update set title=excluded.title,source_updated_at=excluded.source_updated_at;
   elsif queued.external_id is not null then delete from public.event_bithumb_review where external_id=ext and source_id=p_source; end if;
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
 if p_source<>'bithumb_notices' and stage not in ('review','unrelated') then
   if stage not in ('spot_listing','spot_pair_removal','delisting_notice') or
      jsonb_typeof(f->'chartQuotes') is distinct from 'object' or jsonb_typeof(f->'noticeMarkets') is distinct from 'object' or
      exists(select 1 from unnest(ids) a where jsonb_typeof(f->'noticeMarkets'->a) is distinct from 'array'
        or (stage<>'delisting_notice' or (f->'chartQuotes') ? a) and not coalesce((f->'chartQuotes'->>a)~'^[A-Z0-9]{1,12}$',false)
        or stage<>'delisting_notice' and not ((f->'noticeMarkets'->a) ? (f->'chartQuotes'->>a))) then raise exception 'invalid_notice_markets'; end if;
 end if;
 if prev.version is not null and f=prev.facts then return 'unchanged'; end if;
 if prev.version is not null and p_source<>'binance_notices' and updated=prev.source_updated_at and f->>'status'<>'review' and prev.facts->>'status'<>'review' then return 'conflict'; end if;
 if stage not in ('review','unrelated') then delete from public.event_bithumb_review where external_id=ext and source_id=p_source; end if;
 if eid is null then
   insert into public.event_radar_releases(source_id,external_id,asset_id,first_seen_at)
    values(p_source,ext,ids[1],coalesce(queued.first_seen_at,p_seen)) returning id into eid;
 else
   update public.event_radar_releases set asset_id=ids[1] where id=eid;
 end if;
 change:=case when prev.version is null then 'first' when f->'noticeAssets' is distinct from prev.facts->'noticeAssets'
   or stage='notice_revision' and f->>'title'<>prev.facts->>'title' then 'correction'
   when f->'noticeMarkets' is distinct from prev.facts->'noticeMarkets' or f->'terms' is distinct from prev.facts->'terms' then 'update'
   when f->>'status'<>prev.facts->>'status' then 'update' else 'metadata' end;
 insert into public.event_radar_release_versions(event_id,version,tag,source_url,published_at,source_updated_at,detected_at,change_kind,live_observation,facts,source_event_at)
 values(eid,coalesce(prev.version,0)+1,(case p_source when 'upbit_notices' then '업비트' when 'binance_notices' then '바이낸스' else '빗썸' end)||' 공지 '||ext,link,coalesce(prev.published_at,queued.published_at,posted),updated,p_seen,change,
  coalesce((p_item->>'live')::boolean,false) and (p_source<>'binance_notices' or prev.version is null or updated>prev.source_updated_at) and stage not in ('review','unrelated') and queued.external_id is null, f,updated);
 delete from public.event_radar_links where event_id=eid and not(asset_id=any(ids));
 insert into public.event_radar_links select eid,unnest(ids) on conflict do nothing;
 return change;
end $$;
revoke all on function public.store_event_radar_fact(text,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.store_event_radar_fact(text,jsonb,timestamptz) to service_role;

alter table public.event_radar_alert_settings add column upbit_alerts boolean not null default false, add column binance_alerts boolean not null default false;
create function public.set_event_radar_preferences_v5(p_owner uuid,p_asset text,p_releases boolean,p_corrections boolean,p_minimum text,p_quiet_from integer,p_quiet_to integer,p_revision integer,p_security boolean,p_incidents boolean,p_factors boolean,p_bithumb boolean,p_upbit boolean,p_binance boolean)
returns text language plpgsql security definer set search_path='' as $$
declare result text;
begin
 if (p_upbit or p_binance) and not public.exchange_user_has_coin_pro(p_owner) then return 'forbidden'; end if;
 if exists(select 1 from (values ('upbit_notices',p_upbit),('binance_notices',p_binance)) as v(id,opted) where opted and not exists(
   select 1 from public.event_radar_source_catalog c where c.id=v.id and c.enabled and p_asset=any(c.assets))) then return 'forbidden'; end if;
 result:=public.set_event_radar_preferences_v4(p_owner,p_asset,p_releases,p_corrections,p_minimum,p_quiet_from,p_quiet_to,p_revision,p_security,p_incidents,p_factors,p_bithumb);
 if result='ok' then update public.event_radar_alert_settings set upbit_alerts=p_upbit,binance_alerts=p_binance where user_id=p_owner and asset_id=p_asset; end if;
 return result;
end $$;
revoke all on function public.set_event_radar_preferences_v5(uuid,text,boolean,boolean,text,integer,integer,integer,boolean,boolean,boolean,boolean,boolean,boolean) from public,anon,authenticated;
grant execute on function public.set_event_radar_preferences_v5(uuid,text,boolean,boolean,text,integer,integer,integer,boolean,boolean,boolean,boolean,boolean,boolean) to service_role;

create or replace view public.event_radar_eligible with (security_invoker=true) as
 select s.user_id,s.asset_id,s.changed_at,e.source_id,r.event_id,r.version,r.tag,jsonb_set(r.facts,'{importance}',to_jsonb((case when r.facts->>'kind'='incident' and r.facts->'timeline'->-1 ? 'highAssets' and not ((r.facts->'timeline'->-1->'highAssets') ? s.asset_id) then 'normal' else r.facts->>'importance' end)::text)) as facts,r.change_kind,r.published_at,r.live_observation,
 case when r.change_kind='first' then r.published_at else coalesce(r.source_event_at,r.source_updated_at) end as effective_at
 from public.event_radar_alert_settings s join public.event_radar_assets a on a.id=s.asset_id and a.enabled
 join public.event_radar_links l on l.asset_id=s.asset_id join public.event_radar_releases e on e.id=l.event_id
 join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled
 join public.event_radar_release_versions r on r.event_id=e.id
 where (s.minimum='normal' or (case when r.facts->>'kind'='incident' and r.facts->'timeline'->-1 ? 'highAssets' and not ((r.facts->'timeline'->-1->'highAssets') ? s.asset_id) then 'normal' else r.facts->>'importance' end)='high' or r.change_kind in ('update','correction','tag_changed') and exists(select 1 from public.event_radar_inbox prev where prev.user_id=s.user_id and prev.event_id=r.event_id and prev.asset_id=s.asset_id and prev.version<r.version and not prev.replay))
 and case r.facts->>'kind' when 'release' then (s.releases and r.change_kind='first' or s.corrections and r.change_kind='tag_changed')
 when 'factor' then (r.facts->>'factor'='exchange_notice' and (case e.source_id when 'upbit_notices' then s.upbit_alerts when 'binance_notices' then s.binance_alerts when 'bithumb_notices' then s.bithumb_alerts else false end) and r.facts->>'status'<>'review' and r.change_kind in ('first','update','correction')) or s.factor_alerts and ((r.facts->>'factor'='escrow' and r.facts->>'status' in ('executed','cancelled')) or r.facts->>'factor'='governance') and r.change_kind in ('first','update','correction')
 when 'advisory' then s.security_advisories and (r.change_kind in ('first','update') or s.corrections and r.change_kind='correction')
 when 'incident' then s.exchange_incidents and (r.facts->'timeline'->-1->'assets') ? s.asset_id and (r.change_kind in ('first','update') or s.corrections and r.change_kind='correction') else false end
 and (s.quiet_from is null or (s.quiet_from<s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') not between s.quiet_from and s.quiet_to-1)
 or (s.quiet_from>s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') between s.quiet_to and s.quiet_from-1))
 and not exists(select 1 from public.event_radar_release_versions n where n.event_id=r.event_id and n.version>r.version and n.change_kind<>'metadata')
 and not exists(select 1 from public.account_deletion_requests d where d.user_id=s.user_id and d.status in ('pending','processing','failed'))
 and public.exchange_user_has_coin_pro(s.user_id);

alter table public.event_bithumb_frames add column quote_asset text not null default 'KRW';
create function public.claim_listing_frame(p_source text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare job record; key uuid:=gen_random_uuid();
begin
 if not pg_catalog.pg_try_advisory_xact_lock(82615013) then return null; end if;
 select e.id,l.asset_id,v.published_at,v.facts->'chartQuotes'->>l.asset_id as quote into job from public.event_radar_releases e
 join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled
 join public.event_radar_links l on l.event_id=e.id
 join lateral(select r.published_at,r.facts from public.event_radar_release_versions r where r.event_id=e.id order by r.version desc limit 1) v on true
 left join public.event_bithumb_frames b on b.event_id=e.id and b.asset_id=l.asset_id
 where e.source_id=p_source and p_source in ('upbit_notices','binance_notices') and v.facts->'chartQuotes' ? l.asset_id and v.facts->>'status'<>'review' and (b.quote_asset is distinct from v.facts->'chartQuotes'->>l.asset_id or not coalesce(b.complete,false) and (b.next_attempt is null or b.next_attempt<=now())) and (b.lease_until is null or b.lease_until<=now())
 order by b.next_attempt nulls first,v.published_at desc,e.id,l.asset_id limit 1;
 if not found then return null; end if;
 insert into public.event_bithumb_frames as existing(event_id,asset_id,quote_asset,lease,lease_until) values(job.id,job.asset_id,job.quote,key,now()+interval '2 minutes')
 on conflict(event_id,asset_id) do update set bars=case when existing.quote_asset=job.quote then existing.bars else '{}'::jsonb end,
  checked_at=case when existing.quote_asset=job.quote then existing.checked_at end,complete=false,quote_asset=job.quote,lease=key,lease_until=excluded.lease_until;
 return jsonb_build_object('id',job.id,'asset',job.asset_id,'published',job.published_at,'lease',key,'source',p_source,'quote',job.quote);
end $$;

revoke all on function public.claim_listing_frame(text) from public,anon,authenticated;
grant execute on function public.claim_listing_frame(text) to service_role;
create or replace function public.claim_event_radar_notice(p_owner uuid,p_token uuid,p_replay_event uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare notice jsonb; headline text;
begin
 notice:=public.claim_event_radar_notice_core(p_owner,p_token,p_replay_event);
 if notice->>'source' in ('bithumb_notices','upbit_notices','binance_notices') then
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
