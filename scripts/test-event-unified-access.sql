-- Runs exclusively inside the migration test's disposable PGlite DB.
do $$
declare
 basic uuid := '10000000-0000-4000-8000-000000000003';
 coin uuid := '10000000-0000-4000-8000-000000000001';
 stock uuid := '10000000-0000-4000-8000-000000000002';
 ev uuid; token_id uuid; claimed jsonb; slot text; n integer := 0;
begin
 if not public.event_user_has_pro(coin) or not public.event_user_has_pro(stock) or public.event_user_has_pro(basic) then raise exception 'event tier matrix'; end if;
 if has_function_privilege('authenticated','public.set_event_focus(uuid,text,boolean)','execute') or has_table_privilege('authenticated','public.event_watchlist','update') then raise exception 'client write access'; end if;
 if public.set_event_watch_asset(basic,'btc',true,500)<>'ok' or public.set_event_watch_asset(basic,'eth',true,500)<>'ok'
   or public.set_event_watch_asset(basic,'nvda',true,500)<>'limit' then raise exception 'mixed Basic limit'; end if;
 if public.set_event_focus(basic,'nvda',true)<>'unavailable' then raise exception 'unsaved focus'; end if;
 perform public.set_event_focus(basic,'btc',true);
 perform public.set_event_focus(basic,'eth',true);
 perform public.set_event_focus(basic,'btc',false);
 if (select count(*) from public.event_watchlist where user_id=basic and focus_since is not null)<>1
    or (select focus_since from public.event_watchlist where user_id=basic and asset_id='eth') is null then raise exception 'focus switching'; end if;
 for slot in select id from public.event_radar_assets where enabled order by market_scope,id limit 11 loop
   n:=n+1;
   if public.set_event_watch_asset(stock,slot,true,10)<>(case when n<=10 then 'ok' else 'limit' end) then raise exception 'Pro shared limit %',n; end if;
 end loop;
 if n<>11 then raise exception 'missing asset catalog'; end if;
 update public.event_watchlist set focus_since=now()-interval '2 minutes' where user_id=basic and asset_id='eth';
 insert into public.event_radar_releases(source_id,external_id,asset_id,first_seen_at) values ('geth_security','focus-fixture','eth',now()) returning id into ev;
 insert into public.event_radar_links values(ev,'eth');
 insert into public.event_radar_release_versions(event_id,version,tag,source_url,published_at,source_updated_at,detected_at,change_kind,live_observation,facts)
 values(ev,1,'test','https://example.invalid/official',now()-interval '1 minute',now()-interval '1 minute',now(),'first',true,'{"importance":"high","kind":"advisory"}');
 insert into public.push_tokens(user_id,token,enabled,platform,provider,markets,radar_bound_at) values(basic,'test-event-device',true,'android','fcm','{crypto,stocks}',now()) returning id into token_id;
 if public.deliver_event_radar_inbox(array['geth_security'],basic)<>1 or public.deliver_event_radar_inbox(array['geth_security'],basic)<>0 then raise exception 'Basic high event duplicate or missing'; end if;
 claimed:=public.claim_published_event_notice(basic,token_id,array['geth_security']);
 if claimed->>'event' is distinct from ev::text or public.prepare_event_radar_send((claimed->>'id')::uuid,basic,token_id) is distinct from 'test-event-device' then raise exception 'Basic notice claim'; end if;
 perform public.finish_event_radar_notice((claimed->>'id')::uuid,'accepted','test-only',null);
 insert into public.event_radar_release_versions(event_id,version,tag,source_url,published_at,source_updated_at,source_event_at,detected_at,change_kind,live_observation,facts)
 values(ev,2,'corrected','https://example.invalid/official',now()-interval '1 minute',now(),now(),now(),'correction',true,'{"importance":"high","kind":"advisory"}');
 n:=public.deliver_event_radar_inbox(array['geth_security'],basic);
 if n<>1 or not exists(select 1 from public.event_radar_inbox where user_id=basic and event_id=ev and version=2 and push_eligible) then raise exception 'same-event correction under exhausted high budget'; end if;
 claimed:=public.claim_published_event_notice(basic,token_id,array['geth_security']);
 if claimed->>'event' is distinct from ev::text then raise exception 'correction claim'; end if;
 perform public.set_event_watch_asset(basic,'eth',false,2);
 if public.prepare_event_radar_send((claimed->>'id')::uuid,basic,token_id) is not null then raise exception 'unfollowed correction was sent'; end if;
 if public.set_event_watch_asset(basic,'msft',true,2)<>'ok' or public.set_event_focus(basic,'msft',true)<>'ok' then raise exception 'focus must support switching to stocks'; end if;
 update public.event_watchlist set focus_since=now()-interval '2 minutes' where user_id=basic and asset_id='msft';
 insert into public.event_radar_source_state(id,ok,last_attempt,last_success) values ('filings_msft',true,now(),now()-interval '5 minutes')
 on conflict(id) do update set ok=true,last_attempt=excluded.last_attempt,last_success=excluded.last_success;
 insert into public.event_radar_observations(source_id,external_id,subject,source_at,observed_at,url,facts)
 values ('filings_msft','0000000000-00-876543','sec:0000789019',now()-interval '1 minute',now(),
 'https://www.sec.gov/Archives/edgar/data/789019/000000000000876543/test.htm',
 '{"cik":"0000789019","accession":"0000000000-00-876543","form":"8-K","items":["4.02"]}');
 n:=public.deliver_event_radar_inbox(array['filings_msft'],basic);
 if n<>1 then raise exception 'critical SEC filing was not delivered'; end if;
 claimed:=public.claim_published_event_notice(basic,token_id,array['filings_msft']);
 if claimed is null or public.prepare_event_radar_send((claimed->>'id')::uuid,basic,token_id) is distinct from 'test-event-device' then raise exception 'Basic SEC claim missing'; end if;
 perform public.finish_event_radar_notice((claimed->>'id')::uuid,'accepted','test-filing',null);
end $$;
