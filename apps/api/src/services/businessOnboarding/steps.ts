/**
 * Business onboarding (flow BUSINESS_V2) — the step keys and the pure rules the API enforces.
 *
 * The full step list (titles, questions, which steps show for which answers) lives in
 * packages/core/src/onboarding/businessSteps.ts. The API can't import core, so the keys are repeated here.
 */

export const BUSINESS_STEP_KEYS = [
    'business_name', 'pain_points', 'goals', 'customer_channels', 'money_flows', 'payment_confirmations', 'team_size', 'records',
    'connect_social', 'profile',
    'sources', 'first_findings', 'import', 'accounts',
    'categories', 'products', 'store_share',
    'recurring', 'team',
    'task_books', 'task_paid', 'task_control',
    'wallet', 'first_win',
] as const;

/** New business sign-ups get the BUSINESS_V2 web onboarding only while BUSINESS_ONBOARDING_V2=1. Existing businesses keep their state. */
export const businessOnboardingV2Enabled = () => process.env.BUSINESS_ONBOARDING_V2 === '1';

/**
 * The sources step is required: at least one source connected, or the wallet / phone app picked to set up next.
 * Returns an error message, or null when the answer is acceptable.
 */
export function checkSourcesAnswer(state: BusinessStepState, data: Record<string, unknown> | undefined): string | null {
    if (state === 'skipped') return 'Connect at least one money source, or pick the wallet or phone app to set up.';
    const n = (v: unknown) => (Array.isArray(v) ? v.length : 0);
    if (n(data?.connected) + n(data?.planned) === 0) return 'Connect at least one money source, or pick the wallet or phone app to set up.';
    return null;
}

export type BusinessStepKey = typeof BUSINESS_STEP_KEYS[number];
export type BusinessStepState = 'done' | 'skipped';
export type BusinessStepsMap = Partial<Record<BusinessStepKey, { state: BusinessStepState; at: string; data?: Record<string, unknown> }>>;

export const isBusinessStepKey = (k: unknown): k is BusinessStepKey =>
    typeof k === 'string' && (BUSINESS_STEP_KEYS as readonly string[]).includes(k);

const MAX_DATA_BYTES = 4000;

/**
 * Answers a step may store: a flat object of short strings, numbers, booleans and string arrays. Anything else is
 * refused, so `steps` stays small and safe to send to analytics.
 */
export function cleanStepData(raw: unknown): { data: Record<string, unknown> | undefined } | { error: string } {
    if (raw === undefined || raw === null) return { data: undefined };
    if (typeof raw !== 'object' || Array.isArray(raw)) return { error: 'data must be an object' };
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,40}$/.test(k)) return { error: `Invalid field ${k}` };
        if (v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[k] = v;
        else if (typeof v === 'string') out[k] = v.trim().slice(0, 500);
        else if (Array.isArray(v) && v.every((x) => typeof x === 'string')) out[k] = [...new Set((v as string[]).map((x) => x.trim().slice(0, 80)).filter(Boolean))].slice(0, 30);
        else return { error: `Unsupported value for ${k}` };
    }
    if (JSON.stringify(out).length > MAX_DATA_BYTES) return { error: 'Answers are too long' };
    return { data: out };
}

/** Parse the stored jsonb into a map of known keys only (the column is shared with the personal flow). */
export function parseBusinessSteps(raw: unknown): BusinessStepsMap {
    const out: BusinessStepsMap = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const [k, v] of Object.entries(raw as Record<string, any>)) {
        if (!isBusinessStepKey(k) || !v || (v.state !== 'done' && v.state !== 'skipped')) continue;
        out[k] = { state: v.state, at: String(v.at || ''), ...(v.data && typeof v.data === 'object' ? { data: v.data } : {}) };
    }
    return out;
}

/** Placeholder name sign-up gives a business before onboarding asks for the real one ("Kim's Business", "Kim's Business 2"). */
export const isPlaceholderBusinessName = (name: string | null | undefined) => /^.+['’]s Business( \d+)?$/i.test(String(name || '').trim());

export const placeholderBusinessName = (personName: string) => {
    const first = String(personName || '').trim().split(/\s+/)[0] || 'My';
    return `${first.slice(0, 40)}'s Business`;
};
