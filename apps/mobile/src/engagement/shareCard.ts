/** Anywhere in the app can ask for a share card; ShareCardHost (mounted once, at the root) draws it. */
export interface ShareAsk {
    /** What the card announces, e.g. "Today’s goal hit!". */
    headline?: string;
    /** The words sent along with it. */
    message?: string;
    /** Cards about something in particular: a savings goal, or a couple / friend connection. Without it, a card about you. */
    subject?: { type: 'goal' | 'duo'; id: string };
}

let listener: ((ask: ShareAsk) => void) | null = null;
export const openShareCard = (ask: ShareAsk = {}) => listener?.(ask);
export const onShareCard = (fn: (ask: ShareAsk) => void) => { listener = fn; return () => { if (listener === fn) listener = null; }; };
