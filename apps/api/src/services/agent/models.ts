/**
 * models.ts — Allowlisted models for the assistant.
 *
 * The client sends a model id with each message; it is validated against this
 * list before being forwarded. Without the allowlist a caller could point the
 * agent — which holds org-scoped read tools — at an arbitrary model id.
 *
 * All ids are OpenRouter slugs: one key, one dialect, many vendors.
 */

export interface AssistantModel {
    id: string;
    label: string;
    vendor: string;
    /** Shown in the picker so users understand the tradeoff. */
    blurb: string;
    /** Rough relative cost, for the picker's badge. */
    tier: 'fast' | 'balanced' | 'deep';
    /** Models that reliably drive multi-step tool use. */
    toolUse: boolean;
}

export const ASSISTANT_MODELS: AssistantModel[] = [
    {
        id: 'anthropic/claude-sonnet-4.5',
        label: 'Claude Sonnet 4.5',
        vendor: 'Anthropic',
        blurb: 'Best all-round reasoning and tool use. Recommended default.',
        tier: 'balanced',
        toolUse: true,
    },
    {
        id: 'anthropic/claude-haiku-5.5',
        label: 'Claude Haiku 5.5',
        vendor: 'Anthropic',
        blurb: 'Fast and cheap. Good for lookups and simple summaries.',
        tier: 'fast',
        toolUse: true,
    },
    {
        id: 'openai/gpt-4o',
        label: 'GPT-4o',
        vendor: 'OpenAI',
        blurb: 'Strong general reasoning, reliable structured output.',
        tier: 'balanced',
        toolUse: true,
    },
    {
        id: 'openai/gpt-4o-mini',
        label: 'GPT-4o mini',
        vendor: 'OpenAI',
        blurb: 'Low-latency option for quick questions.',
        tier: 'fast',
        toolUse: true,
    },
    {
        id: 'google/gemini-3.5-flash-lite',
        label: 'Gemini 3.5 Flash-Lite',
        vendor: 'Google',
        blurb: 'Very fast, large context. Good for wide data sweeps.',
        tier: 'fast',
        toolUse: true,
    },
    {
        id: 'google/gemini-3.1-pro-preview',
        label: 'Gemini 3.1 Pro',
        vendor: 'Google',
        blurb: 'Deeper analysis over large result sets.',
        tier: 'deep',
        toolUse: true,
    },
    {
        id: 'deepseek/deepseek-v4-pro',
        label: 'DeepSeek V4 Pro',
        vendor: 'DeepSeek',
        blurb: 'Thorough step-by-step reasoning, but slower.',
        tier: 'deep',
        toolUse: true,
    },
];

/**
 * Gemini Flash rather than Sonnet, because it is what this account can actually
 * afford: OpenRouter pre-authorises the full `max_tokens` before running a
 * request, and on the current free-tier balance Sonnet is rejected with a 402
 * while Flash runs fine. Switch this to `anthropic/claude-sonnet-4-5` once
 * credits are topped up — it is the stronger model for multi-step analysis, and
 * users can already pick it from the model menu.
 */
export const DEFAULT_ASSISTANT_MODEL = 'google/gemini-3.5-flash-lite';

/** Ids the menu used to offer (people have them saved), and what they mean now. */
const RENAMED: Record<string, string> = {
    'anthropic/claude-sonnet-4-5': 'anthropic/claude-sonnet-4.5',
    'anthropic/claude-3-5-haiku': 'anthropic/claude-haiku-5.5',
    'google/gemini-2.5-pro': 'google/gemini-3.1-pro-preview',
    'deepseek/deepseek-r1': 'deepseek/deepseek-v4-pro',
};
export const currentModelId = (id: string): string => RENAMED[id] ?? id;

/**
 * What to try, in order, when the chosen model cannot answer (rate limited, refused or down at its provider).
 * Backups come from OTHER vendors: on 15 Dec 2026 both of Google's routes failed at once, so a second Google
 * model would not have helped. OpenRouter moves down this list by itself, within the same request.
 */
const BACKUPS = ['openai/gpt-4o-mini', 'anthropic/claude-haiku-5.5'];
export function modelChain(model: string): string[] {
    const vendor = model.split('/')[0];
    return [model, ...BACKUPS.filter(b => b.split('/')[0] !== vendor)];
}

export function resolveModel(requested?: string): string {
    if (!requested) return DEFAULT_ASSISTANT_MODEL;
    const id = currentModelId(requested);
    const hit = ASSISTANT_MODELS.find(m => m.id === id);
    return hit ? hit.id : DEFAULT_ASSISTANT_MODEL;
}
