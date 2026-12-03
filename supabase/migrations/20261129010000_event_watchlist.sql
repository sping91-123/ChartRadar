-- Account-owned event subscriptions are independent of the device's chart lists.
create table public.event_radar_assets (
  id text primary key,
  enabled boolean not null default false
);
insert into public.event_radar_assets values ('btc', true);

create table public.event_watchlist (
  user_id uuid not null references auth.users(id) on delete cascade,
  asset_id text not null references public.event_radar_assets(id),
  created_at timestamptz not null default now(),
  primary key (user_id, asset_id)
);
alter table public.event_radar_assets enable row level security;
alter table public.event_watchlist enable row level security;
revoke all on public.event_watchlist, public.event_radar_assets from public, anon, authenticated;
grant select on public.event_watchlist to authenticated;
create policy event_watchlist_owner_read on public.event_watchlist for select to authenticated
  using (user_id = (select auth.uid()) and not exists (
    select 1 from public.account_deletion_requests d
    where d.user_id = (select auth.uid()) and d.status in ('pending','processing','failed')
  ));

-- The API checks membership. The database only accepts this service-only write
-- function, serializes changes per owner, and independently enforces deletion.
create function public.set_event_watch_asset(p_user_id uuid, p_asset_id text, p_enabled boolean, p_limit integer)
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
  if (select count(*) from public.event_watchlist where user_id = p_user_id) >= p_limit then return 'limit'; end if;
  insert into public.event_watchlist (user_id, asset_id) values (p_user_id, p_asset_id);
  return 'ok';
end
$$;
revoke all on function public.set_event_watch_asset(uuid,text,boolean,integer) from public, anon, authenticated;
grant execute on function public.set_event_watch_asset(uuid,text,boolean,integer) to service_role;
grant select on public.event_watchlist, public.event_radar_assets to service_role;

create or replace function public.purge_account_application_data(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_table_name text;
  affected integer;
  total_affected integer := 0;
begin
  foreach v_table_name in array array[
    'exchange_connections',
    'journals', 'push_alert_events', 'push_alert_presets', 'push_tokens',
    'product_events', 'perpetual_scenario_monitors', 'subscriptions', 'oauth_provider_credentials',
    'news_alert_preferences', 'news_alert_budgets', 'event_radar_notices', 'event_watchlist'
  ]
  loop
    if to_regclass('public.' || v_table_name) is not null
       and exists (
         select 1 from information_schema.columns
         where table_schema = 'public' and table_name = v_table_name and column_name = 'user_id'
       ) then
      execute format('delete from public.%I where user_id = $1', v_table_name) using p_user_id;
      get diagnostics affected = row_count;
      total_affected := total_affected + affected;
    end if;
  end loop;

  if to_regclass('public.billing_entitlement_events') is not null then
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'billing_entitlement_events' and column_name = 'actor_user_id'
    ) and exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'billing_entitlement_events' and column_name = 'metadata'
    ) then
      execute $sql$
        update public.billing_entitlement_events
        set event_id = 'anonymized:' || id::text,
            user_id = case when user_id = $1 then null else user_id end,
            actor_user_id = case when actor_user_id = $1 then null else actor_user_id end,
            metadata = metadata - 'user_id' - 'email'
        where user_id = $1 or actor_user_id = $1
      $sql$ using p_user_id;
    else
      update public.billing_entitlement_events
      set event_id = 'anonymized:' || id::text,
          user_id = null
      where user_id = p_user_id;
    end if;
  end if;
  if to_regclass('public.profiles') is not null then delete from public.profiles where id = p_user_id; end if;
  return jsonb_build_object('deleted_rows', total_affected);
end
$$;
revoke all on function public.purge_account_application_data(uuid) from public, anon, authenticated;
grant execute on function public.purge_account_application_data(uuid) to service_role;
