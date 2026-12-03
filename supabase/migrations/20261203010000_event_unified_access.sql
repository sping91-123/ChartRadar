-- A subscription in either market opens event monitoring. Original product scopes remain on the ledger.
create function public.event_user_has_pro(p_owner uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select public.exchange_user_has_coin_pro(p_owner) or public.event_user_has_stock_access(p_owner)
$$;
revoke all on function public.event_user_has_pro(uuid) from public, anon, authenticated;
grant execute on function public.event_user_has_pro(uuid) to service_role;

create or replace function public.set_event_radar_preferences(p_owner uuid,p_asset text,p_releases boolean,p_corrections boolean,p_minimum text,p_quiet_from integer,p_quiet_to integer,p_revision integer)
returns text language plpgsql security definer set search_path='' as $$
declare old_revision integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_owner::text,719));
  if not exists(select 1 from public.event_watchlist w where w.user_id=p_owner and w.asset_id=p_asset)
    or exists(select 1 from public.account_deletion_requests where user_id=p_owner and status in ('pending','processing','failed')) then return 'unavailable'; end if;
  if (p_releases or p_corrections) and not public.event_user_has_pro(p_owner) then return 'forbidden'; end if;
  select revision into old_revision from public.event_radar_alert_settings where user_id=p_owner and asset_id=p_asset;
  if p_revision is distinct from coalesce(old_revision,0) then return 'conflict'; end if;
  insert into public.event_radar_alert_settings as s (user_id,asset_id,releases,corrections,minimum,quiet_from,quiet_to)
    values(p_owner,p_asset,p_releases,p_corrections,p_minimum,p_quiet_from,p_quiet_to)
  on conflict(user_id,asset_id) do update set releases=excluded.releases,corrections=excluded.corrections,minimum=excluded.minimum,
    quiet_from=excluded.quiet_from,quiet_to=excluded.quiet_to,changed_at=now(),revision=s.revision+1;
  return 'ok';
end $$;

create or replace function public.set_event_radar_preferences_v2(p_owner uuid,p_asset text,p_releases boolean,p_corrections boolean,p_minimum text,p_quiet_from integer,p_quiet_to integer,p_revision integer,p_security boolean,p_incidents boolean)
returns text language plpgsql security definer set search_path='' as $$
declare result text;
begin
 if (p_security or p_incidents) and not public.event_user_has_pro(p_owner) then return 'forbidden'; end if;
 result:=public.set_event_radar_preferences(p_owner,p_asset,p_releases,p_corrections,p_minimum,p_quiet_from,p_quiet_to,p_revision);
 if result='ok' then update public.event_radar_alert_settings set security_advisories=p_security,exchange_incidents=p_incidents where user_id=p_owner and asset_id=p_asset; end if;
 return result;
end $$;

create or replace function public.set_event_radar_preferences_v3(p_owner uuid,p_asset text,p_releases boolean,p_corrections boolean,p_minimum text,p_quiet_from integer,p_quiet_to integer,p_revision integer,p_security boolean,p_incidents boolean,p_factors boolean)
returns text language plpgsql security definer set search_path='' as $$
declare result text;
begin
 if p_factors and (p_asset not in ('atom','xrp') and not exists(select 1 from public.event_radar_source_catalog c where c.id in ('arb_vesting_releases','baby_unlocks','tia_unlocks','op_foundation_supply') and c.enabled and p_asset=any(c.assets)) or not public.event_user_has_pro(p_owner)) then return 'forbidden'; end if;
 result:=public.set_event_radar_preferences_v2(p_owner,p_asset,p_releases,p_corrections,p_minimum,p_quiet_from,p_quiet_to,p_revision,p_security,p_incidents);
 if result='ok' then update public.event_radar_alert_settings set factor_alerts=p_factors where user_id=p_owner and asset_id=p_asset; end if;
 return result;
end $$;

create or replace function public.set_event_radar_preferences_v4(p_owner uuid,p_asset text,p_releases boolean,p_corrections boolean,p_minimum text,p_quiet_from integer,p_quiet_to integer,p_revision integer,p_security boolean,p_incidents boolean,p_factors boolean,p_bithumb boolean)
returns text language plpgsql security definer set search_path='' as $$
declare result text;
begin
 if p_bithumb and (not public.event_user_has_pro(p_owner) or not exists(
   select 1 from public.event_radar_source_catalog where id='bithumb_notices' and enabled and p_asset=any(assets))) then return 'forbidden'; end if;
 result:=public.set_event_radar_preferences_v3(p_owner,p_asset,p_releases,p_corrections,p_minimum,p_quiet_from,p_quiet_to,p_revision,p_security,p_incidents,p_factors);
 if result='ok' then update public.event_radar_alert_settings set bithumb_alerts=p_bithumb where user_id=p_owner and asset_id=p_asset; end if;
 return result;
end $$;

create or replace function public.set_event_radar_preferences_v5(p_owner uuid,p_asset text,p_releases boolean,p_corrections boolean,p_minimum text,p_quiet_from integer,p_quiet_to integer,p_revision integer,p_security boolean,p_incidents boolean,p_factors boolean,p_bithumb boolean,p_upbit boolean,p_binance boolean)
returns text language plpgsql security definer set search_path='' as $$
declare result text;
begin
 if (p_upbit or p_binance) and not public.event_user_has_pro(p_owner) then return 'forbidden'; end if;
 if exists(select 1 from (values ('upbit_notices',p_upbit),('binance_notices',p_binance)) as v(id,opted) where opted and not exists(
   select 1 from public.event_radar_source_catalog c where c.id=v.id and c.enabled and p_asset=any(c.assets))) then return 'forbidden'; end if;
 result:=public.set_event_radar_preferences_v4(p_owner,p_asset,p_releases,p_corrections,p_minimum,p_quiet_from,p_quiet_to,p_revision,p_security,p_incidents,p_factors,p_bithumb);
 if result='ok' then update public.event_radar_alert_settings set upbit_alerts=p_upbit,binance_alerts=p_binance where user_id=p_owner and asset_id=p_asset; end if;
 return result;
end $$;

create or replace function public.set_event_stock_preferences(p_owner uuid,p_asset text,p_reports boolean,p_current boolean,p_amendments boolean,p_minimum text,p_quiet_from integer,p_quiet_to integer,p_revision integer,p_ownership boolean)
returns text language plpgsql security definer set search_path='' as $$
declare result text;
begin
 if p_ownership and (not public.event_user_has_pro(p_owner) or not exists(select 1 from public.event_radar_source_catalog where id='ownership_'||p_asset and enabled)) then return 'forbidden'; end if;
 result:=public.set_event_filing_preferences(p_owner,p_asset,p_reports,p_current,p_amendments,p_minimum,p_quiet_from,p_quiet_to,p_revision);
 if result='ok' and p_ownership is not null then
   update public.event_radar_alert_settings set filing_ownership=p_ownership where user_id=p_owner and asset_id=p_asset;
 end if;
 return result;
end $$;

create or replace function public.set_event_filing_preferences(p_owner uuid,p_asset text,p_reports boolean,p_current boolean,p_amendments boolean,p_minimum text,p_quiet_from integer,p_quiet_to integer,p_revision integer)
returns text language plpgsql security definer set search_path='' as $$
declare prior int;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text,719));
 if not exists(select 1 from public.event_watchlist w join public.event_radar_assets a on a.id=w.asset_id and a.enabled and a.market_scope='stocks'
   join public.event_radar_source_catalog c on c.id='filings_'||a.id and c.enabled where w.user_id=p_owner and w.asset_id=p_asset)
   or exists(select 1 from public.account_deletion_requests d where d.user_id=p_owner and d.status in ('pending','processing','failed')) then return 'unavailable'; end if;
 if (p_reports or p_current or p_amendments) and not public.event_user_has_pro(p_owner) then return 'forbidden'; end if;
 select revision into prior from public.event_radar_alert_settings where user_id=p_owner and asset_id=p_asset;
 if p_revision is distinct from coalesce(prior,0) then return 'conflict'; end if;
 insert into public.event_radar_alert_settings as s(user_id,asset_id,releases,corrections,minimum,quiet_from,quiet_to,filing_reports,filing_current,filing_amendments)
 values(p_owner,p_asset,false,false,p_minimum,p_quiet_from,p_quiet_to,p_reports,p_current,p_amendments)
 on conflict(user_id,asset_id) do update set filing_reports=excluded.filing_reports,filing_current=excluded.filing_current,filing_amendments=excluded.filing_amendments,
   minimum=excluded.minimum,quiet_from=excluded.quiet_from,quiet_to=excluded.quiet_to,changed_at=now(),revision=s.revision+1;
 return 'ok';
end $$;

create or replace function public.set_event_watch_asset(p_user_id uuid, p_asset_id text, p_enabled boolean, p_limit integer)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if p_user_id is null or p_enabled is null or p_limit is null or p_limit < 1 then return 'invalid'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 719));
  if exists (select 1 from public.account_deletion_requests d where d.user_id = p_user_id and d.status in ('pending','processing','failed')) then
    return 'deletion_pending';
  end if;
  if not p_enabled then
    delete from public.event_watchlist where user_id = p_user_id and asset_id = p_asset_id;
    return 'ok';
  end if;
  if not exists (select 1 from public.event_radar_assets where id = p_asset_id and enabled) then return 'unsupported'; end if;
  if exists (select 1 from public.event_watchlist where user_id = p_user_id and asset_id = p_asset_id) then return 'ok'; end if;
  if (select count(*) from public.event_watchlist where user_id=p_user_id) >=
     (case when public.event_user_has_pro(p_user_id) then 10 else 2 end) then return 'limit'; end if;
  insert into public.event_watchlist (user_id, asset_id) values (p_user_id, p_asset_id);
  return 'ok';
end
$$;

alter table public.event_watchlist add column focus_since timestamptz;
create unique index event_watchlist_one_focus on public.event_watchlist(user_id) where focus_since is not null;

create function public.set_event_focus(p_owner uuid,p_asset text,p_enabled boolean)
returns text language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text,719));
 if p_enabled is null or exists(select 1 from public.account_deletion_requests where user_id=p_owner and status in ('pending','processing','failed'))
   or not exists(select 1 from public.event_watchlist w join public.event_radar_assets a on a.id=w.asset_id
                 where w.user_id=p_owner and w.asset_id=p_asset and (a.enabled or not p_enabled)) then return 'unavailable'; end if;
 if p_enabled then
   update public.event_watchlist set focus_since=null where user_id=p_owner and asset_id<>p_asset and focus_since is not null;
   update public.event_watchlist set focus_since=now() where user_id=p_owner and asset_id=p_asset and focus_since is null;
 else
   update public.event_watchlist set focus_since=null where user_id=p_owner and asset_id=p_asset;
 end if;
 return 'ok';
end $$;
revoke all on function public.set_event_focus(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.set_event_focus(uuid,text,boolean) to service_role;

create or replace view public.event_radar_coin_eligible with (security_invoker=true) as
 select s.user_id,s.asset_id,s.changed_at,e.source_id,r.event_id,r.version,r.tag,jsonb_set(r.facts,'{importance}',to_jsonb((case when r.facts->>'kind'='incident' and r.facts->'timeline'->-1 ? 'highAssets' and not ((r.facts->'timeline'->-1->'highAssets') ? s.asset_id) then 'normal' else r.facts->>'importance' end)::text)) as facts,r.change_kind,r.published_at,r.live_observation,
 case when r.change_kind='first' then r.published_at else coalesce(r.source_event_at,r.source_updated_at) end as effective_at
 from public.event_radar_alert_settings s join public.event_radar_assets a on a.id=s.asset_id and a.enabled
 join public.event_radar_links l on l.asset_id=s.asset_id join public.event_radar_releases e on e.id=l.event_id
 join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled
 join public.event_radar_release_versions r on r.event_id=e.id
 where (s.minimum='normal' or (case when r.facts->>'kind'='incident' and r.facts->'timeline'->-1 ? 'highAssets' and not ((r.facts->'timeline'->-1->'highAssets') ? s.asset_id) then 'normal' else r.facts->>'importance' end)='high' or r.change_kind in ('update','correction','tag_changed') and exists(select 1 from public.event_radar_inbox prev where prev.user_id=s.user_id and prev.event_id=r.event_id and prev.asset_id=s.asset_id and prev.version<r.version and not prev.replay))
 and case r.facts->>'kind' when 'release' then (s.releases and r.change_kind='first' or s.corrections and r.change_kind='tag_changed')
 when 'factor' then (r.facts->>'factor'='exchange_notice' and (case e.source_id when 'upbit_notices' then s.upbit_alerts when 'binance_notices' then s.binance_alerts when 'bithumb_notices' then s.bithumb_alerts else false end) and r.facts->>'status'<>'review' and r.change_kind in ('first','update','correction')) or s.factor_alerts and ((r.facts->>'factor'='escrow' and r.facts->>'status' in ('executed','cancelled')) or (e.source_id='arb_vesting_releases' and s.asset_id='arb' and r.facts->>'status'='executed') or r.facts->>'factor'='governance' or e.source_id in ('baby_unlocks','tia_unlocks','op_foundation_supply') and r.facts->>'status' in ('plan','unavailable') and s.asset_id=any(c.assets)) and r.change_kind in ('first','update','correction')
 when 'advisory' then s.security_advisories and (r.change_kind in ('first','update') or s.corrections and r.change_kind='correction')
 when 'incident' then s.exchange_incidents and (r.facts->'timeline'->-1->'assets') ? s.asset_id and (r.change_kind in ('first','update') or s.corrections and r.change_kind='correction') else false end
 and (s.quiet_from is null or (s.quiet_from<s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') not between s.quiet_from and s.quiet_to-1)
 or (s.quiet_from>s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') between s.quiet_to and s.quiet_from-1))
 and not exists(select 1 from public.event_radar_release_versions n where n.event_id=r.event_id and n.version>r.version and n.change_kind<>'metadata')
 and not exists(select 1 from public.account_deletion_requests d where d.user_id=s.user_id and d.status in ('pending','processing','failed'))
 and public.event_user_has_pro(s.user_id);

create or replace view public.event_radar_before_binance_eligible with (security_invoker=true) as
 select q.*,'crypto'::text as device_market,'crypto'::text as budget_market from public.event_radar_coin_eligible q
 where q.source_id<>'upbit_notices' or not exists(select 1 from public.event_upbit_directory d where d.asset_id=q.asset_id and d.conflict)
 union all
 select s.user_id,s.asset_id,s.changed_at,e.source_id,r.event_id,r.version,r.tag,r.facts,r.change_kind,r.published_at,r.live_observation,r.published_at,
   'stocks'::text,'global'::text
 from public.event_radar_alert_settings s join public.event_radar_assets a on a.id=s.asset_id and a.enabled and a.market_scope='stocks'
 join public.event_radar_releases e on e.asset_id=a.id and e.source_id in ('filings_'||a.id,'ownership_'||a.id)
 join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled
 join public.event_radar_release_versions r on r.event_id=e.id and r.version=1 and r.facts->>'kind'='filing'
 where (case when e.source_id='ownership_'||a.id then s.filing_ownership when right(r.tag,2)='/A' then s.filing_amendments when r.tag in ('8-K','6-K') then s.filing_current else s.filing_reports end)
   and (s.minimum='normal' or r.facts->>'importance'='high')
   and (s.quiet_from is null or (s.quiet_from<s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') not between s.quiet_from and s.quiet_to-1)
     or (s.quiet_from>s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') between s.quiet_to and s.quiet_from-1))
   and not exists(select 1 from public.account_deletion_requests d where d.user_id=s.user_id and d.status in ('pending','processing','failed'))
   and public.event_user_has_pro(s.user_id);

-- Focus delivery is opt-in. Only high verified events and corrections to the same event qualify.
create view public.event_radar_focus_eligible with (security_invoker=true) as
 select w.user_id,w.asset_id,w.focus_since as changed_at,e.source_id,r.event_id,r.version,r.tag,r.facts,r.change_kind,r.published_at,r.live_observation,
   case when r.change_kind='first' then r.published_at else coalesce(r.source_event_at,r.source_updated_at) end as effective_at,
   a.market_scope as device_market,case when a.market_scope='stocks' then 'global' else 'crypto' end as budget_market
 from public.event_watchlist w
 join public.event_radar_assets a on a.id=w.asset_id and a.enabled
 join public.event_radar_releases e on
   (a.market_scope='stocks' and e.asset_id=a.id and e.source_id='filings_'||a.id)
   or (a.market_scope='crypto' and exists(select 1 from public.event_radar_links l where l.event_id=e.id and l.asset_id=a.id))
 join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled
 join public.event_radar_release_versions r on r.event_id=e.id
 left join public.event_radar_alert_settings s on s.user_id=w.user_id and s.asset_id=w.asset_id
 where w.focus_since is not null and coalesce(r.facts->>'status','') not in ('review','unrelated')
   and not exists(select 1 from public.account_deletion_requests d where d.user_id=w.user_id and d.status in ('pending','processing','failed'))
   and not exists(select 1 from public.event_upbit_directory d where d.asset_id=w.asset_id and d.conflict)
   and not exists(select 1 from public.event_binance_directory d where d.asset_id=w.asset_id and d.conflict)
   and (s.quiet_from is null or case when s.quiet_from<s.quiet_to then extract(hour from now() at time zone 'Asia/Seoul') not between s.quiet_from and s.quiet_to-1
        else extract(hour from now() at time zone 'Asia/Seoul') between s.quiet_to and s.quiet_from-1 end)
   and ((r.change_kind in ('first','update') and r.facts->>'importance'='high'
         and case r.facts->>'kind' when 'incident' then (r.facts->'timeline'->-1->'highAssets') ? w.asset_id
          when 'factor' then r.facts->>'factor'='exchange_notice' and (r.facts->'noticeAssets') ? w.asset_id
          when 'filing' then a.market_scope='stocks'
          when 'advisory' then e.source_id='geth_security' and w.asset_id='eth' else false end)
     or (r.change_kind='correction' and exists(select 1 from public.event_radar_inbox b where b.user_id=w.user_id
           and b.asset_id=w.asset_id and b.event_id=e.id and b.version<r.version and not b.replay and b.delivered_at>=w.focus_since)));
revoke all on public.event_radar_focus_eligible from public,anon,authenticated;
grant select on public.event_radar_focus_eligible to service_role;

create or replace view public.event_radar_eligible with (security_invoker=true) as
 select e.* from public.event_radar_before_binance_eligible e
 where e.source_id<>'binance_notices' or not exists(select 1 from public.event_binance_directory d where d.asset_id=e.asset_id and d.conflict)
 union all
 select f.* from public.event_radar_focus_eligible f;

create or replace function public.deliver_event_radar_inbox(p_sources text[],p_owner uuid default null,p_replay uuid default null)
returns int language plpgsql security definer set search_path='' as $$
declare item record; inserted int:=0; budget_day date:=(now() at time zone 'Asia/Seoul')::date; critical boolean; followup boolean; can_push boolean; new_id uuid;
begin
 if p_replay is not null and p_owner is null then raise exception 'replay_requires_owner'; end if;
 for item in select distinct on(q.user_id,q.event_id) q.* from public.event_radar_eligible q
 where q.source_id=any(p_sources) and (p_owner is null or q.user_id=p_owner) and
 (q.event_id=p_replay or p_replay is null and q.live_observation and q.effective_at between greatest(q.changed_at,now()-interval '1 hour') and now())
 and not exists(select 1 from public.event_radar_inbox b where b.user_id=q.user_id and b.event_id=q.event_id and b.version=q.version and b.replay=(p_replay is not null))
 and (exists(select 1 from public.event_radar_inbox prev where prev.user_id=q.user_id and prev.event_id=q.event_id and prev.version<q.version and prev.replay=(p_replay is not null)) or not exists(select 1 from public.news_alert_budgets b where b.user_id=q.user_id and b.market=q.budget_market and b.budget_date=budget_day and
 (b.ordinary_count+b.critical_count>=3 or case when q.facts->>'importance'='high' then b.critical_count>=1 else b.ordinary_count>=2 or b.last_ordinary_claimed_at>now()-interval '6 hours' end)))
 order by q.user_id,q.event_id,(q.facts->>'importance'='high') desc,q.effective_at desc,q.asset_id limit 250
 loop
   perform pg_advisory_xact_lock(hashtextextended(item.user_id::text,719));
   if not exists(select 1 from public.event_radar_eligible q where q.user_id=item.user_id and q.event_id=item.event_id and q.version=item.version and q.asset_id=item.asset_id and q.changed_at=item.changed_at) then continue; end if;
   critical:=item.facts->>'importance'='high';
   insert into public.news_alert_budgets(user_id,market,budget_date) values(item.user_id,item.budget_market,budget_day) on conflict do nothing;
   perform 1 from public.news_alert_budgets where user_id=item.user_id and market=item.budget_market and budget_date=budget_day for update;
   can_push:=exists(select 1 from public.news_alert_budgets where user_id=item.user_id and market=item.budget_market and budget_date=budget_day and ordinary_count+critical_count<3 and
     (critical and critical_count<1 or not critical and ordinary_count<2 and (last_ordinary_claimed_at is null or last_ordinary_claimed_at<=now()-interval '6 hours')));
   if not can_push and not exists(select 1 from public.event_radar_inbox prev where prev.user_id=item.user_id and prev.event_id=item.event_id and prev.version<item.version and prev.replay=(p_replay is not null)) then continue; end if;
   followup:=item.change_kind='correction' and exists(select 1 from public.event_radar_inbox b
     where b.user_id=item.user_id and b.event_id=item.event_id and b.asset_id=item.asset_id and b.version<item.version
       and b.push_eligible and b.replay=(p_replay is not null));
   insert into public.event_radar_inbox(user_id,event_id,version,asset_id,replay,push_eligible) values(item.user_id,item.event_id,item.version,item.asset_id,p_replay is not null,can_push or followup) on conflict do nothing returning id into new_id;
   if found then
     inserted:=inserted+1;
     if can_push then update public.news_alert_budgets set ordinary_count=ordinary_count+case when critical then 0 else 1 end,
     critical_count=critical_count+case when critical then 1 else 0 end,last_ordinary_claimed_at=case when critical then last_ordinary_claimed_at else now() end,
     last_critical_claimed_at=case when critical then now() else last_critical_claimed_at end,updated_at=now() where user_id=item.user_id and market=item.budget_market and budget_date=budget_day;
     end if;
   end if;
 end loop;
 return inserted;
end $$;

notify pgrst,'reload schema';
