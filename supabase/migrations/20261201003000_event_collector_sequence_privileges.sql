-- Collector identity sequences inherit database-wide grants independently of their tables.
revoke all privileges on sequence
  public.event_radar_source_runs_id_seq, public.event_radar_observations_id_seq
  from public, anon, authenticated, service_role;
grant usage, select on sequence
  public.event_radar_source_runs_id_seq, public.event_radar_observations_id_seq
  to service_role;
