-- Run with psql on a disposable local restore. No network provider is contacted.
\set ON_ERROR_STOP on
begin;
do $$ begin
 if current_database() !~ '^radar_restore_[a-f0-9]{32}$' then raise exception 'Use a disposable verification database'; end if;
end $$;
set local statement_timeout='90s';
create temporary table test_audience as select gen_random_uuid() owner, gen_random_uuid() device from generate_series(1,:audience_size);
insert into auth.users(id) select owner from test_audience;
insert into public.subscriptions(user_id,plan,market_scope,provider,status,current_period_end)
 select owner,'stocks_monthly','stocks','manual','active',now()+interval '1 day' from test_audience;
insert into public.event_watchlist(user_id,asset_id) select owner,'msft' from test_audience;
insert into public.event_radar_alert_settings(user_id,asset_id,releases,corrections,minimum,filing_current,changed_at)
 select owner,'msft',false,false,'normal',true,now()-interval '2 minutes' from test_audience;
insert into public.push_tokens(id,user_id,token,platform,provider,markets,enabled)
 select device,owner,'local-only-'||device,'android','fcm','{stocks}',true from test_audience;
insert into public.event_radar_source_state(id,ok,last_attempt,last_success) values ('filings_msft',true,now(),now()-interval '5 minutes')
 on conflict(id) do update set ok=true,last_attempt=excluded.last_attempt,last_success=excluded.last_success;
insert into public.event_radar_observations(source_id,external_id,subject,source_at,observed_at,url,facts)
 values ('filings_msft','0000000000-00-876543','sec:0000789019',now()-interval '1 minute',now(),
 'https://www.sec.gov/Archives/edgar/data/789019/000000000000876543/test.htm',
 '{"cik":"0000789019","accession":"0000000000-00-876543","form":"8-K","items":["4.02"]}');
analyze public.event_radar_alert_settings;
analyze public.event_watchlist;
analyze public.subscriptions;
analyze public.push_tokens;
do $$
declare input_count int; inbox_count int:=0; accepted int:=0; batch int; target record; notice jsonb; started timestamptz:=clock_timestamp();
begin
 select count(*) into input_count from test_audience;
 loop
   batch:=public.deliver_event_radar_inbox(array['filings_msft']);
   exit when batch=0;
   inbox_count:=inbox_count+batch;
 end loop;
 raise notice 'Observed % eligible inbox records in % for % fixture owners',inbox_count,clock_timestamp()-started,input_count;
 if (select count(*) from public.event_radar_inbox i join test_audience t on i.user_id=t.owner where i.push_eligible and not i.replay)<>input_count then raise exception 'Inbox eligibility mismatch'; end if;
 started:=clock_timestamp();
 loop
   batch:=0;
   for target in select q.* from public.event_radar_dispatch_targets(array['filings_msft'],50) q join test_audience t on t.owner=q.owner_id loop
     notice:=public.claim_published_event_notice(target.owner_id,target.device_id,array['filings_msft']);
     if notice is null or public.prepare_event_radar_send((notice->>'id')::uuid,target.owner_id,target.device_id) is distinct from 'local-only-'||target.device_id then raise exception 'Claim or preparation mismatch'; end if;
     if not public.finish_event_radar_notice((notice->>'id')::uuid,'accepted','projects/fixture/messages/'||(notice->>'id'),null) then raise exception 'Could not finish fixture notice'; end if;
     batch:=batch+1;
   end loop;
   accepted:=accepted+batch;
   exit when batch=0;
 end loop;
 if accepted<>input_count then raise exception 'Expected %, delivered %',input_count,accepted; end if;
 raise notice 'Prepared and recorded % distinct synthetic acceptances in % (single SQL session, no FCM)',accepted,clock_timestamp()-started;
end $$;
rollback;
