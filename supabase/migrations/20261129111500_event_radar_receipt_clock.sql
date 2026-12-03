-- Server acknowledgement and client callback clocks are independent observations.
alter table public.event_radar_notices add column client_received_at timestamptz, add column client_opened_at timestamptz;

create function public.ack_event_radar_callback(p_owner uuid,p_id uuid,p_secret uuid,p_kind text,p_observed timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not public.ack_event_radar_notice(p_owner,p_id,p_secret,p_kind) then return false; end if;
  update public.event_radar_notices n set
    client_received_at=case when p_kind='received' then coalesce(client_received_at,p_observed) else client_received_at end,
    client_opened_at=case when p_kind='opened' then coalesce(client_opened_at,p_observed) else client_opened_at end
  where n.id=p_id and p_observed between n.requested_at-interval '5 minutes' and now()+interval '5 minutes';
  return true;
end $$;
revoke all on function public.ack_event_radar_callback(uuid,uuid,uuid,text,timestamptz) from public,anon,authenticated;
grant execute on function public.ack_event_radar_callback(uuid,uuid,uuid,text,timestamptz) to service_role;
