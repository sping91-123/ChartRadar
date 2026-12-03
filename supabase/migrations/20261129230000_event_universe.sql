-- Stable provider identifiers are mirrored in the client/worker asset catalog.
alter table public.event_radar_source_catalog add column issuer_cik text, add column repository text;
insert into public.event_radar_assets(id,enabled,market_scope) values
 ('btc',true,'crypto'),
 ('eth',true,'crypto'),
 ('sol',true,'crypto'),
 ('xrp',true,'crypto'),
 ('bch',true,'crypto'),
 ('ltc',true,'crypto'),
 ('avax',true,'crypto'),
 ('dot',true,'crypto'),
 ('dash',true,'crypto'),
 ('zec',true,'crypto'),
 ('stx',true,'crypto'),
 ('ada',true,'crypto'),
 ('doge',true,'crypto'),
 ('atom',true,'crypto'),
 ('xlm',true,'crypto'),
 ('fil',true,'crypto'),
 ('nvda',true,'stocks'),
 ('aapl',true,'stocks'),
 ('msft',true,'stocks'),
 ('googl',true,'stocks'),
 ('amzn',true,'stocks'),
 ('meta',true,'stocks'),
 ('tsla',true,'stocks'),
 ('avgo',true,'stocks'),
 ('amd',true,'stocks'),
 ('mu',true,'stocks'),
 ('tsm',true,'stocks'),
 ('asml',true,'stocks'),
 ('intc',true,'stocks'),
 ('qcom',true,'stocks'),
 ('orcl',true,'stocks'),
 ('crm',true,'stocks'),
 ('nflx',true,'stocks'),
 ('dis',true,'stocks'),
 ('jpm',true,'stocks'),
 ('bac',true,'stocks'),
 ('v',true,'stocks'),
 ('ma',true,'stocks'),
 ('wmt',true,'stocks'),
 ('cost',true,'stocks'),
 ('ko',true,'stocks'),
 ('pep',true,'stocks'),
 ('lly',true,'stocks'),
 ('jnj',true,'stocks'),
 ('unh',true,'stocks'),
 ('nvo',true,'stocks'),
 ('cvx',true,'stocks'),
 ('xom',true,'stocks'),
 ('tte',true,'stocks'),
 ('bhp',true,'stocks'),
 ('ge',true,'stocks'),
 ('cat',true,'stocks'),
 ('ba',true,'stocks'),
 ('shop',true,'stocks')
on conflict(id) do nothing;
update public.event_radar_source_catalog set assets=array['btc','eth','sol','xrp','bch','ltc','avax','dot','dash','zec','stx','ada','doge','atom','xlm','fil'] where id='coinbase_status';
insert into public.event_radar_source_catalog(id,assets,family,interval_minutes,issuer_cik,repository) values
 ('filings_nvda','{nvda}','reference',15,'0001045810',null),
 ('filings_aapl','{aapl}','reference',15,'0000320193',null),
 ('filings_msft','{msft}','reference',15,'0000789019',null),
 ('filings_googl','{googl}','reference',15,'0001652044',null),
 ('filings_amzn','{amzn}','reference',15,'0001018724',null),
 ('filings_meta','{meta}','reference',15,'0001326801',null),
 ('filings_tsla','{tsla}','reference',15,'0001318605',null),
 ('filings_avgo','{avgo}','reference',15,'0001730168',null),
 ('filings_amd','{amd}','reference',15,'0000002488',null),
 ('filings_mu','{mu}','reference',15,'0000723125',null),
 ('filings_tsm','{tsm}','reference',15,'0001046179',null),
 ('filings_asml','{asml}','reference',15,'0000937966',null),
 ('filings_intc','{intc}','reference',15,'0000050863',null),
 ('filings_qcom','{qcom}','reference',15,'0000804328',null),
 ('filings_orcl','{orcl}','reference',15,'0001341439',null),
 ('filings_crm','{crm}','reference',15,'0001108524',null),
 ('filings_nflx','{nflx}','reference',15,'0001065280',null),
 ('filings_dis','{dis}','reference',15,'0001744489',null),
 ('filings_jpm','{jpm}','reference',15,'0000019617',null),
 ('filings_bac','{bac}','reference',15,'0000070858',null),
 ('filings_v','{v}','reference',15,'0001403161',null),
 ('filings_ma','{ma}','reference',15,'0001141391',null),
 ('filings_wmt','{wmt}','reference',15,'0000104169',null),
 ('filings_cost','{cost}','reference',15,'0000909832',null),
 ('filings_ko','{ko}','reference',15,'0000021344',null),
 ('filings_pep','{pep}','reference',15,'0000077476',null),
 ('filings_lly','{lly}','reference',15,'0000059478',null),
 ('filings_jnj','{jnj}','reference',15,'0000200406',null),
 ('filings_unh','{unh}','reference',15,'0000731766',null),
 ('filings_nvo','{nvo}','reference',15,'0000353278',null),
 ('filings_cvx','{cvx}','reference',15,'0000093410',null),
 ('filings_xom','{xom}','reference',15,'0002115436',null),
 ('filings_tte','{tte}','reference',15,'0000879764',null),
 ('filings_bhp','{bhp}','reference',15,'0000811809',null),
 ('filings_ge','{ge}','reference',15,'0000040545',null),
 ('filings_cat','{cat}','reference',15,'0000018230',null),
 ('filings_ba','{ba}','reference',15,'0000012927',null),
 ('filings_shop','{shop}','reference',15,'0001594805',null),
 ('project_ltc','{ltc}','event',30,null,'litecoin-project/litecoin'),
 ('project_doge','{doge}','event',30,null,'dogecoin/dogecoin'),
 ('project_xlm','{xlm}','event',30,null,'stellar/stellar-core'),
 ('project_ada','{ada}','event',30,null,'IntersectMBO/cardano-node'),
 ('project_atom','{atom}','event',30,null,'cosmos/gaia'),
 ('project_fil','{fil}','event',30,null,'filecoin-project/lotus'),
 ('project_avax','{avax}','event',30,null,'ava-labs/avalanchego'),
 ('project_xrp','{xrp}','event',30,null,'XRPLF/rippled'),
 ('project_sol','{sol}','event',30,null,'anza-xyz/agave'),
 ('project_dash','{dash}','event',30,null,'dashpay/dash'),
 ('project_zec','{zec}','event',30,null,'zcash/zcash'),
 ('project_stx','{stx}','event',30,null,'stacks-network/stacks-core');

create function public.validate_event_disclosure() returns trigger language plpgsql set search_path='' as $$
declare cik text; base text;
begin
 select c.issuer_cik into strict cik from public.event_radar_source_catalog c where c.id=new.source_id and c.enabled;
 base:='https://www.sec.gov/Archives/edgar/data/'||cik::bigint||'/'||replace(new.external_id,'-','')||'/';
 if cik is null or new.subject is distinct from 'sec:'||cik or new.external_id !~ '^\d{10}-\d{2}-\d{6}$'
   or new.facts->>'cik' is distinct from cik or new.facts->>'accession' is distinct from new.external_id
   or coalesce(new.facts->>'form','') !~ '^(8-K|10-K|10-Q|6-K|20-F|40-F)(/A)?$'
   or jsonb_typeof(new.facts->'items') is distinct from 'array' or not starts_with(new.url,base)
   or substring(new.url from length(base)+1) !~* '^[a-z0-9_-][a-z0-9_.-]*\.html?$'
   or new.source_at>new.observed_at+interval '5 minutes' then raise exception 'invalid_issuer_evidence'; end if;
 return new;
end $$;
create trigger event_disclosure_evidence before insert or update on public.event_radar_observations
 for each row when (left(new.source_id,8)='filings_') execute function public.validate_event_disclosure();
revoke all on function public.validate_event_disclosure() from public,anon,authenticated;
create index event_observation_subject_recent on public.event_radar_observations(source_id,subject,source_at desc,observed_at desc);

create or replace function public.store_event_radar_fact(p_source text,p_item jsonb,p_seen timestamptz)
returns text language plpgsql security invoker set search_path='' as $$
declare
 ext text:=p_item->>'externalId'; tag_value text:=p_item->>'tag'; link text:=p_item->>'url'; fact jsonb:=p_item->'facts';
 v_asset_ids text[]; old_assets text[]; eid uuid; prev public.event_radar_release_versions; change text;
 pub timestamptz:=(p_item->>'published')::timestamptz; upd timestamptz:=(p_item->>'updated')::timestamptz;
 metadata_enrichment boolean:=false;
 fact_time timestamptz:=coalesce((p_item->>'sourceEventTime')::timestamptz,upd);
begin
 select array_agg(distinct x order by x) into v_asset_ids from jsonb_array_elements_text(p_item->'assets') x;
 if not exists(select 1 from public.event_radar_source_catalog s where s.id=p_source and s.enabled and family='event' and cardinality(v_asset_ids)>0 and v_asset_ids<@s.assets)
   or p_seen is null or fact->>'kind' is null or ext is null or length(ext)>240 or tag_value is null or length(tag_value)>180 or link is null or pub is null or upd is null or fact is null
   or coalesce(fact->>'importance','') not in ('normal','high') or greatest(upd,pub,fact_time)>p_seen+interval '5 minutes'
   then raise exception 'invalid_event_evidence'; end if;
 if not (case p_source
   when 'bitcoin_core' then ext~'^[0-9]+$' and tag_value~'^v[0-9]+(\.[0-9]+){1,3}$' and link='https://github.com/bitcoin/bitcoin/releases/tag/'||tag_value and fact->>'kind'='release'
   when 'geth_releases' then ext~'^[0-9]+$' and tag_value~'^v[0-9]+(\.[0-9]+){1,3}$' and link='https://github.com/ethereum/go-ethereum/releases/tag/'||tag_value and fact->>'kind'='release'
   when 'geth_security' then ext~'^GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$' and link='https://github.com/ethereum/go-ethereum/security/advisories/'||ext and fact->>'kind'='advisory'
   when 'bitcoin_security' then ext~'^/en/[0-9]{4}/[0-9]{2}/[0-9]{2}/[A-Za-z0-9-]+/$' and link='https://bitcoincore.org'||ext and fact->>'kind'='advisory'
   when 'coinbase_status' then ext~'^[a-z0-9]{12}$' and link='https://status.coinbase.com/incidents/'||ext and fact->>'kind'='incident'
   else exists(select 1 from public.event_radar_source_catalog c where c.id=p_source and c.repository is not null
     and v_asset_ids=c.assets and ext~'^[0-9]+$' and tag_value~'^v?[0-9]+(\.[0-9]+){1,3}$'
     and link='https://github.com/'||c.repository||'/releases/tag/'||tag_value and fact->>'kind'='release') end) then raise exception 'unverified_event_source'; end if;
 insert into public.event_radar_releases(source_id,external_id,asset_id,first_seen_at) values(p_source,ext,v_asset_ids[1],p_seen) on conflict do nothing;
 select id into strict eid from public.event_radar_releases where source_id=p_source and external_id=ext for update;
 select * into prev from public.event_radar_release_versions where event_id=eid order by version desc limit 1;
 select array_agg(asset_id order by asset_id) into old_assets from public.event_radar_links where event_id=eid;
 if p_source='coinbase_status' and upd=prev.source_updated_at and pub=prev.published_at and tag_value=prev.tag and link=prev.source_url
   and v_asset_ids=old_assets and fact-'timeline'=prev.facts-'timeline' and jsonb_array_length(fact->'timeline')>0
   and not exists(select 1 from jsonb_array_elements(prev.facts->'timeline') el where el ? 'highAssets')
   and not exists(select 1 from jsonb_array_elements(fact->'timeline') el where jsonb_typeof(el->'highAssets') is distinct from 'array')
   and (select jsonb_agg(el-'highAssets' order by pos) from jsonb_array_elements(fact->'timeline') with ordinality points(el,pos))=prev.facts->'timeline' then
   metadata_enrichment:=true;
 end if;
 -- Historical component-map expansion is an attribution change. Keep it out of the notification stream.
 if p_source='coinbase_status' and upd=prev.source_updated_at and pub=prev.published_at and tag_value=prev.tag
   and link=prev.source_url and old_assets <@ v_asset_ids and old_assets<>v_asset_ids and not exists (
     select 1 from jsonb_array_elements(prev.facts->'timeline') old where not exists (
       select 1 from jsonb_array_elements(fact->'timeline') fresh where
       (old->>'id',old->>'status',old->>'at',old->>'updated')=(fresh->>'id',fresh->>'status',fresh->>'at',fresh->>'updated')
       and (fresh->'assets') @> (old->'assets'))) then metadata_enrichment:=true; end if;
 if prev.version is not null and upd<=prev.source_updated_at and not metadata_enrichment then
   if upd=prev.source_updated_at and (fact<>prev.facts or pub<>prev.published_at or tag_value<>prev.tag or v_asset_ids is distinct from old_assets) then return 'conflict'; end if;
   return 'unchanged';
 end if;
 change:=case when metadata_enrichment then 'metadata' when prev.version is null then 'first' when tag_value<>prev.tag and fact->>'kind'='release' then 'tag_changed'
   when fact->>'status'='withdrawn' and fact->>'status' is distinct from prev.facts->>'status' then 'correction'
   when fact->>'kind'='incident' and (fact->'timeline'->-1->'assets') is distinct from (prev.facts->'timeline'->-1->'assets') then 'update'
   when fact->>'kind'='incident' and fact->'timeline'->-1->'highAssets' is distinct from prev.facts->'timeline'->-1->'highAssets' then 'update'
   when (fact->>'status',fact->>'importance',v_asset_ids) is distinct from (prev.facts->>'status',prev.facts->>'importance',old_assets) then 'update' else 'metadata' end;
 insert into public.event_radar_release_versions(event_id,version,tag,source_url,published_at,source_updated_at,detected_at,change_kind,live_observation,facts,source_event_at)
 values(eid,coalesce(prev.version,0)+1,tag_value,link,pub,upd,p_seen,change,not metadata_enrichment and coalesce((p_item->>'live')::boolean,false),fact,fact_time);
 delete from public.event_radar_links where event_id=eid and not(asset_id=any(v_asset_ids));
 insert into public.event_radar_links select eid,unnest(v_asset_ids) on conflict do nothing;
 return change;
end $$;

create or replace function public.claim_event_radar_source(p_source text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  claimed public.event_radar_source_state;
begin
  if not exists(select 1 from public.event_radar_source_catalog where id=p_source and enabled) then raise exception 'unknown source'; end if;
  if exists(select 1 from public.event_radar_source_state paused
    where paused.error_code in ('http_403','http_429') and paused.next_attempt_at>now()
    and ((p_source like 'filings!_%' escape '!' or p_source='sec_nvda')
      and (paused.id like 'filings!_%' escape '!' or paused.id='sec_nvda')
    or (p_source like 'project!_%' escape '!' or p_source in ('bitcoin_core','geth_releases','geth_security','geth_citations'))
      and (paused.id like 'project!_%' escape '!' or paused.id in ('bitcoin_core','geth_releases','geth_security','geth_citations'))))
    then return null; end if;
  insert into public.event_radar_source_state as s (id,last_attempt,ok,lease_id,lease_until)
    values (p_source,now(),false,gen_random_uuid(),now()+interval '2 minutes')
  on conflict(id) do update set last_attempt=now(),lease_id=gen_random_uuid(),lease_until=now()+interval '2 minutes'
    where (s.lease_until is null or s.lease_until <= now()) and (s.next_attempt_at is null or s.next_attempt_at <= now())
  returning * into claimed;
  if claimed.id is null then return null; end if;
  return jsonb_build_object('lease',claimed.lease_id,'lastSuccess',claimed.last_success,'page',claimed.cursor_page,'etag',claimed.page_etag,'coveredUntil',claimed.covered_until,'hashes',case when p_source='bitcoin_chain' then (select coalesce(jsonb_agg(sample.hash),'[]'::jsonb) from (
     select candidates.hash from (select o.facts->>'hash' as hash,max(o.source_at) as latest from public.event_radar_observations o where o.source_id='midgard_actions' group by 1 order by latest desc limit 12) candidates
     left join lateral(select obs.facts,obs.observed_at from public.event_radar_observations obs where obs.source_id='bitcoin_chain' and obs.external_id=candidates.hash order by obs.observed_at desc limit 1) prev on true
     where prev.observed_at is null or (prev.facts->>'confirmations')::bigint<6 or (prev.facts->>'status'='not_found' and (prev.facts->>'retryAfter')::timestamptz<=now()) order by prev.observed_at nulls first,candidates.latest desc limit 2) sample) end);
end
$$;

create function public.event_discovery_assets(p_sources text[]) returns setof text
language sql stable security invoker set search_path='' as $$
 with observations as (
   select o.subject, c.assets[1] asset,max(o.source_at) at from public.event_radar_observations o
   join public.event_radar_source_catalog c on o.source_id=c.id and c.enabled and (c.issuer_cik is not null or c.id='sec_nvda')
   where c.id=any(p_sources) group by o.subject,c.assets[1]
   union all
   select l.asset_id,l.asset_id,max(v.published_at) from public.event_radar_links l join public.event_radar_releases e on e.id=l.event_id
   join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled and c.id=any(p_sources)
   join public.event_radar_release_versions v on v.event_id=e.id group by l.asset_id
 ), rankings as (
   select a.id,row_number() over(partition by a.market_scope order by max(o.at) desc,a.id) rank
   from observations o join public.event_radar_assets a on a.id=o.asset and a.enabled group by a.id,a.market_scope
 ) select id from rankings where rank<=3 order by rank,id
$$;
revoke all on function public.event_discovery_assets(text[]) from public,anon,authenticated;
grant execute on function public.event_discovery_assets(text[]) to service_role;
notify pgrst, 'reload schema';
