/**
 * What a person reads when the AI provider fails. The raw error goes to the server log, never to the screen.
 *
 * Decided by the HTTP status OpenRouter itself answered with ("OpenRouter 502: …"), never by digits found in the body:
 * the body quotes upstream errors, so a 502 that mentioned Google's "403" was reported as a bad API key.
 */
export function friendlyProviderError(raw: string): string {
    const status = Number(/^OpenRouter (\d{3})\b/.exec(raw)?.[1] ?? 0);
    if (status === 401) return 'The assistant is not available right now. We have to fix this on our side. Please try again later.';
    if (status === 402 || (status === 403 && /key limit|credit|quota/i.test(raw))) {
        return 'The assistant has used up its allowance for now. We have to top it up on our side. Please try again later.';
    }
    if (status === 429) return 'The assistant is very busy right now. Try again in a minute, or pick a different model.';
    if (status === 404) return 'That model is not available any more. Pick a different one from the model menu.';
    if (status === 403 || status >= 500) return 'That model is not answering right now. Try again in a moment, or pick a different model.';
    return 'The assistant could not answer that. Try again, or pick a different model if it keeps happening.';
}
