-- Read-only sizing report. No snapshot IDs, account IDs or payloads are returned.
-- Confirm inbound keys before interpreting the estimate on a different schema.
SELECT c.conrelid::regclass AS referencing_table, a.attname AS referencing_column
FROM pg_constraint c
CROSS JOIN LATERAL unnest(c.conkey) AS k(attnum)
JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
WHERE c.contype = 'f' AND c.confrelid = 'public.perpetual_decision_snapshots'::regclass
ORDER BY 1, 2;

-- Includes known application references stored in JSON in addition to the foreign keys.
-- "archive_candidate" is a sizing category. A bookmarked event URL can still use its ID.
WITH references_found(id) AS (
  SELECT decision_snapshot_id::text FROM public.journals
  UNION SELECT snapshot_id::text FROM public.perpetual_scenario_monitors
  UNION SELECT last_snapshot_id::text FROM public.perpetual_scenario_monitors
  UNION SELECT snapshot_id::text FROM public.perpetual_decision_outcomes
  UNION SELECT lower(evidence ->> 'evaluated_snapshot_id') FROM public.perpetual_decision_outcomes
  UNION SELECT snapshot_id::text FROM public.product_events
  UNION SELECT pre_snapshot_id::text FROM public.news_market_reactions
  UNION SELECT evaluated_snapshot_id::text FROM public.news_market_reactions
  UNION SELECT lower(payload ->> 'snapshotId') FROM public.push_alert_events
), latest AS (
  SELECT DISTINCT ON (asset, engine_version) id
  FROM public.perpetual_decision_snapshots
  ORDER BY asset, engine_version, generated_at DESC, id DESC
), classified AS (
  SELECT CASE
    WHEN r.id IS NOT NULL THEN 'referenced'
    WHEN l.id IS NOT NULL THEN 'latest'
    WHEN greatest(s.generated_at, s.created_at) >= now() - interval '30 days' OR s.expires_at >= now() THEN 'recent'
    ELSE 'archive_candidate' END AS reason,
    pg_column_size(s.public_payload)::bigint + coalesce(pg_column_size(s.pro_payload), 0) + pg_column_size(s.source_status) AS payload_bytes
  FROM public.perpetual_decision_snapshots s
  LEFT JOIN references_found r ON r.id = s.id::text
  LEFT JOIN latest l ON l.id = s.id
)
SELECT reason, count(*) AS snapshots, sum(payload_bytes) AS stored_payload_bytes
FROM classified GROUP BY reason ORDER BY reason;

SELECT pg_database_size(current_database()) AS database_bytes,
       pg_total_relation_size('public.perpetual_decision_snapshots') AS snapshot_table_bytes;
