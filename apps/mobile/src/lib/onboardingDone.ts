/** Workspaces whose onboarding is known finished this session, so the gate (app/index.tsx) doesn't ask again. */
export const onboardingDoneCache = new Set<string>();
export const markOnboardingDone = (organizationId: string) => { onboardingDoneCache.add(organizationId); };
