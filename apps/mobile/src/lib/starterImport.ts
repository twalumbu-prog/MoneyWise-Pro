/** Sign-up brings in this many payments: enough to try sorting and have a first look at the numbers, not a chore. */
export const STARTER_COUNT = 5;

export interface StarterPhone {
    /** Queues the money messages among the newest [texts] texts; returns how many of those texts are money messages. */
    read: (texts: number) => Promise<number>;
    /** Sends what is queued. False when some of it could not go (no connection). */
    send: () => Promise<boolean>;
    /** Payments that reached MoneyWise and wait to be sorted. */
    waiting: () => Promise<number>;
}

/**
 * Brings in just the newest [want] payments. The phone can only be told how many TEXTS to read, so this reads further back
 * a little at a time, each time by no more texts than there are payments still missing: it can never bring in too many.
 * Money messages that turn out not to be payments (a balance, an advert) don't count, so it then reads a little further.
 * Stops at [limit] texts, when the messages can't be sent, or at [until].
 */
export async function bringInStarter(phone: StarterPhone, want = STARTER_COUNT, limit = 300, until = Infinity): Promise<{ waiting: number; unsent: boolean }> {
    let waiting = await phone.waiting();
    let texts = 0;
    let found = 0;
    while (waiting < want && texts < limit && Date.now() < until) {
        const target = found + (want - waiting);
        const before = found;
        while (found < target && texts < limit) {
            texts = Math.min(limit, texts + (target - found));
            found = await phone.read(texts);
        }
        if (found === before) break;
        if (!(await phone.send())) return { waiting: Math.max(waiting, await phone.waiting()), unsent: true };
        waiting = await phone.waiting();
    }
    return { waiting, unsent: false };
}
