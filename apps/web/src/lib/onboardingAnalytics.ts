import posthog from './posthog';

/**
 * Onboarding and activation analytics: one place for every event name and property, so the PostHog funnels
 * (signed up → answered → connected a source → first transaction → activated) read the same everywhere.
 *
 * Conventions
 * - Events are snake_case, past tense; every onboarding event carries `flow` and, for steps, `step_key`.
 * - Answers to the question steps are also set as person properties and on the organization group, so any
 *   insight can be broken down by goal, pain point, team size, record format or business focus.
 * - Never send free text a person typed about someone else. The pain-point "other" note is sent as its length only.
 * - Each call is wrapped: analytics must never break onboarding.
 */

export const ONBOARDING_EVENTS = {
    signupViewed: 'signup_viewed',
    signupSubmitted: 'signup_submitted',
    signupCompleted: 'signup_completed',
    signupFailed: 'signup_failed',
    onboardingStarted: 'onboarding_started',
    welcomeViewed: 'onboarding_welcome_viewed',
    welcomeStarted: 'onboarding_welcome_started',
    onboardingResumed: 'onboarding_resumed',
    stepViewed: 'onboarding_step_viewed',
    stepCompleted: 'onboarding_step_completed',
    stepSkipped: 'onboarding_step_skipped',
    stepBack: 'onboarding_step_back',
    stepError: 'onboarding_step_error',
    helpOpened: 'onboarding_help_opened',
    answersSaved: 'onboarding_answers_saved',
    flowResolved: 'onboarding_flow_resolved',
    onboardingCompleted: 'onboarding_completed',
    // Guided first tasks (packages/core businessTasks.ts)
    taskShown: 'onboarding_task_shown',
    taskStarted: 'onboarding_task_started',
    taskCompleted: 'onboarding_task_completed',
    taskSkipped: 'onboarding_task_skipped',
    taskExtraAdded: 'onboarding_task_extra_added',
    // Activation — fired here during onboarding and, later, wherever the action happens in the app.
    dataSourceConnectStarted: 'data_source_connect_started',
    dataSourceConnected: 'data_source_connected',
    importStarted: 'import_started',
    importCompleted: 'import_completed',
    storeLinkShared: 'store_link_shared',
    teamInviteSent: 'team_invite_sent',
    firstTransactionCaptured: 'first_transaction_captured',
    checklistItemCompleted: 'checklist_item_completed',
    activationReached: 'activation_reached',
    // The first look and the AI classification during onboarding
    firstLookShown: 'onboarding_first_look_shown',
    firstLookRetried: 'onboarding_first_look_retried',
    findingsOpened: 'onboarding_findings_opened',
    classifyRun: 'onboarding_classify_run',
    categoriesSaved: 'onboarding_categories_saved',
} as const;

export type OnboardingFlow = 'BUSINESS_V2' | 'PERSONAL_V2' | 'LEGACY';
export type DataSourceType = 'wallet' | 'gmail' | 'whatsapp' | 'facebook' | 'instagram' | 'email_forwarding' | 'phone_app' | 'quickbooks' | 'sage' | 'statement';

function safe(fn: () => void) {
    try { fn(); } catch { /* analytics must never break the app */ }
}

function capture(event: string, props: Record<string, unknown> = {}) {
    safe(() => posthog.capture(event, { platform: 'web', ...props }));
}

// ── Sign-up ──────────────────────────────────────────────────────────────────

export const trackSignupViewed = (accountType: 'BUSINESS' | 'INDIVIDUAL', mode: 'CREATE' | 'JOIN') =>
    capture(ONBOARDING_EVENTS.signupViewed, { account_type: accountType, mode });

export const trackSignupSubmitted = (accountType: 'BUSINESS' | 'INDIVIDUAL', mode: 'CREATE' | 'JOIN', method: 'email' | 'google' | 'apple') =>
    capture(ONBOARDING_EVENTS.signupSubmitted, { account_type: accountType, mode, method });

export const trackSignupCompleted = (accountType: 'BUSINESS' | 'INDIVIDUAL', method: 'email' | 'google' | 'apple', durationMs?: number) => {
    capture(ONBOARDING_EVENTS.signupCompleted, { account_type: accountType, method, duration_ms: durationMs });
    // Second argument = set once: the first sign-up wins, later workspaces don't overwrite it.
    safe(() => posthog.setPersonProperties({ account_type: accountType }, { signup_method: method, signup_account_type: accountType, signed_up_at: new Date().toISOString() }));
};

export const trackSignupFailed = (accountType: 'BUSINESS' | 'INDIVIDUAL', mode: 'CREATE' | 'JOIN', reason: string) =>
    capture(ONBOARDING_EVENTS.signupFailed, { account_type: accountType, mode, reason: reason.slice(0, 120) });

// ── Wizard ───────────────────────────────────────────────────────────────────

interface StepProps {
    flow: OnboardingFlow;
    step_key: string;
    chapter: string;
    step_index: number;
    step_count: number;
    focus?: string;
}

/** Per-step timer: started on view, read on complete/skip. */
const viewedAt = new Map<string, number>();
let onboardingStartedAt: number | null = null;

export function trackOnboardingStarted(flow: OnboardingFlow, resumed: boolean, firstStep: string, stepsDone: number) {
    onboardingStartedAt = Date.now();
    capture(resumed ? ONBOARDING_EVENTS.onboardingResumed : ONBOARDING_EVENTS.onboardingStarted, {
        flow, first_step: firstStep, steps_done: stepsDone,
    });
}

/** The welcome screen before the first step: seen, and "Set up my business" pressed. */
export const trackWelcome = (what: 'viewed' | 'started') =>
    capture(what === 'viewed' ? ONBOARDING_EVENTS.welcomeViewed : ONBOARDING_EVENTS.welcomeStarted, { flow: 'BUSINESS_V2' });

export function trackStepViewed(p: StepProps) {
    viewedAt.set(p.step_key, Date.now());
    capture(ONBOARDING_EVENTS.stepViewed, { ...p });
}

const msOnStep = (key: string) => {
    const t = viewedAt.get(key);
    return t ? Date.now() - t : undefined;
};

export function trackStepCompleted(p: StepProps, extra: Record<string, unknown> = {}) {
    capture(ONBOARDING_EVENTS.stepCompleted, { ...p, ms_on_step: msOnStep(p.step_key), ...extra });
}

export function trackStepSkipped(p: StepProps) {
    capture(ONBOARDING_EVENTS.stepSkipped, { ...p, ms_on_step: msOnStep(p.step_key) });
}

export const trackStepBack = (p: StepProps, toKey: string) => capture(ONBOARDING_EVENTS.stepBack, { ...p, to_step: toKey });

export const trackStepError = (p: StepProps, message: string) =>
    capture(ONBOARDING_EVENTS.stepError, { ...p, error: message.slice(0, 160) });

export const trackHelpOpened = (p: StepProps) => capture(ONBOARDING_EVENTS.helpOpened, { ...p });

/**
 * A question step's answers: one event, plus person and organization properties prefixed `onb_` so they can
 * break down any insight. `organizationId` sets them on the organization group too.
 */
export function trackAnswers(stepKey: string, answers: Record<string, unknown>, organizationId?: string | null) {
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(answers)) {
        if (k === 'painOther') { props.onb_pain_other_length = typeof v === 'string' ? v.length : 0; continue; }
        // customer_channels saves { channels }: name it so it reads on its own in PostHog (onb_order_channels).
        const name = stepKey === 'customer_channels' && k === 'channels' ? 'orderChannels' : k;
        props[`onb_${name.replace(/([A-Z])/g, '_$1').toLowerCase()}`] = v;
    }
    capture(ONBOARDING_EVENTS.answersSaved, { flow: 'BUSINESS_V2', step_key: stepKey, ...props });
    safe(() => posthog.setPersonProperties(props));
    if (organizationId) safe(() => posthog.group('organization', organizationId, props));
}

/** Which way the flow went after the questions (store-first or finance-first, import and team shown or not). */
export function trackFlowResolved(flow: OnboardingFlow, focus: string, steps: string[], organizationId?: string | null) {
    const props = { onb_focus: focus, onb_shows_import: steps.includes('import'), onb_shows_team: steps.includes('team'), onb_step_count: steps.length };
    capture(ONBOARDING_EVENTS.flowResolved, { flow, ...props, steps });
    safe(() => posthog.setPersonProperties(props));
    if (organizationId) safe(() => posthog.group('organization', organizationId, props));
}

export function trackOnboardingCompleted(flow: OnboardingFlow, summary: { done: string[]; skipped: string[]; focus?: string; sourcesConnected: string[] }) {
    const props = {
        flow,
        duration_ms: onboardingStartedAt ? Date.now() - onboardingStartedAt : undefined,
        steps_done: summary.done.length,
        steps_skipped: summary.skipped.length,
        skipped_steps: summary.skipped,
        focus: summary.focus,
        sources_connected: summary.sourcesConnected,
        sources_connected_count: summary.sourcesConnected.length,
    };
    capture(ONBOARDING_EVENTS.onboardingCompleted, props);
    safe(() => posthog.setPersonProperties({ onb_completed_at: new Date().toISOString(), onb_sources_connected_count: summary.sourcesConnected.length }));
}

// ── Guided first tasks ───────────────────────────────────────────────────────

const taskShownAt = new Map<string, number>();

export const trackTaskShown = (task: string, kind: string) => { taskShownAt.set(task, Date.now()); capture(ONBOARDING_EVENTS.taskShown, { task_key: task, task_kind: kind }); };
export const trackTaskStarted = (task: string) => capture(ONBOARDING_EVENTS.taskStarted, { task_key: task });
export const trackTaskCompleted = (task: string, durationMs: number) => capture(ONBOARDING_EVENTS.taskCompleted, { task_key: task, duration_ms: durationMs });
export const trackTaskExtra = (task: string, count: number) => capture(ONBOARDING_EVENTS.taskExtraAdded, { task_key: task, count });
export function trackTaskSkipped(task: string) {
    const t = taskShownAt.get(task);
    capture(ONBOARDING_EVENTS.taskSkipped, { task_key: task, ms_shown: t ? Date.now() - t : undefined });
}

// ── Activation (used during onboarding now; call from the features themselves too) ──

export const trackDataSourceConnectStarted = (source: DataSourceType, origin: 'onboarding' | 'settings' | 'checklist') =>
    capture(ONBOARDING_EVENTS.dataSourceConnectStarted, { source, origin });

export const trackDataSourceConnected = (source: DataSourceType, origin: 'onboarding' | 'settings' | 'checklist') =>
    capture(ONBOARDING_EVENTS.dataSourceConnected, { source, origin });

export const trackImportStarted = (kind: string, format: string, origin: 'onboarding' | 'page') =>
    capture(ONBOARDING_EVENTS.importStarted, { kind, format, origin });

export const trackImportCompleted = (kind: string, format: string, rows: number, origin: 'onboarding' | 'page') =>
    capture(ONBOARDING_EVENTS.importCompleted, { kind, format, rows, origin });

export const trackStoreLinkShared = (channel: 'whatsapp' | 'copy' | 'facebook' | 'instagram' | 'qr' | 'other', origin: string) =>
    capture(ONBOARDING_EVENTS.storeLinkShared, { channel, origin });

export const trackTeamInviteSent = (role: string, origin: 'onboarding' | 'settings') =>
    capture(ONBOARDING_EVENTS.teamInviteSent, { role, origin });

export const trackFirstTransactionCaptured = (source: DataSourceType) =>
    capture(ONBOARDING_EVENTS.firstTransactionCaptured, { source });

export const trackChecklistItemCompleted = (item: string) =>
    capture(ONBOARDING_EVENTS.checklistItemCompleted, { item });

export const trackActivationReached = (props: { sources: string[]; transactions: number; days_since_signup: number }) =>
    capture(ONBOARDING_EVENTS.activationReached, props);

// ── First look and classification (counts only, never what the payments say) ──

export const trackFirstLookShown = (p: { payments: number; contacts: number; sources: number; sourcesWithError: number; waitedMs: number }) =>
    capture(ONBOARDING_EVENTS.firstLookShown, p);
export const trackFirstLookRetried = () => capture(ONBOARDING_EVENTS.firstLookRetried);
export const trackFindingsOpened = (tile: string, count: number) => capture(ONBOARDING_EVENTS.findingsOpened, { tile, count });
export const trackClassifyRun = (p: { items: number; classified: number; ms: number; failed?: boolean }) => capture(ONBOARDING_EVENTS.classifyRun, p);
export const trackCategoriesSaved = (count: number, changedFromAi: number) => capture(ONBOARDING_EVENTS.categoriesSaved, { count, changed_from_ai: changedFromAi });
