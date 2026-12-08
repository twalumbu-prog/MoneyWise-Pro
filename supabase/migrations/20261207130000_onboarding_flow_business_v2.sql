-- Allow the BUSINESS_V2 web onboarding flow (seeded for new business sign-ups when BUSINESS_ONBOARDING_V2=1).
ALTER TABLE public.onboarding_progress DROP CONSTRAINT IF EXISTS onboarding_progress_flow_check;
ALTER TABLE public.onboarding_progress
    ADD CONSTRAINT onboarding_progress_flow_check CHECK (flow IN ('LEGACY', 'PERSONAL_V2', 'BUSINESS_V2'));
