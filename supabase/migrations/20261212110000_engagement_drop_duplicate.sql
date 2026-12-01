-- Step 2 of the merge (after 20261212100000 has carried everything over): remove the duplicate streak table and its unused columns.
ALTER TABLE public.engagement_days DROP COLUMN IF EXISTS xp, DROP COLUMN IF EXISTS bonus_given;
DROP TABLE IF EXISTS public.user_streaks;

NOTIFY pgrst, 'reload schema';
