/**
 * ai.provider.ts — Unified LLM provider abstraction.
 *
 * Supported providers:
 *   • Gemini      — Google's own REST endpoint (original)
 *   • OpenRouter  — 100+ models, OpenAI-compatible API
 *   • Perplexity  — Agent API (web-grounded, recommended) or Gateway (OpenAI-compat)
 *
 * Which provider + model to use is driven by the `ai_model_settings` DB table,
 * editable from Settings → AI & Automation.  Env-var keys still apply as
 * fallbacks when the DB has no value.
 *
 * Environment variables (keys — never stored in DB):
 *   GEMINI_API_KEY
 *   OPENROUTER_API_KEY
 *   PERPLEXITY_API_KEY
 */

import { getCategorizationModelOverride } from './aiPrefs.context';
import { getAIModelSettings } from './ai.settings.service';
import { recordLlm } from '../usage.service';

export interface LLMMessage {
    role: 'system' | 'user' | 'assistant';
    content: string;
}

export interface LLMResponse {
    text: string;
    provider: string;
    model: string;
}

// ─── OpenAI-compatible (OpenRouter / Perplexity Gateway) ────────────────────

async function callOpenAICompat(
    name: string,
    apiKey: string,
    baseUrl: string,
    model: string,
    messages: LLMMessage[],
    extraHeaders: Record<string, string> = {},
    timeoutMs = 15_000
): Promise<LLMResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const resp = await fetch(`${baseUrl}/chat/completions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`,
                ...extraHeaders,
            },
            body: JSON.stringify({ model, messages, temperature: 0, response_format: { type: 'json_object' } }),
            signal: controller.signal as any,
        });

        clearTimeout(timer);
        if (!resp.ok) throw new Error(`${name} API ${resp.status}: ${await resp.text()}`);

        const data = await resp.json();
        const text = data.choices?.[0]?.message?.content;
        recordLlm(data, { provider: name, model, kind: 'llm_chat' });
        if (!text) throw new Error(`${name}: empty response`);

        return { text, provider: name, model };
    } catch (err: any) {
        clearTimeout(timer);
        throw err;
    }
}

// ─── Perplexity Agent API (/responses) ──────────────────────────────────────
//
// This is the recommended path for accounting categorization.  The Agent API
// attaches a live web_search tool so the model can look up unknown vendors,
// ZRA fee codes, or any Zambian business on the web before categorizing —
// grounding the result in fact rather than pattern matching alone.

const CATEGORIZATION_JSON_SCHEMA = {
    name: 'expense_categorization',
    schema: {
        type: 'object',
        properties: {
            account_code: {
                type: 'string',
                description: 'The exact account code from the Chart of Accounts, or UNCATEGORIZED if unsure',
            },
            confidence: {
                type: 'number',
                description: 'Confidence 0.0 – 1.0',
            },
            reasoning: {
                type: 'string',
                description: 'One sentence explaining the category choice, including any web research used',
            },
        },
        required: ['account_code', 'confidence', 'reasoning'],
        additionalProperties: false,
    },
};

async function callPerplexityAgent(
    apiKey: string,
    systemPrompt: string,
    userPrompt: string,
    timeoutMs = 20_000
): Promise<LLMResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const model = 'sonar-pro';

    try {
        const resp = await fetch('https://api.perplexity.ai/responses', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
                model,
                input: `${systemPrompt}\n\n${userPrompt}`,
                tools: [{ type: 'web_search' }],
                response_format: {
                    type: 'json_schema',
                    json_schema: CATEGORIZATION_JSON_SCHEMA,
                },
            }),
            signal: controller.signal as any,
        });

        clearTimeout(timer);
        if (!resp.ok) throw new Error(`Perplexity Agent API ${resp.status}: ${await resp.text()}`);

        const data = await resp.json();
        recordLlm(data, { provider: 'Perplexity', model, kind: 'llm_chat' });
        const text = data.output_text;
        if (!text) throw new Error('Perplexity Agent: empty output_text');

        return { text, provider: 'Perplexity-Agent', model };
    } catch (err: any) {
        clearTimeout(timer);
        throw err;
    }
}

// ─── Gemini helpers ──────────────────────────────────────────────────────────

async function callGeminiText(model: string, messages: LLMMessage[]): Promise<LLMResponse> {
    const apiKey = process.env.GEMINI_API_KEY!;
    const combined = messages.map(m => `[${m.role.toUpperCase()}]\n${m.content}`).join('\n\n');
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            contents: [{ parts: [{ text: combined }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0 },
        }),
    });

    if (!resp.ok) throw new Error(`Gemini text API ${resp.status}: ${await resp.text()}`);
    const data = await resp.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    recordLlm(data, { provider: 'Gemini', model, kind: 'llm_chat' });
    if (!text) throw new Error('Gemini: empty text response');
    return { text, provider: 'Gemini', model };
}

async function callGeminiVision(model: string, prompt: string, imageBase64: string, mimeType: string): Promise<LLMResponse> {
    const apiKey = process.env.GEMINI_API_KEY!;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120_000);

    try {
        const resp = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mimeType, data: imageBase64 } }] }],
                generationConfig: { responseMimeType: 'application/json', temperature: 0.1, maxOutputTokens: 2048 },
            }),
            signal: controller.signal as any,
        });
        clearTimeout(timer);
        if (!resp.ok) throw new Error(`Gemini Vision API ${resp.status}: ${await resp.text()}`);
        const data = await resp.json();
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
        recordLlm(data, { provider: 'Gemini', model, kind: 'llm_vision' });
        if (!text) throw new Error('Gemini Vision: empty response');
        return { text, provider: 'Gemini', model };
    } catch (err: any) {
        clearTimeout(timer);
        throw err;
    }
}

// ─── Public API ──────────────────────────────────────────────────────────────

const OR_HEADERS = {
    'HTTP-Referer': 'https://moneywise.blueopus.cloud',
    'X-Title': 'MoneyWise Pro',
};

/**
 * Call the *configured* provider for text categorization.
 * Provider + model come from `ai_model_settings` DB table (5-min cached).
 * Gemini always runs as a parallel backup unless it's the only configured provider.
 */
export async function callAllCategorizationProviders(
    messages: LLMMessage[]
): Promise<LLMResponse[]> {
    const settings = await getAIModelSettings();
    const tasks: Promise<LLMResponse>[] = [];

    const geminiKey = process.env.GEMINI_API_KEY;
    const orKey     = process.env.OPENROUTER_API_KEY;
    const pplxKey   = process.env.PERPLEXITY_API_KEY;

    // A person's own model choice (personal accounts) takes the primary slot, over OpenRouter.
    const override = getCategorizationModelOverride();
    const useOverride = !!override && !!orKey;

    // Always include the configured primary provider
    const primary = useOverride ? 'openrouter' : settings.categorization_provider;
    const categorizationModel = useOverride ? (override as string) : settings.categorization_model;

    if (primary === 'gemini' && geminiKey) {
        tasks.push(callGeminiText(categorizationModel, messages).catch(e => { throw e; }));
    } else if (primary === 'openrouter' && orKey) {
        tasks.push(callOpenAICompat('OpenRouter', orKey, 'https://openrouter.ai/api/v1', categorizationModel, messages, OR_HEADERS).catch(e => { throw e; }));
    } else if (primary === 'perplexity' && pplxKey) {
        if (settings.perplexity_mode === 'agent') {
            const sys = messages.find(m => m.role === 'system')?.content || '';
            const usr = messages.filter(m => m.role === 'user').map(m => m.content).join('\n');
            tasks.push(callPerplexityAgent(pplxKey, sys, usr).catch(e => { throw e; }));
        } else {
            tasks.push(callOpenAICompat('Perplexity-Gateway', pplxKey, 'https://api.perplexity.ai', categorizationModel, messages).catch(e => { throw e; }));
        }
    }

    // Always add Gemini as parallel backup when it's not already the primary,
    // to power the agreement-boost logic and provide redundancy.
    // Off by default: the direct Google key is no longer relied on (set ENABLE_GEMINI_BACKUP=true to bring it back).
    if (process.env.ENABLE_GEMINI_BACKUP === 'true' && primary !== 'gemini' && geminiKey && geminiKey !== 'YOUR_GEMINI_API_KEY') {
        const backupModel = process.env.GEMINI_CATEGORIZATION_MODEL || 'gemini-2.5-flash';
        tasks.push(callGeminiText(backupModel, messages).catch(e => { throw e; }));
    }

    const settled = await Promise.allSettled(tasks);
    const results: LLMResponse[] = [];
    for (const r of settled) {
        if (r.status === 'fulfilled') {
            results.push(r.value);
        } else {
            console.warn('[AI Provider] Provider call failed:', r.reason?.message);
        }
    }
    return results;
}

/**
 * Call the *heavyweight* auto-complete model — configured separately in settings
 * so you can point it at a slower, more thorough reasoning model (e.g. deepseek-r1)
 * without affecting real-time categorization latency.
 */
export async function callAutoCompleteProvider(
    messages: LLMMessage[]
): Promise<LLMResponse | null> {
    const settings = await getAIModelSettings();
    const orKey    = process.env.OPENROUTER_API_KEY;
    const geminiKey = process.env.GEMINI_API_KEY;
    const pplxKey  = process.env.PERPLEXITY_API_KEY;

    const provider = settings.autocomplete_provider;

    try {
        if (provider === 'openrouter' && orKey) {
            return await callOpenAICompat('OpenRouter-AutoComplete', orKey, 'https://openrouter.ai/api/v1', settings.autocomplete_model, messages, OR_HEADERS, 60_000);
        }
        if (provider === 'perplexity' && pplxKey) {
            const sys = messages.find(m => m.role === 'system')?.content || '';
            const usr = messages.filter(m => m.role === 'user').map(m => m.content).join('\n');
            return await callPerplexityAgent(pplxKey, sys, usr, 60_000);
        }
        if (provider === 'gemini' && geminiKey) {
            return await callGeminiText(settings.autocomplete_model, messages);
        }
    } catch (err: any) {
        console.warn('[AI Provider] Auto-complete provider failed, falling back:', err.message);
    }

    // Fallback: try regular ensemble
    const results = await callAllCategorizationProviders(messages);
    return results[0] || null;
}

/**
 * OpenRouter takes images as image_url but PDFs as a `file` part — a PDF sent
 * as image_url is rejected or read as nothing, which is why PDF receipts
 * (e.g. emailed Vercel/Supabase invoices) were blocked outright.
 */
function openRouterMediaPart(mimeType: string, base64: string) {
    const dataUrl = `data:${mimeType};base64,${base64}`;
    return mimeType === 'application/pdf'
        ? { type: 'file', file: { filename: 'receipt.pdf', file_data: dataUrl } }
        : { type: 'image_url', image_url: { url: dataUrl } };
}

/** Read before a retired model is noticed: OpenRouter drops models, and one retired id stopped every receipt being read. */
const OCR_FALLBACK_MODELS = ['google/gemini-3.1-flash-lite', 'openai/gpt-5-mini'];

/** Models OpenRouter has withdrawn. Skipped even when ai_model_settings still names one, so no reading wastes a call on it. */
const RETIRED_OCR_MODELS = new Set(['google/gemini-2.5-flash']);

/**
 * Longest answer asked for. Without it OpenRouter holds credit for the model's full 65,536 tokens and refuses the reading (402)
 * when the balance is low, though a receipt needs a small part of that.
 */
export const OCR_MAX_TOKENS = 8000;

/** The configured model first, then OPENROUTER_OCR_FALLBACK_MODELS (comma-separated) or the defaults, without repeats. */
export function ocrModelChain(primary: string): string[] {
    const extra = (process.env.OPENROUTER_OCR_FALLBACK_MODELS || '').split(',').map(m => m.trim()).filter(Boolean);
    const chain = [primary, ...(extra.length ? extra : OCR_FALLBACK_MODELS)].filter(m => !RETIRED_OCR_MODELS.has(m));
    return Array.from(new Set(chain.length ? chain : OCR_FALLBACK_MODELS));
}

/** A model OpenRouter no longer serves (or never knew): worth trying the next one. Other failures are not retried here. */
export function isModelGone(status: number, body: string): boolean {
    return (status === 404 || status === 400) && /no longer available|no provider serves|not a valid model|model.{0,20}not found|no endpoints found/i.test(body);
}

async function openRouterVision(orKey: string, models: string[], prompt: string, imageBase64: string, mimeType: string): Promise<LLMResponse> {
    let lastErr = 'no model configured';
    for (const model of models) {
        const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${orKey}`, ...OR_HEADERS },
            body: JSON.stringify({
                model,
                messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, openRouterMediaPart(mimeType, imageBase64)] }],
                temperature: 0.1,
                max_tokens: OCR_MAX_TOKENS,
                response_format: { type: 'json_object' },
            }),
            signal: AbortSignal.timeout(120_000),
        });
        if (!resp.ok) {
            const body = await resp.text();
            lastErr = `OpenRouter Vision ${resp.status} (${model}): ${body.slice(0, 300)}`;
            if (isModelGone(resp.status, body)) {
                console.error(`[OCR Provider] ${model} is no longer served by OpenRouter; trying the next model. Update ai_model_settings.ocr_model.`);
                continue;
            }
            throw new Error(lastErr);
        }
        const data = await resp.json();
        const text = data.choices?.[0]?.message?.content;
        recordLlm(data, { provider: 'OpenRouter', model, kind: 'ocr' });
        if (!text) throw new Error(`OpenRouter Vision: empty response (${model})`);
        return { text, provider: 'OpenRouter-Vision', model };
    }
    throw new Error(lastErr);
}

/**
 * Call OCR providers (vision) in parallel.
 * Gemini Vision is always primary; OpenRouter vision runs alongside if configured.
 */
export async function callAllOcrProviders(
    prompt: string,
    imageBase64: string,
    mimeType = 'image/jpeg'
): Promise<LLMResponse[]> {
    const settings  = await getAIModelSettings();
    const geminiKey = process.env.GEMINI_API_KEY;
    const orKey     = process.env.OPENROUTER_API_KEY;

    const tasks: Promise<LLMResponse>[] = [];

    const primary = settings.ocr_provider;
    
    console.log(`[OCR Provider] primary=${primary}, hasOrKey=${!!orKey}, hasGeminiKey=${!!geminiKey}, ocrModel=${settings.ocr_model}`);

    // ── Primary provider ──────────────────────────────────────────────────────
    if (primary === 'gemini' && geminiKey && geminiKey !== 'YOUR_GEMINI_API_KEY') {
        console.log(`[OCR Provider] Pushing Gemini Vision task`);
        tasks.push(callGeminiVision(settings.ocr_model, prompt, imageBase64, mimeType).catch(e => { throw e; }));
    } else if (primary === 'openrouter' && orKey && settings.ocr_model) {
        console.log(`[OCR Provider] Pushing OpenRouter Vision task`);
        tasks.push(openRouterVision(orKey, ocrModelChain(settings.ocr_model), prompt, imageBase64, mimeType));
    }

    // ── Parallel backup: always add Gemini Vision when it's not already primary ─
    // This mirrors how callAllCategorizationProviders works and provides redundancy.
    if (process.env.ENABLE_GEMINI_BACKUP === 'true' && primary !== 'gemini' && geminiKey && geminiKey !== 'YOUR_GEMINI_API_KEY') {
        const backupOcrModel = process.env.GEMINI_OCR_MODEL || 'gemini-2.5-flash-lite';
        tasks.push(callGeminiVision(backupOcrModel, prompt, imageBase64, mimeType).catch(e => { throw e; }));
    }

    // ── Legacy: OPENROUTER_OCR_MODEL env-var fallback (when provider is gemini but env is set) ─
    const legacyOrOcrModel = primary !== 'openrouter' ? process.env.OPENROUTER_OCR_MODEL : undefined;
    if (orKey && legacyOrOcrModel) {
        tasks.push((async () => {
            const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${orKey}`, ...OR_HEADERS },
                body: JSON.stringify({
                    model: legacyOrOcrModel,
                    messages: [{
                        role: 'user',
                        content: [
                            { type: 'text', text: prompt },
                            openRouterMediaPart(mimeType, imageBase64),
                        ],
                    }],
                    temperature: 0.1,
                    max_tokens: OCR_MAX_TOKENS,
                    response_format: { type: 'json_object' },
                }),
                signal: AbortSignal.timeout(120_000),
            });
            if (!resp.ok) throw new Error(`OpenRouter Vision (legacy) ${resp.status}: ${await resp.text()}`);
            const data = await resp.json();
            const text = data.choices?.[0]?.message?.content;
            recordLlm(data, { provider: 'OpenRouter', model: legacyOrOcrModel, kind: 'ocr' });
            if (!text) throw new Error('OpenRouter Vision (legacy): empty response');
            return { text, provider: 'OpenRouter-Vision', model: legacyOrOcrModel } as LLMResponse;
        })().catch(e => { throw e; }));
    }

    const settled = await Promise.allSettled(tasks);
    const results: LLMResponse[] = [];
    for (const r of settled) {
        if (r.status === 'fulfilled') {
            results.push(r.value);
        } else {
            console.warn('[OCR Provider] Provider call failed:', r.reason?.message || r.reason);
        }
    }
    return results;
}

/**
 * One-shot text/JSON completion through OpenRouter, for the product's smaller AI features (highlight phrasing,
 * chart-of-accounts drafting, …) — everything goes through OpenRouter so no direct Google key is needed.
 * Model: OPENROUTER_TEXT_MODEL, else google/gemini-2.5-flash-lite. Returns the raw text (callers parse/validate).
 */
export async function openRouterComplete(
    prompt: string,
    opts: { system?: string; model?: string; jsonObject?: boolean; timeoutMs?: number } = {}
): Promise<string> {
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) throw new Error('OPENROUTER_API_KEY not configured');
    const model = opts.model || process.env.OPENROUTER_TEXT_MODEL || 'google/gemini-2.5-flash-lite';
    // A second Google model with its own limit, for when the first is rate limited (it was, for most of 15 Dec 2026). Kept within
    // Google on purpose: these prompts can hold message and email text, and that is the provider the privacy policy names.
    const models = model.startsWith('google/') ? Array.from(new Set([model, 'google/gemini-3.5-flash-lite'])) : [model];
    const messages: LLMMessage[] = [
        ...(opts.system ? [{ role: 'system' as const, content: opts.system }] : []),
        { role: 'user', content: prompt },
    ];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 20_000);
    try {
        const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, ...OR_HEADERS },
            body: JSON.stringify({ models, messages, temperature: 0.2, ...(opts.jsonObject ? { response_format: { type: 'json_object' }, max_tokens: 1500 } : {}) }),
            signal: controller.signal as any,
        });
        if (!resp.ok) throw new Error(`OpenRouter ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
        const data: any = await resp.json();
        const text = data.choices?.[0]?.message?.content;
        recordLlm(data, { provider: 'OpenRouter', model: data.model ?? model, kind: 'llm_chat' });
        if (!text) throw new Error('OpenRouter: empty response');
        return opts.jsonObject ? firstJsonObject(String(text)) : String(text);
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Some models (seen with gemini-2.5-flash-lite, Dec 2026) finish a valid JSON object and then keep emitting fragments
 * like `enge"}`, so JSON.parse on the whole reply fails. Returns the first complete top-level object (string-aware brace
 * matching), or the reply unchanged when there is none, so callers' own parse/validation still decides.
 */
export function firstJsonObject(text: string): string {
    const start = text.indexOf('{');
    if (start < 0) return text;
    let depth = 0, inString = false, escaped = false;
    for (let i = start; i < text.length; i++) {
        const ch = text[i];
        if (inString) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inString = false;
        } else if (ch === '"') inString = true;
        else if (ch === '{') depth++;
        else if (ch === '}' && --depth === 0) return text.slice(start, i + 1);
    }
    return text;
}
