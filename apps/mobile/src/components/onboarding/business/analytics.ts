import { track } from '../../../lib/analytics';

/**
 * Business onboarding events. Same names and properties as the web app's apps/web/src/lib/onboardingAnalytics.ts, so
 * the PostHog funnels read both together (lib/analytics adds platform, account type and organisation).
 */
const flow = 'BUSINESS_V2';
const viewedAt = new Map<string, number>();
let startedAt: number | null = null;

const msOn = (key: string) => {
    const t = viewedAt.get(key);
    return t ? Date.now() - t : undefined;
};

export interface StepProps { step_key: string; chapter: string; step_index: number; step_count: number; focus?: string }

export const trackStarted = (resumed: boolean, firstStep: string, stepsDone: number) => {
    startedAt = Date.now();
    track(resumed ? 'onboarding_resumed' : 'onboarding_started', { flow, first_step: firstStep, steps_done: stepsDone });
};
export const trackWelcome = (what: 'viewed' | 'started') => track(what === 'viewed' ? 'onboarding_welcome_viewed' : 'onboarding_welcome_started', { flow });
export const trackStepViewed = (p: StepProps) => { viewedAt.set(p.step_key, Date.now()); track('onboarding_step_viewed', { flow, ...p }); };
export const trackStepCompleted = (p: StepProps, extra: Record<string, unknown> = {}) => track('onboarding_step_completed', { flow, ...p, ms_on_step: msOn(p.step_key), ...extra });
export const trackStepSkipped = (p: StepProps) => track('onboarding_step_skipped', { flow, ...p, ms_on_step: msOn(p.step_key) });
export const trackStepBack = (p: StepProps, to: string) => track('onboarding_step_back', { flow, ...p, to_step: to });
export const trackStepError = (p: StepProps, message: string) => track('onboarding_step_error', { flow, ...p, error: message.slice(0, 160) });
export const trackHelpOpened = (p: StepProps) => track('onboarding_help_opened', { flow, ...p });

/** A question step's answers, also set as `onb_` person properties. Never the free text itself. */
export function trackAnswers(stepKey: string, answers: Record<string, unknown>) {
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(answers)) {
        if (k === 'painOther') { props.onb_pain_other_length = typeof v === 'string' ? v.length : 0; continue; }
        const name = stepKey === 'customer_channels' && k === 'channels' ? 'orderChannels' : k;
        props[`onb_${name.replace(/([A-Z])/g, '_$1').toLowerCase()}`] = v;
    }
    track('onboarding_answers_saved', { flow, step_key: stepKey, ...props, $set: props });
}

export const trackFlowResolved = (focus: string, steps: string[]) => {
    const props = { onb_focus: focus, onb_shows_import: steps.includes('import'), onb_shows_team: steps.includes('team'), onb_step_count: steps.length };
    track('onboarding_flow_resolved', { flow, ...props, steps, $set: props });
};

export const trackCompleted = (summary: { done: string[]; skipped: string[]; focus?: string; sourcesConnected: string[] }) =>
    track('onboarding_completed', {
        flow,
        duration_ms: startedAt ? Date.now() - startedAt : undefined,
        steps_done: summary.done.length,
        steps_skipped: summary.skipped.length,
        skipped_steps: summary.skipped,
        focus: summary.focus,
        sources_connected: summary.sourcesConnected,
        sources_connected_count: summary.sourcesConnected.length,
    });

export const trackTaskShown = (task: string, kind: string) => track('onboarding_task_shown', { task_key: task, task_kind: kind });
export const trackTaskStarted = (task: string) => track('onboarding_task_started', { task_key: task });
export const trackTaskCompleted = (task: string, ms: number) => track('onboarding_task_completed', { task_key: task, duration_ms: ms });
export const trackTaskExtra = (task: string, count: number) => track('onboarding_task_extra_added', { task_key: task, count });
export const trackTaskSkipped = (task: string) => track('onboarding_task_skipped', { task_key: task });

export const trackSourceConnectStarted = (source: string) => track('data_source_connect_started', { source, origin: 'onboarding' });
export const trackSourceConnected = (source: string) => track('data_source_connected', { source, origin: 'onboarding' });
export const trackImportStarted = (kind: string, format: string) => track('import_started', { kind, format, origin: 'onboarding' });
export const trackImportCompleted = (kind: string, format: string, rows: number) => track('import_completed', { kind, format, rows, origin: 'onboarding' });
export const trackStoreShared = (channel: string) => track('store_link_shared', { channel, origin: 'onboarding' });
export const trackTeamInvite = (role: string) => track('team_invite_sent', { role, origin: 'onboarding' });
export const trackTeamLinkShared = (channel: string) => track('team_link_shared', { channel, origin: 'onboarding' });
export const trackChecklistItem = (item: string) => track('checklist_item_completed', { item });
export const trackFirstLookShown = (p: { payments: number; contacts: number; sources: number; sourcesWithError: number; waitedMs: number }) => track('onboarding_first_look_shown', p);
export const trackFirstLookRetried = () => track('onboarding_first_look_retried', {});
export const trackFindingsOpened = (tile: string, count: number) => track('onboarding_findings_opened', { tile, count });
export const trackClassifyRun = (p: { items: number; classified: number; ms: number; failed?: boolean }) => track('onboarding_classify_run', p);
export const trackCategoriesSaved = (count: number, changedFromAi: number) => track('onboarding_categories_saved', { count, changed_from_ai: changedFromAi });
