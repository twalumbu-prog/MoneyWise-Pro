-- Discipline points: what each day's actions were, and what they earned. One place adds an action, so two at once are both counted.
-- Rows from before this have no points; their day is worked out the old way (see dayTotal in apps/api/src/services/disciplinePoints.ts).
ALTER TABLE public.engagement_days ADD COLUMN IF NOT EXISTS tally JSONB;
ALTER TABLE public.engagement_days ADD COLUMN IF NOT EXISTS points INTEGER;

CREATE OR REPLACE FUNCTION public.engagement_count(p_user UUID, p_day DATE, p_kind TEXT)
RETURNS JSONB LANGUAGE sql SET search_path = public AS $$
    INSERT INTO engagement_days AS d (user_id, day, kinds, actions, tally, points)
    VALUES (p_user, p_day, ARRAY[p_kind], 1, jsonb_build_object(p_kind, 1), 0)
    ON CONFLICT (user_id, day) DO UPDATE SET
        kinds   = CASE WHEN p_kind = ANY (d.kinds) THEN d.kinds ELSE d.kinds || p_kind END,
        actions = d.actions + 1,
        tally   = COALESCE(d.tally, '{}'::jsonb) || jsonb_build_object(p_kind, COALESCE((d.tally ->> p_kind)::int, 0) + 1),
        -- A day that began under the old rules keeps what it had already earned; one with only a visit was worth showing up (5).
        points  = COALESCE(d.points, CASE WHEN cardinality(d.kinds) > 0 THEN 10 + 3 * LEAST(d.actions, 8) ELSE 5 END)
    RETURNING jsonb_build_object('tally', d.tally, 'points', d.points, 'actions', d.actions);
$$;

-- Points only ever go up within a day.
CREATE OR REPLACE FUNCTION public.engagement_set_points(p_user UUID, p_day DATE, p_points INTEGER)
RETURNS INTEGER LANGUAGE sql SET search_path = public AS $$
    UPDATE engagement_days SET points = GREATEST(COALESCE(points, 0), p_points) WHERE user_id = p_user AND day = p_day RETURNING points;
$$;

-- Everything people have earned from actions and challenge steps. (Badges and monthly scores are added by the API.)
CREATE OR REPLACE FUNCTION public.engagement_action_points(p_users UUID[])
RETURNS TABLE (user_id UUID, total BIGINT) LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT x.user_id, SUM(x.n)::bigint FROM (
        SELECT e.user_id, COALESCE(e.points, 0) AS n FROM engagement_days e WHERE e.user_id = ANY (p_users)
        UNION ALL
        SELECT q.user_id, q.xp FROM quest_rewards q WHERE q.user_id = ANY (p_users)
    ) x GROUP BY x.user_id;
$$;

REVOKE ALL ON FUNCTION public.engagement_count(UUID, DATE, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.engagement_set_points(UUID, DATE, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.engagement_action_points(UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.engagement_count(UUID, DATE, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.engagement_set_points(UUID, DATE, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.engagement_action_points(UUID[]) TO service_role;

NOTIFY pgrst, 'reload schema';
