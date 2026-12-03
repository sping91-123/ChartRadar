-- Development delivery for a single explicitly designated account and Android installation.
create table public.event_radar_alert_settings (
  user_id uuid not null, asset_id text not null,
  releases boolean not null, corrections boolean not null, minimum text not null check(minimum in ('normal','high')),
  quiet_from smallint check(quiet_from between 0 and 23), quiet_to smallint check(quiet_to between 0 and 23),
  check((quiet_from is null) = (quiet_to is null) and quiet_from is distinct from quiet_to or (quiet_from is null and quiet_to is null)),
  changed_at timestamptz not null default now(), revision integer not null default 1,
  primary key(user_id,asset_id),
  foreign key(user_id,asset_id) references public.event_watchlist(user_id,asset_id) on delete cascade
);
create table public.event_radar_notices (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  event_id uuid not null, version integer not null, token_id uuid references public.push_tokens(id) on delete set null,
  replay boolean not null, receipt_secret uuid not null default gen_random_uuid(),
  claimed_at timestamptz not null default now(), requested_at timestamptz, provider_accepted_at timestamptz, provider_ref text,
  status text not null default 'requested' check(status in ('requested','accepted','failed','unknown','retry_pending')),
  attempt_at timestamptz not null default now(), attempts smallint not null default 1,
  retry_at timestamptz, prepared_token_hash bytea, prepared_registration_at timestamptz,
  failure_code text, received_at timestamptz, opened_at timestamptz,
  foreign key(event_id,version) references public.event_radar_release_versions(event_id,version),
  unique(user_id,event_id,version,replay)
);
alter table public.event_radar_alert_settings enable row level security;
alter table public.event_radar_notices enable row level security;
revoke all on public.event_radar_alert_settings,public.event_radar_notices from public,anon,authenticated;
grant select on public.event_radar_alert_settings to authenticated;
create policy event_radar_read_alert_settings on public.event_radar_alert_settings for select to authenticated
using (user_id = (select auth.uid()) and exists (select 1 from public.event_watchlist w where w.user_id=(select auth.uid()) and w.asset_id=event_radar_alert_settings.asset_id));
grant select,insert,update on public.event_radar_alert_settings,public.event_radar_notices to service_role;

create function public.set_event_radar_preferences(p_owner uuid,p_asset text,p_releases boolean,p_corrections boolean,p_minimum text,p_quiet_from integer,p_quiet_to integer,p_revision integer)
returns text language plpgsql security definer set search_path='' as $$
declare old_revision integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_owner::text,719));
  if not exists(select 1 from public.event_watchlist w where w.user_id=p_owner and w.asset_id=p_asset)
    or exists(select 1 from public.account_deletion_requests where user_id=p_owner and status in ('pending','processing','failed')) then return 'unavailable'; end if;
  if (p_releases or p_corrections) and not public.exchange_user_has_coin_pro(p_owner) then return 'forbidden'; end if;
  select revision into old_revision from public.event_radar_alert_settings where user_id=p_owner and asset_id=p_asset;
  if p_revision is distinct from coalesce(old_revision,0) then return 'conflict'; end if;
  insert into public.event_radar_alert_settings as s (user_id,asset_id,releases,corrections,minimum,quiet_from,quiet_to)
    values(p_owner,p_asset,p_releases,p_corrections,p_minimum,p_quiet_from,p_quiet_to)
  on conflict(user_id,asset_id) do update set releases=excluded.releases,corrections=excluded.corrections,minimum=excluded.minimum,
    quiet_from=excluded.quiet_from,quiet_to=excluded.quiet_to,changed_at=now(),revision=s.revision+1;
  return 'ok';
end $$;

create function public.claim_event_radar_notice(p_owner uuid,p_token uuid,p_replay_event uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  setting public.event_radar_alert_settings;
  dest public.push_tokens;
  v public.event_radar_release_versions;
  notice public.event_radar_notices;
  today date := (now() at time zone 'Asia/Seoul')::date;
  local_hour integer := extract(hour from now() at time zone 'Asia/Seoul');
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_owner::text,719));
  update public.event_radar_notices set status='unknown',failure_code='worker_interrupted'
    where user_id=p_owner and status='requested' and attempt_at<now()-interval '5 minutes';
  if not public.exchange_user_has_coin_pro(p_owner) or exists(select 1 from public.account_deletion_requests
      where user_id=p_owner and status in ('pending','processing','failed')) then return null; end if;
  select s.* into setting from public.event_radar_alert_settings s join public.event_radar_assets a on a.id=s.asset_id and a.enabled
    where s.user_id=p_owner and s.asset_id='btc' and s.minimum='normal' and (s.releases or s.corrections) for update of s;
  if not found then return null; end if;
  if setting.quiet_from < setting.quiet_to and local_hour >= setting.quiet_from and local_hour < setting.quiet_to
    or setting.quiet_from > setting.quiet_to and (local_hour >= setting.quiet_from or local_hour < setting.quiet_to) then return null; end if;
  select * into dest from public.push_tokens where id=p_token and user_id=p_owner and platform='android' and provider='fcm' and enabled and 'crypto'=any(markets) for update;
  if not found then return null; end if;
  select * into notice from public.event_radar_notices where user_id=p_owner and token_id=p_token and status='retry_pending'
    and replay=(p_replay_event is not null) and (p_replay_event is null or event_id=p_replay_event) and retry_at<=now()
    order by retry_at,id limit 1 for update;
  if found then
    update public.event_radar_notices set status='requested',attempt_at=now(),attempts=attempts+1 where id=notice.id;
    select * into strict v from public.event_radar_release_versions where event_id=notice.event_id and version=notice.version;
    return jsonb_build_object('id',notice.id,'receipt',notice.receipt_secret,'event',v.event_id,'tag',v.tag,'published',v.published_at,'change',v.change_kind);
  end if;
  select r.* into v from public.event_radar_release_versions r join public.event_radar_releases e on e.id=r.event_id
    where e.asset_id=setting.asset_id and e.source_id='bitcoin_core'
      and ((r.change_kind='first' and setting.releases) or (r.change_kind='tag_changed' and setting.corrections))
      and not exists(select 1 from public.event_radar_release_versions newer where newer.event_id=r.event_id and newer.version>r.version and newer.change_kind='tag_changed')
      and ((p_replay_event=r.event_id) or (p_replay_event is null and r.live_observation and
        (case when r.change_kind='first' then r.published_at else r.source_updated_at end)
          between greatest(setting.changed_at, now()-interval '1 hour') and now()))
      and not exists(select 1 from public.event_radar_notices n where n.user_id=p_owner and n.event_id=r.event_id and n.version=r.version and n.replay=(p_replay_event is not null))
    order by r.detected_at desc,r.version desc limit 1;
  if not found then return null; end if;
  insert into public.news_alert_budgets(user_id,market,budget_date) values(p_owner,'crypto',today) on conflict do nothing;
  update public.news_alert_budgets set ordinary_count=ordinary_count+1,last_ordinary_claimed_at=now(),updated_at=now()
    where user_id=p_owner and market='crypto' and budget_date=today and ordinary_count<2 and ordinary_count+critical_count<3
      and (last_ordinary_claimed_at is null or last_ordinary_claimed_at<=now()-interval '6 hours');
  if not found then return null; end if;
  insert into public.event_radar_notices(user_id,event_id,version,token_id,replay) values(p_owner,v.event_id,v.version,p_token,p_replay_event is not null)
    returning * into notice;
  return jsonb_build_object('id',notice.id,'receipt',notice.receipt_secret,'event',v.event_id,'tag',v.tag,'published',v.published_at,
    'change',v.change_kind);
end $$;

create function public.prepare_event_radar_send(p_id uuid,p_owner uuid,p_token uuid)
returns text language plpgsql security definer set search_path='' as $$
declare
  active_token text;
  registration timestamptz;
  hour_now integer := extract(hour from now() at time zone 'Asia/Seoul');
begin
  select t.token,t.last_registered_at into active_token,registration from public.event_radar_notices n
  join public.push_tokens t on t.id=n.token_id and t.user_id=n.user_id
  join public.event_radar_release_versions v on v.event_id=n.event_id and v.version=n.version
  join public.event_radar_releases e on e.id=n.event_id
  join public.event_radar_alert_settings s on s.user_id=n.user_id and s.asset_id=e.asset_id
  join public.event_radar_assets a on a.id=e.asset_id and a.enabled
  where n.id=p_id and n.user_id=p_owner and n.token_id=p_token and n.status='requested'
    and n.attempt_at>=now()-interval '2 minutes' and s.changed_at<=n.claimed_at
    and t.enabled and t.platform='android' and t.provider='fcm' and 'crypto'=any(t.markets)
    and public.exchange_user_has_coin_pro(n.user_id) and not exists(select 1 from public.account_deletion_requests d
      where d.user_id=n.user_id and d.status in ('pending','processing','failed'))
    and s.minimum='normal' and (v.change_kind='first' and s.releases or v.change_kind='tag_changed' and s.corrections)
    and (s.quiet_from is null or (s.quiet_from<s.quiet_to and (hour_now<s.quiet_from or hour_now>=s.quiet_to))
      or (s.quiet_from>s.quiet_to and hour_now<s.quiet_from and hour_now>=s.quiet_to))
    and (n.replay or (case when v.change_kind='first' then v.published_at else v.source_updated_at end) between now()-interval '1 hour' and now())
    and not exists(select 1 from public.event_radar_release_versions newer where newer.event_id=n.event_id and newer.version>v.version and newer.change_kind='tag_changed')
  for update of n,t,s;
  if found then update public.event_radar_notices set requested_at=coalesce(requested_at,now()),
    prepared_token_hash=pg_catalog.sha256(convert_to(active_token,'UTF8')),prepared_registration_at=registration where id=p_id; end if;
  return active_token;
end $$;
revoke all on function public.prepare_event_radar_send(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.prepare_event_radar_send(uuid,uuid,uuid) to service_role;

create function public.defer_event_radar_notice(p_id uuid,p_seconds integer)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update public.event_radar_notices set status='retry_pending',failure_code='http_429',retry_at=now()+make_interval(secs=>greatest(p_seconds,60))
    where id=p_id and status='requested' and attempts<3 and p_seconds between 0 and 86400;
  return found;
end $$;
revoke all on function public.defer_event_radar_notice(uuid,integer) from public,anon,authenticated;
grant execute on function public.defer_event_radar_notice(uuid,integer) to service_role;

create function public.finish_event_radar_notice(p_id uuid,p_status text,p_ref text,p_code text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_status not in ('accepted','failed','unknown') or p_status='accepted' and (p_ref is null or p_ref !~ '^projects/[^/]+/messages/[^/]+$') then return false; end if;
  update public.event_radar_notices set status=p_status,provider_accepted_at=case when p_status='accepted' then clock_timestamp() end,
    provider_ref=case when p_status='accepted' then left(p_ref,512) end,failure_code=left(p_code,60) where id=p_id and status='requested';
  if not found then return false; end if;
  if p_status='failed' and p_code='UNREGISTERED' then
    update public.push_tokens t set enabled=false from public.event_radar_notices n where n.id=p_id and t.id=n.token_id and t.user_id=n.user_id
      and t.last_registered_at=n.prepared_registration_at and pg_catalog.sha256(convert_to(t.token,'UTF8'))=n.prepared_token_hash;
  end if;
  return true;
end $$;

create function public.ack_event_radar_notice(p_owner uuid,p_id uuid,p_secret uuid,p_kind text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_kind not in ('received','opened') then return false; end if;
  update public.event_radar_notices n set received_at=case when p_kind='received' then coalesce(received_at,now()) else received_at end,
    opened_at=case when p_kind='opened' then coalesce(opened_at,now()) else opened_at end
    where n.id=p_id and n.user_id=p_owner and n.receipt_secret=p_secret
      and exists(select 1 from public.push_tokens t where t.id=n.token_id and t.user_id=p_owner and t.enabled)
      and not exists(select 1 from public.account_deletion_requests d where d.user_id=p_owner and d.status in ('pending','processing','failed'));
  return found;
end $$;
revoke all on function public.set_event_radar_preferences(uuid,text,boolean,boolean,text,integer,integer,integer),public.claim_event_radar_notice(uuid,uuid,uuid),public.finish_event_radar_notice(uuid,text,text,text),public.ack_event_radar_notice(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.set_event_radar_preferences(uuid,text,boolean,boolean,text,integer,integer,integer),public.claim_event_radar_notice(uuid,uuid,uuid),public.finish_event_radar_notice(uuid,text,text,text),public.ack_event_radar_notice(uuid,uuid,uuid,text) to service_role;
