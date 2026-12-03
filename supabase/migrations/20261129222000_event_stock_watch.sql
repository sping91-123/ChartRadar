-- Keep existing cryptocurrency slots available when following an issuer as well.
alter table public.event_radar_assets add column if not exists market_scope text not null default 'crypto'
  check (market_scope in ('crypto','stocks'));
insert into public.event_radar_assets(id,enabled,market_scope) values ('nvda',true,'stocks')
  on conflict(id) do update set market_scope=excluded.market_scope;
update public.event_radar_source_catalog set assets='{nvda}', interval_minutes=5 where id='sec_nvda';
update public.event_radar_source_state set next_attempt_at=last_attempt+interval '5 minutes'
  where id='sec_nvda' and ok and lease_id is null and error_code is null
    and next_attempt_at=last_attempt+interval '6 hours';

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
  if (select count(*) from public.event_watchlist w
      join public.event_radar_assets held on held.id=w.asset_id
      join public.event_radar_assets requested on requested.id=p_asset_id and requested.market_scope=held.market_scope
      where w.user_id=p_user_id) >= p_limit then return 'limit'; end if;
  insert into public.event_watchlist (user_id, asset_id) values (p_user_id, p_asset_id);
  return 'ok';
end
$$;
