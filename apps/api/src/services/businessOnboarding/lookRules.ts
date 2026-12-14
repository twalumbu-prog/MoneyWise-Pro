/** When a connection needs its first look (pure, so it can be tested). */
export const RUNNING_FOR_MS = 60_000; // a look marked running for longer than this is assumed to have died

export interface LookRec { state: 'running' | 'done'; at: string; error?: string }

export function needsLook(rec: LookRec | undefined, now: number, retryErrors = false): boolean {
    if (!rec) return true;
    if (rec.state === 'running') return now - Date.parse(rec.at) > RUNNING_FOR_MS;
    // "Try again": a look that ended in an error is done afresh.
    return retryErrors && !!rec.error;
}
