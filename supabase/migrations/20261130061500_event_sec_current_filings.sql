-- Keep each original stock's stable asset ID. Newly verified listings have a separate stock namespace.
with issuers(asset,cik,quarters) as (values
 ('stock-coin','0001679788',true),
 ('stock-crcl','0001876042',true),
 ('stock-hood','0001783879',true),
 ('stock-mstr','0001050446',true),
 ('stock-mara','0001507605',true),
 ('stock-riot','0001167419',true),
 ('stock-clsk','0000827876',true),
 ('stock-bmnr','0001829311',false),
 ('stock-hut','0001964789',false),
 ('stock-iren','0001878848',false),
 ('stock-cifr','0001819989',false),
 ('stock-wulf','0001083301',false),
 ('stock-glxy','0001859392',false),
 ('stock-xyz','0001512673',false),
 ('stock-pypl','0001633917',false),
 ('stock-sofi','0001818874',false),
 ('stock-afrm','0001820953',false),
 ('stock-nu','0001691493',false),
 ('stock-pltr','0001321655',true),
 ('stock-app','0001751008',true),
 ('stock-snow','0001640147',true),
 ('stock-ddog','0001561550',false),
 ('stock-net','0001477333',true),
 ('stock-crwd','0001535527',false),
 ('stock-panw','0001327567',true),
 ('stock-ftnt','0001262039',false),
 ('stock-zs','0001713683',false),
 ('stock-mdb','0001441816',false),
 ('stock-team','0001650372',false),
 ('stock-now','0001373715',false),
 ('stock-wday','0001327811',false),
 ('stock-adbe','0000796343',false),
 ('stock-intu','0000896878',false),
 ('stock-acn','0001467373',false),
 ('stock-ibm','0000051143',false),
 ('stock-csco','0000858877',false),
 ('stock-dell','0001571996',false),
 ('stock-hpe','0001645590',false),
 ('stock-hpq','0000047217',false),
 ('stock-smci','0001375365',false),
 ('stock-anet','0001596532',false),
 ('stock-vrt','0001674101',true),
 ('stock-crwv','0001769628',false),
 ('stock-nbis','0001513845',false),
 ('stock-docn','0001582961',false),
 ('stock-amat','0000006951',false),
 ('stock-lrcx','0000707549',false),
 ('stock-klac','0000319201',false),
 ('stock-txn','0000097476',false),
 ('stock-adi','0000006281',false),
 ('stock-nxpi','0001413447',false),
 ('stock-mrvl','0001835632',false),
 ('stock-arm','0001973239',false),
 ('stock-mchp','0000827054',false),
 ('stock-mpwr','0001280452',false),
 ('stock-wdc','0000106040',false),
 ('stock-sndk','0002023554',true),
 ('stock-stx','0001137789',true),
 ('stock-cdns','0000813672',false),
 ('stock-snps','0000883241',false),
 ('stock-ter','0000097210',false),
 ('stock-asx','0001122411',false),
 ('stock-amkr','0001047127',false),
 ('stock-cien','0000936395',false),
 ('stock-lite','0001633978',false),
 ('stock-cohr','0000820318',false),
 ('stock-de','0000315189',false),
 ('stock-hon','0000773840',false),
 ('stock-etn','0001551182',false),
 ('stock-emr','0000032604',false),
 ('stock-itw','0000049826',false),
 ('stock-ph','0000076334',false),
 ('stock-cmi','0000026172',false),
 ('stock-gev','0001996810',true),
 ('stock-gehc','0001932393',false),
 ('stock-rtx','0000101829',false),
 ('stock-lmt','0000936468',false),
 ('stock-noc','0001133421',false),
 ('stock-gd','0000040533',false),
 ('stock-lhx','0000202058',false),
 ('stock-ktos','0001069258',false),
 ('stock-hii','0001501585',false),
 ('stock-avav','0001368622',false),
 ('stock-rklb','0001819994',true),
 ('stock-asts','0001780312',false),
 ('stock-lunr','0001844452',false),
 ('stock-rdw','0001819810',false),
 ('stock-pl','0001836833',false),
 ('stock-spir','0001816017',false),
 ('stock-ionq','0001824920',true),
 ('stock-rgti','0001838359',false),
 ('stock-qbts','0001907982',false),
 ('stock-qubt','0001758009',false),
 ('stock-oklo','0001849056',true),
 ('stock-smr','0001822966',false),
 ('stock-leu','0001065059',false),
 ('stock-ccj','0001009001',false),
 ('stock-ceg','0001868275',true),
 ('stock-vst','0001692819',false),
 ('stock-nee','0000753308',false),
 ('stock-duk','0001326160',false),
 ('stock-so','0000092122',false),
 ('stock-aep','0000004904',false),
 ('stock-exc','0001109357',false),
 ('stock-fslr','0001274494',false),
 ('stock-enph','0001463101',false),
 ('stock-be','0001664703',false),
 ('stock-flnc','0001868941',false),
 ('stock-cop','0001163165',false),
 ('stock-slb','0000087347',false),
 ('stock-eog','0000821189',false),
 ('stock-oxy','0000797468',false),
 ('stock-mpc','0001510295',false),
 ('stock-psx','0001534701',false),
 ('stock-vlo','0001035002',false),
 ('stock-shel','0001306965',false),
 ('stock-bp','0000313807',false),
 ('stock-pbr','0001119639',false),
 ('stock-baba','0001577552',false),
 ('stock-pdd','0001737806',false),
 ('stock-jd','0001549802',false),
 ('stock-bidu','0001329099',false),
 ('stock-ntes','0001110646',false),
 ('stock-se','0001703399',false),
 ('stock-meli','0001099590',false),
 ('stock-cpng','0001834584',true),
 ('stock-kb','0001445930',false),
 ('stock-shg','0001263043',false),
 ('stock-wf','0001264136',false),
 ('stock-kt','0000892450',false),
 ('stock-skm','0001015650',false),
 ('stock-pkx','0000889132',false),
 ('stock-kep','0000887225',false),
 ('stock-lpl','0001290109',false),
 ('stock-tm','0001094517',false),
 ('stock-hmc','0000715153',false),
 ('stock-sony','0000313838',false),
 ('stock-sap','0001000184',false),
 ('stock-nvs','0001114448',false),
 ('stock-azn','0000901832',false),
 ('stock-sny','0001121404',false),
 ('stock-gsk','0001131399',false),
 ('stock-hsbc','0001089113',false),
 ('stock-ubs','0001610520',false),
 ('stock-db','0001159508',false),
 ('stock-c','0000831001',false),
 ('stock-gs','0000886982',false),
 ('stock-ms','0000895421',false),
 ('stock-wfc','0000072971',false),
 ('stock-axp','0000004962',false),
 ('stock-cof','0000927628',false),
 ('stock-blk','0002012383',false),
 ('stock-bx','0001393818',false),
 ('stock-kkr','0001404912',false),
 ('stock-schw','0000316709',false),
 ('stock-cme','0001156375',false),
 ('stock-ice','0001571949',false),
 ('stock-spgi','0000064040',false),
 ('stock-mco','0001059556',false),
 ('stock-cb','0000896159',false),
 ('stock-pgr','0000080661',false),
 ('stock-aon','0000315293',false),
 ('stock-abbv','0001551152',false),
 ('stock-mrk','0000310158',false),
 ('stock-pfe','0000078003',false),
 ('stock-amgn','0000318154',false),
 ('stock-gild','0000882095',false),
 ('stock-regn','0000872589',false),
 ('stock-vrtx','0000875320',false),
 ('stock-bmy','0000014272',false),
 ('stock-mrna','0001682852',false),
 ('stock-bntx','0001776985',false),
 ('stock-isrg','0001035267',false),
 ('stock-abt','0000001800',false),
 ('stock-tmo','0000097745',false),
 ('stock-dhr','0000313616',false),
 ('stock-bsx','0000885725',false),
 ('stock-syk','0000310764',false),
 ('stock-mdt','0001613103',false),
 ('stock-cvs','0000064803',false),
 ('stock-ci','0001739940',false),
 ('stock-elv','0001156039',false),
 ('stock-hca','0000860730',false),
 ('stock-ttwo','0000946581',false),
 ('stock-rblx','0001315098',false),
 ('stock-u','0001810806',false),
 ('stock-spot','0001639920',false),
 ('stock-uber','0001543151',false),
 ('stock-lyft','0001759509',false),
 ('stock-dash','0001792789',true),
 ('stock-abnb','0001559720',false),
 ('stock-bkng','0001075531',false),
 ('stock-expe','0001324424',false),
 ('stock-rcl','0000884887',false),
 ('stock-ccl','0000815097',false),
 ('stock-dal','0000027904',false),
 ('stock-ual','0000100517',false),
 ('stock-aal','0000006201',false),
 ('stock-fdx','0001048911',false),
 ('stock-ups','0001090727',false),
 ('stock-unp','0000100885',false),
 ('stock-csx','0000277948',false),
 ('stock-gm','0001467858',false),
 ('stock-f','0000037996',false),
 ('stock-rivn','0001874178',false),
 ('stock-lcid','0001811210',false),
 ('stock-nio','0001736541',false),
 ('stock-li','0001791706',false),
 ('stock-xpev','0001810997',false),
 ('stock-hd','0000354950',false),
 ('stock-low','0000060667',false),
 ('stock-tgt','0000027419',false),
 ('stock-tjx','0000109198',false),
 ('stock-nke','0000320187',false),
 ('stock-lulu','0001397187',false),
 ('stock-sbux','0000829224',false),
 ('stock-mcd','0000063908',false),
 ('stock-cmg','0001058090',false),
 ('stock-yum','0001041061',false),
 ('stock-pm','0001413329',false),
 ('stock-mo','0000764180',false),
 ('stock-pg','0000080424',false),
 ('stock-cl','0000021665',false),
 ('stock-mdlz','0001103982',false),
 ('stock-t','0000732717',false),
 ('stock-vz','0000732712',false),
 ('stock-tmus','0001283699',false),
 ('stock-cmcsa','0001166691',false),
 ('stock-amt','0001053507',false),
 ('stock-eqix','0001101239',false),
 ('stock-dlr','0001297996',false),
 ('stock-pld','0001045609',false),
 ('stock-o','0000726728',false),
 ('stock-fcx','0000831259',false),
 ('stock-nem','0001164727',false),
 ('stock-aa','0001675149',false),
 ('stock-nue','0000073309',false),
 ('stock-stld','0001022671',false),
 ('stock-apd','0000002969',false),
 ('stock-lin','0001707925',false),
 ('stock-shw','0000089800',false),
 ('stock-mmm','0000066740',false)
), stock_assets as (
 insert into public.event_radar_assets(id,market_scope,enabled) select asset,'stocks',true from issuers returning id
)
insert into public.event_radar_source_catalog(id,assets,family,interval_minutes,issuer_cik)
select 'filings_'||i.asset,array[i.asset],'reference',360,i.cik from issuers i join stock_assets a on a.id=i.asset
union all
select 'earnings_'||i.asset,array[i.asset],'reference',720,i.cik from issuers i join stock_assets a on a.id=i.asset where i.quarters;
insert into public.event_radar_source_catalog(id,assets,family,interval_minutes) values
 ('sec_current_8k','{}','directory',5),('sec_current_10q','{}','directory',5),('sec_current_10k','{}','directory',5),
 ('sec_current_6k','{}','directory',5),('sec_current_20f','{}','directory',5),('sec_current_40f','{}','directory',5);

create table public.event_sec_filing_hints (
 source_id text not null references public.event_radar_source_catalog(id),
 accession text not null, form text not null, index_url text not null, accepted_at timestamptz not null, first_seen_at timestamptz not null,
 verified_at timestamptz check(verified_at>=first_seen_at),
 primary key(source_id,accession)
);
create index event_sec_hint_age on public.event_sec_filing_hints(first_seen_at) where verified_at is null;
create index event_watchlist_by_asset on public.event_watchlist(asset_id);
alter table public.event_sec_filing_hints enable row level security;
revoke all on public.event_sec_filing_hints from public,anon,authenticated;
grant select,insert,update,delete on public.event_sec_filing_hints to service_role;

-- A recent index entry can also establish freshness on an issuer's very first submissions read.
create or replace function public.index_verified_filing() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 perform public.record_filing_event(new,new.source_at between new.observed_at-interval '1 hour' and new.observed_at and (
  exists(select 1 from public.event_radar_source_state s where s.id=new.source_id and s.last_success is not null and new.source_at>=s.last_success-interval '15 minutes')
  or exists(select 1 from public.event_sec_filing_hints h where h.source_id=new.source_id and h.accession=new.external_id
    and h.form=new.facts->>'form' and h.accepted_at=new.source_at and h.first_seen_at between new.source_at and new.observed_at)));
 return new;
end $$;

-- Discovery hints only schedule an issuer read. A hint cannot create an event or notification.
alter function public.finish_event_radar_source(text,uuid,jsonb) rename to finish_event_radar_before_sec_current;
create function public.finish_event_radar_source(p_source text,p_lease uuid,p_result jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare saved boolean; seen timestamptz; basis text; r jsonb; src text; accession text; cik text; accepted timestamptz; added int; prior_head timestamptz; matched timestamptz;
begin
 if left(p_source,12)='sec_current_' then select covered_until into prior_head from public.event_radar_source_state where id=p_source; end if;
 saved:=public.finish_event_radar_before_sec_current(p_source,p_lease,p_result);
 if not saved or p_result ? 'error' then return saved; end if;
 seen:=(p_result->>'observed')::timestamptz;
 if left(p_source,12)='sec_current_' then
  basis:=case p_source when 'sec_current_8k' then '8-K' when 'sec_current_10q' then '10-Q' when 'sec_current_10k' then '10-K'
   when 'sec_current_6k' then '6-K' when 'sec_current_20f' then '20-F' when 'sec_current_40f' then '40-F' end;
  if basis is null or jsonb_typeof(p_result->'items') is distinct from 'array' or jsonb_array_length(p_result->'items')>300 or seen is null
     or seen>clock_timestamp()+interval '5 minutes' then raise exception 'invalid_current_feed'; end if;
  delete from public.event_sec_filing_hints where verified_at is null and first_seen_at<seen-interval '7 days';
  if (p_result->>'gap')::boolean and (p_result->>'coveredUntil')::timestamptz>prior_head then
   update public.event_radar_source_state s set next_attempt_at=least(next_attempt_at,seen)
    where s.error_code is null and exists(select 1 from public.event_radar_source_catalog c join public.event_radar_assets a on c.id='filings_'||a.id
     where c.id=s.id and c.enabled and a.enabled and a.market_scope='stocks');
  end if;
  for r in select value from jsonb_array_elements(p_result->'items') loop
   accession:=r->>'accession'; cik:=r->>'cik'; accepted:=(r->>'at')::timestamptz;
   if (cik~'^[0-9]{10}$' and cik::bigint>0 and accession~'^[0-9]{10}-[0-9]{2}-[0-9]{6}$' and r->>'form' in (basis,basis||'/A')
    and r->>'url'='https://www.sec.gov/Archives/edgar/data/'||cik::bigint::text||'/'||replace(accession,'-','')||'/'||accession||'-index.htm'
    and accepted<=seen+interval '5 minutes') is not true then raise exception 'invalid_current_filing_hint'; end if;
   if accepted<seen-interval '7 days' then continue; end if;
   for src in select c.id from public.event_radar_source_catalog c join public.event_radar_assets a on c.id='filings_'||a.id
    where c.issuer_cik=cik and c.enabled and a.enabled and a.market_scope='stocks' loop
    select min(o.observed_at) into matched from public.event_radar_observations o where o.source_id=src and o.external_id=accession
     and o.subject='sec:'||cik and o.facts->>'form'=r->>'form' and o.source_at=accepted;
    insert into public.event_sec_filing_hints values(src,accession,r->>'form',r->>'url',accepted,seen,case when matched is not null then greatest(matched,seen) end) on conflict do nothing;
    get diagnostics added=row_count;
    if added=0 and matched is not null then
     update public.event_sec_filing_hints h set verified_at=greatest(h.first_seen_at,seen,matched)
      where h.source_id=src and h.accession=r->>'accession' and h.form=r->>'form' and h.index_url=r->>'url'
       and h.accepted_at=accepted and h.verified_at is null;
    end if;
    if added=1 and matched is null then
     update public.event_radar_source_state set next_attempt_at=least(next_attempt_at,seen) where id=src and error_code is null;
    end if;
   end loop;
  end loop;
 elsif left(p_source,8)='filings_' and left(p_source,12)<>'filings_etp_' then
  update public.event_sec_filing_hints h set verified_at=greatest(seen,h.first_seen_at)
  where h.source_id=p_source and h.verified_at is null and exists(select 1 from public.event_radar_observations o
   where o.source_id=h.source_id and o.external_id=h.accession and o.facts->>'form'=h.form and o.source_at=h.accepted_at
    and o.subject='sec:'||(select issuer_cik from public.event_radar_source_catalog where id=p_source));
  if exists(select 1 from public.event_sec_filing_hints h where h.source_id=p_source and h.verified_at is null and h.first_seen_at>=seen-interval '30 minutes') then
   update public.event_radar_source_state set next_attempt_at=least(next_attempt_at,seen+interval '5 minutes') where id=p_source and error_code is null;
  end if;
 end if;
 return saved;
end $$;
revoke all on function public.finish_event_radar_source(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.finish_event_radar_source(text,uuid,jsonb) to service_role;

create function public.due_event_sec_sources(p_sources text[],p_limit integer)
returns jsonb language sql stable security invoker set search_path='' as $$
 with due as (
  select c.id,s.last_attempt,
   exists(select 1 from public.event_sec_filing_hints h where h.source_id=c.id and h.verified_at is null and h.first_seen_at>=now()-interval '30 minutes') as pending,
   exists(select 1 from public.event_watchlist w where w.asset_id=c.assets[1]) as watched
  from public.event_radar_source_catalog c left join public.event_radar_source_state s on s.id=c.id
  where c.enabled and c.id=any(p_sources) and (left(c.id,8)='filings_' or left(c.id,9)='earnings_' or left(c.id,10)='ownership_' or c.id='sec_nvda')
   and (s.lease_until is null or s.lease_until<=now()) and (s.next_attempt_at is null or s.next_attempt_at<=now())
 ), ranked as (
  select *,row_number() over(order by pending desc,watched desc,last_attempt nulls first,id) as urgent,
    row_number() over(order by last_attempt nulls first,id) as oldest from due
 ), budget as (select greatest(0,least(64,coalesce(p_limit,0))) as n),
 selected as (
  select id,case when urgent<=greatest(1,n-n/4) then 0 else 1 end as tier,urgent,oldest from ranked,budget
  order by tier,case when urgent<=greatest(1,n-n/4) then urgent else oldest end,id limit (select n from budget)
 )
 select coalesce(jsonb_agg(id order by tier,case when tier=0 then urgent else oldest end,id),'[]') from selected
$$;
revoke all on function public.due_event_sec_sources(text[],integer) from public,anon,authenticated;
grant execute on function public.due_event_sec_sources(text[],integer) to service_role;

create or replace function public.claim_event_radar_source(p_source text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  claimed public.event_radar_source_state;
begin
  if not exists(select 1 from public.event_radar_source_catalog where id=p_source and enabled) then raise exception 'unknown source'; end if;
  if exists(select 1 from public.event_radar_source_state paused
    where paused.error_code in ('http_403','http_429') and paused.next_attempt_at>now()
    and ((left(p_source,8)='filings_' or left(p_source,9)='earnings_' or left(p_source,10)='ownership_' or p_source='sec_nvda' or left(p_source,12)='sec_current_')
      and (left(paused.id,8)='filings_' or left(paused.id,9)='earnings_' or left(paused.id,10)='ownership_' or paused.id='sec_nvda' or left(paused.id,12)='sec_current_')
    or (p_source like 'project!_%' escape '!' or p_source in ('bitcoin_core','geth_releases','geth_security','geth_citations','baby_unlocks','tia_unlocks'))
      and (paused.id like 'project!_%' escape '!' or paused.id in ('bitcoin_core','geth_releases','geth_security','geth_citations','baby_unlocks','tia_unlocks'))))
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
notify pgrst,'reload schema';
