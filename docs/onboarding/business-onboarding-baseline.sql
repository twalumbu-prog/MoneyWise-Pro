-- Phase 0 baseline for the business onboarding redesign (read-only).
-- Businesses created in the last 90 days: how many finished onboarding, activated the wallet,
-- connected any money source, and reached 5+ transactions. Run this before BUSINESS_ONBOARDING_V2=1
-- goes on, and again 30 days after, to compare.
--
--   env -u SUPABASE_ACCESS_TOKEN supabase db query --remote -f docs/onboarding/business-onboarding-baseline.sql

WITH orgs AS (
    SELECT o.id, o.created_at
    FROM organizations o
    WHERE o.created_at >= now() - interval '90 days'
      AND COALESCE(o.is_personal, false) = false
),
per_org AS (
    SELECT
        g.id,
        COALESCE(p.status = 'COMPLETED', false)                                   AS completed,
        COALESCE(p.wallet_activated, false)                                       AS wallet_activated,
        (EXISTS (SELECT 1 FROM email_connections e     WHERE e.organization_id = g.id)
      OR EXISTS (SELECT 1 FROM messaging_connections m WHERE m.organization_id = g.id)) AS connected_source,
        (SELECT count(*) FROM cashbook_entries c WHERE c.organization_id = g.id)  AS entries,
        (SELECT count(*) FROM cashbook_entries c WHERE c.organization_id = g.id
            AND c.external_reference IS NOT NULL AND c.external_reference NOT LIKE 'MANUAL-%') AS auto_entries
    FROM orgs g
    LEFT JOIN onboarding_progress p ON p.organization_id = g.id
)
SELECT
    count(*)                                              AS businesses_90d,
    count(*) FILTER (WHERE completed)                     AS completed_onboarding,
    count(*) FILTER (WHERE wallet_activated)              AS wallet_activated,
    count(*) FILTER (WHERE connected_source)              AS connected_any_source,
    count(*) FILTER (WHERE entries >= 5)                  AS five_plus_transactions,
    round(100.0 * count(*) FILTER (WHERE entries >= 5) / NULLIF(count(*), 0), 1) AS activation_pct,
    round(100.0 * sum(auto_entries) / NULLIF(sum(entries), 0), 1)                AS automation_pct
FROM per_org;
