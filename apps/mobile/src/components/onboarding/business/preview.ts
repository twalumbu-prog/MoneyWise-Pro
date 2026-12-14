import type { BusinessStepKey, BusinessStepState, BusinessStepsMap, OnboardingState } from 'core';

/**
 * Dev builds only (/business-onboarding?preview=1): a sample new business held in memory, to walk the screens without
 * an account. Nothing is saved; steps that call the server just show their empty or error state.
 */
/** Answers that give every step something to show when jumping straight to it (&step=…). */
const SAMPLE: BusinessStepsMap = Object.fromEntries(Object.entries({
    goals: { goals: ['sell_online', 'books', 'control_spend', 'payroll'] },
    customer_channels: { channels: ['whatsapp', 'facebook'] },
    money_flows: { paymentMethods: ['airtel_money', 'bank_transfer'] },
    team_size: { teamSize: '2-5' },
    records: { formats: ['spreadsheet', 'statements'], kinds: ['customers', 'transactions'] },
}).map(([k, data]) => [k, { state: 'done', at: '', data }]));

export const previewState = (answered = false): OnboardingState => ({
    flow: 'BUSINESS_V2',
    steps: answered ? SAMPLE : {},
    progress: { status: 'IN_PROGRESS', currentStep: 1, completedSteps: [] } as unknown as OnboardingState['progress'],
    organization: { id: 'preview', name: "Sample's Business", logoUrl: null },
    profile: null,
    productCount: 0,
    wallet: { linked: false, linkedAt: null, paymentsConfigured: false },
    activation: { amount: 0, currency: 'ZMW' },
    totalSteps: 9,
});

export const previewSave = (steps: BusinessStepsMap, key: BusinessStepKey, state: BusinessStepState, data?: Record<string, unknown>): BusinessStepsMap =>
    ({ ...steps, [key]: { state, at: new Date().toISOString(), data } });
