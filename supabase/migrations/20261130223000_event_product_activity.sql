begin;
alter table public.product_events drop constraint if exists product_events_event_name_check;
alter table public.product_events add constraint product_events_event_name_check check (event_name in (
  'home_snapshot_viewed', 'home_perpetual_opened', 'perpetual_snapshot_viewed',
  'pro_gate_viewed', 'pro_cta_clicked', 'monitor_created', 'monitor_failed', 'scenario_triggered',
  'scenario_opened', 'journal_saved', 'paywall_viewed', 'auth_started', 'auth_completed',
  'store_opened', 'purchase_started', 'store_purchase_succeeded', 'entitlement_sync_pending',
  'purchase_failed', 'purchase_cancelled', 'entitlement_activated', 'verified_trial_started',
  'trial_converted', 'subscription_cancelled', 'subscription_expired',
  'news_impact_viewed', 'news_source_opened', 'news_to_market_opened',
  'news_alert_opted_in', 'news_alert_opened', 'news_journal_saved', 'radar_activity'
));
commit;
