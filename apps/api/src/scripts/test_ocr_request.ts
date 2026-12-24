/** What is sent to OpenRouter when a picture is read: a capped answer, and never a withdrawn model. No network, no database. */
process.env.SUPABASE_URL ||= 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';
process.env.SUPABASE_ANON_KEY ||= 'test';
process.env.RESEND_API_KEY ||= 'test';
process.env.OPENROUTER_API_KEY = 'test';
delete process.env.OPENROUTER_OCR_FALLBACK_MODELS;
delete process.env.ENABLE_GEMINI_BACKUP;

let failed = 0;
const check = (name: string, ok: boolean) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`); if (!ok) failed++; };

(async () => {
    const sent: any[] = [];
    let firstModelGone = false;
    (globalThis as any).fetch = async (url: any, init: any) => {
        const u = String(url?.url ?? url);
        if (u.includes('openrouter.ai')) {
            sent.push(JSON.parse(init.body));
            if (firstModelGone && sent.length === 1) return new Response('{"error":{"message":"No endpoints found"}}', { status: 404 });
            return new Response(JSON.stringify({ choices: [{ message: { content: '{"total_amount":5}' } }] }), { status: 200 });
        }
        if (u.includes('ai_model_settings')) {   // what the live settings hold
            return new Response(JSON.stringify([{ key: 'ocr_provider', value: 'openrouter' }, { key: 'ocr_model', value: 'google/gemini-2.5-flash' }]),
                { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const { callAllOcrProviders, ocrModelChain, OCR_MAX_TOKENS } = await import('../services/ai/ai.provider');

    const results = await callAllOcrProviders('read this', 'AAAA', 'image/jpeg');
    check('a reading comes back', results[0]?.text === '{"total_amount":5}');
    check('one call only: the withdrawn model is skipped', sent.length === 1 && sent[0].model === 'google/gemini-3.1-flash-lite');
    check('the answer is capped at 8,000 tokens', OCR_MAX_TOKENS === 8000 && sent[0].max_tokens === 8000);

    sent.length = 0; firstModelGone = true;
    await callAllOcrProviders('read this', 'AAAA', 'image/jpeg');
    check('a newly withdrawn model still falls through to the next, capped too', sent.length === 2 && sent[1].model === 'openai/gpt-5-mini' && sent[1].max_tokens === 8000);

    check('a working chosen model stays first', ocrModelChain('google/gemini-3.5-flash')[0] === 'google/gemini-3.5-flash');
    process.env.OPENROUTER_OCR_FALLBACK_MODELS = 'google/gemini-2.5-flash';
    check('never left with no model', ocrModelChain('google/gemini-2.5-flash').length > 0);

    console.log(failed ? `${failed} failed` : 'All passed');
    process.exit(failed ? 1 : 0);
})();

export {};
