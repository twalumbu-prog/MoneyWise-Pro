/**
 * Predicts how ONE person would classify a captured transaction, from what that person did before.
 *
 * Every earlier transaction they classified votes for its answer. A vote counts for more when it was with the same person
 * or shop, for a similar amount, recently, and going the same way. Votes with the same party decide; the person's general
 * habits fill in when there are few of those. What is known about a merchant for everyone (merchants.ts) is a starting
 * vote that the person's own choices outweigh.
 *
 * Answers are more than income and expense categories, because people's are: passing through, a transfer to another of
 * their accounts, or a loan. Only choices a person made are evidence; one filed automatically and never touched is not.
 *
 * Pure: no database and no AI here, so the live service and the simulations run exactly the same code.
 */
import { knownMerchant, type AccountLike } from './merchants';

/** 'acct:<id>' | 'pass' | 'xfer:<account id>' | 'loan:<debt tag>' */
export type Answer = string;
export interface Tx { id: string; at: number; direction: 'IN' | 'OUT'; amount: number; counterparty: string | null; text?: string | null; withdrawal?: boolean }
export interface Past extends Tx { answer: Answer; /** 1 = this person's own choice; less = a colleague's in a shared workspace. */ weight?: number }
/** A loan not yet paid back. OWE = this person owes them; OWED = they owe this person. */
export interface OpenDebt { side: 'OWE' | 'OWED'; name: string; owed: number }
export interface Context { chart: AccountLike[]; /** Loans still open at the time. */ openDebts?: OpenDebt[]; /** The account holder's name: money to or from themselves is a transfer. */ ownName?: string | null }
export type Source = 'HISTORY' | 'HABIT' | 'MERCHANT' | 'MATCH' | 'LOAN' | 'AI';
export interface Prediction {
    answer: Answer | null; confidence: number; source: Source | null; reason: string;
    /** The next best answers, best first (never repeats `answer`). */
    alternatives: { answer: Answer; confidence: number }[];
    /** How many of the person's own choices with this same party back the answer. */
    support: number;
    /** Consistent enough with this party to file without asking (the person's overall record is checked separately). */
    autoFile: boolean;
}

export const SUGGEST_AT = 0.5;
export const SURE_AT = 0.85;
/** Each older choice with the same party counts this much of the one after it: what they did last time says most. */
const NEWER_FIRST = 0.65;
export const SURE_CHOICES = 3;
export const AUTO_MIN_CHOICES = 5;
const DAY = 86_400_000;
const PAIR_WINDOW = 3 * DAY;

/** Names that are a route money takes, not who it was with: the same name covers many different people and purposes. */
const CHANNEL = /\b(nfs|settlement account|broadpay|lenco|bankwallet|mnowallet|global pay|zanaco pos|fnb ?pos\w*|zanacopos\w*|pay now zambia|switch|wallet to bank|bank to wallet|personal)\b/i;

// The same names and history are looked at many times in one run, so what is worked out about them is kept.
const partyCache = new Map<string, Party>();
const pairCache = new WeakMap<object, WeakMap<object, boolean>>();
function pairedInHistory(h: Past, movements: Tx[]): boolean {
    let m = pairCache.get(movements);
    if (!m) pairCache.set(movements, m = new WeakMap());
    let v = m.get(h);
    if (v === undefined) m.set(h, v = matchesOtherSide(h, movements));
    return v;
}

export interface Party { tel: string | null; code: string | null; tokens: string[]; channel: boolean }
export function partyOf(counterparty: string | null | undefined): Party {
    const key = String(counterparty ?? '');
    const have = partyCache.get(key);
    if (have) return have;
    const made = readParty(key);
    if (partyCache.size > 5000) partyCache.clear();
    partyCache.set(key, made);
    return made;
}
function readParty(counterparty: string): Party {
    const raw = counterparty.replace(/\bcharge zmw.*$/i, ' ').replace(/\bmade$/i, ' ');
    const digits = (raw.match(/\+?\d[\d ]{4,}\d/)?.[0] ?? '').replace(/\D/g, '');
    const mobile = /^(?:260|0)?((?:7[5-7]|9[5-7])\d{7})$/.exec(digits)?.[1] ?? null;
    const tokens = [...new Set(raw.toLowerCase().replace(/[^\p{L} ]/gu, ' ').split(/\s+/).filter((t) => t.length > 1))].sort();
    return { tel: mobile, code: !mobile && digits.length >= 5 ? digits : null, tokens, channel: CHANNEL.test(raw) };
}

/** 0 = different, 1 = the same party. Two different phone numbers are two people, whatever their names. */
export function sameParty(a: Party, b: Party): number {
    if (a.tel && b.tel) return a.tel === b.tel ? 1 : 0;
    if (a.code && b.code && a.code === b.code) return 1;
    if (!a.tokens.length || !b.tokens.length) return 0;
    const [short, long] = a.tokens.length <= b.tokens.length ? [a.tokens, b.tokens] : [b.tokens, a.tokens];
    if (!short.every((t) => long.includes(t))) return 0;
    if (short.length === long.length) return 1;
    return short.length >= 2 ? 0.85 : 0;       // "Arnold Kapambwe" / "Arnold M Kapambwe"; a lone first name proves nothing
}

const closeness = (a: number, b: number) => Math.exp(-Math.abs(Math.log(Math.max(a, 0.01) / Math.max(b, 0.01))) * 0.9);

/**
 * Money that came in and is now going out (or the reverse): an earlier movement the other way within three days for the
 * same amount give or take a fee, or several that add up to it. `earlier` must hold only transactions before this one.
 */
export function matchesOtherSide(tx: Pick<Tx, 'at' | 'direction' | 'amount'>, earlier: Pick<Tx, 'at' | 'direction' | 'amount'>[]): boolean {
    if (tx.amount < 20) return false;           // small round amounts match by chance
    const slack = Math.max(6, tx.amount * 0.025);
    const recent = earlier.filter((e) => e.at < tx.at && tx.at - e.at <= PAIR_WINDOW).sort((a, b) => b.at - a.at);
    if (recent.some((e) => e.direction !== tx.direction && Math.abs(e.amount - tx.amount) <= slack)) return true;
    // Paid on in parts: what has gone out since the last big receipt, with this one, uses it up.
    const source = recent.find((e) => e.direction !== tx.direction && e.amount > tx.amount);
    if (!source || tx.direction !== 'OUT') return false;
    const since = recent.filter((e) => e.direction === tx.direction && e.at > source.at).reduce((s, e) => s + e.amount, 0);
    return since > 0 && Math.abs(since + tx.amount - source.amount) <= Math.max(6, source.amount * 0.025);
}

const round = (n: number) => (Math.round(n * 100) / 100).toLocaleString('en-US');
const isLoan = (a: Answer) => a.startsWith('loan:');
const SALARY = /salar|wage|payroll/i;

/** Can this answer still be given to this transaction? (Inactive account, wrong direction.) */
function usable(answer: Answer, tx: Tx, chart: Map<string, AccountLike>): boolean {
    if (answer.startsWith('acct:')) {
        const a = chart.get(answer.slice(5));
        if (!a || a.is_active === false) return false;
        if (a.type === 'INCOME') return tx.direction === 'IN';
        if (a.type === 'EXPENSE') return tx.direction === 'OUT';
        return true;
    }
    if (isLoan(answer)) return /LOAN_RECEIVED|ADVANCE_RECEIVED|REPAYMENT_RECEIVED|REIMBURSEMENT_RECEIVED/.test(answer) === (tx.direction === 'IN');
    return true;
}

const none = (reason: string): Prediction => ({ answer: null, confidence: 0, source: null, reason, alternatives: [], support: 0, autoFile: false });

/**
 * @param history the person's earlier choices (any order; anything at or after `tx` is ignored)
 * @param movements every earlier movement, classified or not, for matching money in with money out
 */
export function predict(tx: Tx, history: Past[], movements: Tx[], ctx: Context): Prediction {
    // Cash taken out is never spending: the app moves it to Cash and asks what it was for.
    if (tx.withdrawal) return none('Cash withdrawal');
    if (/\brevers(al|ed)\b/i.test(String(tx.text ?? ''))) return none('This looks like a reversal, so it needs you');

    const chart = new Map(ctx.chart.map((a) => [a.id, a]));
    const me = partyOf(tx.counterparty);
    const own = partyOf(ctx.ownName);
    const past = history.filter((h) => h.at < tx.at && h.id !== tx.id && usable(h.answer, tx, chart)).sort((a, b) => b.at - a.at);
    const paired = matchesOtherSide(tx, movements);

    // --- Votes from the same party.
    const party = new Map<Answer, number>();
    let partyTotal = 0, rank = 0;
    const same: Past[] = [];
    for (const h of past) {
        const s = sameParty(me, partyOf(h.counterparty));
        if (!s) continue;
        const sameWay = h.direction === tx.direction;
        // The other direction says something only for the answers that mean the same both ways.
        if (!sameWay && h.answer !== 'pass' && !h.answer.startsWith('xfer:')) continue;
        if (sameWay) same.push(h);
        const w = s * (h.weight ?? 1) * (sameWay ? 1 : 0.4) * Math.max(0.12, closeness(tx.amount, h.amount) ** (me.channel ? 1.5 : 1))
            * Math.pow(NEWER_FIRST, rank++) * Math.pow(0.5, (tx.at - h.at) / (60 * DAY));
        party.set(h.answer, (party.get(h.answer) ?? 0) + w);
        partyTotal += w;
    }

    // --- The person's habits with money like this (same way, similar size, same kind of party, matched or not).
    const habit = new Map<Answer, number>();
    let habitTotal = 0;
    past.slice(0, 200).forEach((h, i) => {
        if (h.direction !== tx.direction) return;
        const p = partyOf(h.counterparty);
        const hPaired = pairedInHistory(h, movements);
        const w = (h.weight ?? 1) * closeness(tx.amount, h.amount) * (hPaired === paired ? 1 : 0.35) * (p.channel === me.channel ? 1 : 0.5)
            * (!!p.code === !!me.code ? 1 : 0.7) * Math.pow(0.985, i);
        habit.set(h.answer, (habit.get(h.answer) ?? 0) + w);
        habitTotal += w;
    });

    // --- What the merchant is, for everyone.
    const known = knownMerchant(tx.direction, tx.counterparty, tx.text, ctx.chart);
    const merchantAnswer = known?.account ? `acct:${known.account.id}` : null;
    // Money to or from their own name.
    const mine = own.tokens.length >= 2 && !me.channel && sameParty(own, me) > 0;

    // Each time they chose something else here, what the merchant means for everyone counts half as much.
    const against = same.filter((h) => h.answer !== merchantAnswer && (h.weight ?? 1) === 1).length;
    const MERCHANT_VOTE = 1.6 * Math.pow(0.5, against), HABIT_VOTE = 0.6;
    const score = new Map<Answer, number>();
    const add = (a: Answer, w: number) => score.set(a, (score.get(a) ?? 0) + w);
    for (const [a, w] of party) add(a, w);
    if (merchantAnswer) add(merchantAnswer, MERCHANT_VOTE);
    const habitWeight = HABIT_VOTE * (habitTotal / (habitTotal + 2));
    if (habitTotal > 0) for (const [a, w] of habit) add(a, habitWeight * (w / habitTotal));
    // An open loan with this person, and money now going the way that pays it back.
    const closing = tx.direction === 'IN' ? 'OWED' : 'OWE', repaid: Answer = tx.direction === 'IN' ? 'loan:REPAYMENT_RECEIVED' : 'loan:REPAID';
    const debts = (ctx.openDebts ?? []).filter((d) => d.side === closing && d.owed > 0);
    const theirs = debts.find((d) => sameParty(me, partyOf(d.name)) > 0);
    // Interest or a little extra is normal; far more than is owed is something else.
    const loanVote = theirs ? (tx.amount <= theirs.owed * 1.3 + 5 ? 1.2 : 0.3) : debts.some((d) => tx.amount >= 50 && tx.amount >= d.owed * 0.98 && tx.amount <= d.owed * 1.1) ? 0.25 : 0;
    if (loanVote) add(repaid, loanVote);
    const total = partyTotal + loanVote + (merchantAnswer ? MERCHANT_VOTE : 0) + HABIT_VOTE;

    const ranked = [...score].map(([answer, s]) => ({ answer, confidence: s / total })).sort((a, b) => b.confidence - a.confidence);
    if (!ranked.length) return none(mine ? 'Looks like your own account: choose which one' : 'Nothing like this before');

    const top = ranked[0];
    const backing = same.filter((h) => h.answer === top.answer).length;
    let confidence = Math.min(0.99, top.confidence);
    // A well-known merchant is a good first suggestion, but people file the same shop differently: it stays a suggestion.
    if (top.answer === merchantAnswer && !same.length) confidence = Math.max(confidence, 0.8);
    // "Sure" is earned by their own choices with this party, not by one or two.
    if (backing < SURE_CHOICES) confidence = Math.min(confidence, SURE_AT - 0.01);
    // A route, not a person: the name alone never makes it sure.
    if (me.channel) confidence = Math.min(confidence, 0.9);
    if (mine && !top.answer.startsWith('xfer:') && !same.length) confidence = Math.min(confidence, 0.4);

    let source: Source = top.answer === merchantAnswer && (party.get(top.answer) ?? 0) < MERCHANT_VOTE ? 'MERCHANT'
        : (party.get(top.answer) ?? 0) > 0 ? 'HISTORY' : paired && top.answer === 'pass' ? 'MATCH' : 'HABIT';
    const loan = top.answer === repaid && loanVote > 0;
    if (loan) source = 'LOAN';
    const reason = loan ? (theirs ? (tx.direction === 'IN' ? `They still owe you K${round(theirs.owed)}` : `You still owe them K${round(theirs.owed)}`) : 'It matches a loan that is still open')
        : source === 'HISTORY'
        ? (backing > 1 ? `You chose this ${backing} of the last ${same.length} times` : backing === 1 ? 'You chose this last time' : 'You chose this when money went the other way')
        : source === 'MERCHANT' ? `This is ${known!.merchant.label}`
        : source === 'MATCH' ? 'It matches money that just went the other way'
        : 'You usually choose this for amounts like this';

    // --- Filing without asking: five in a row with this party, for money like this, and nothing unusual about it.
    const alike = same.filter((h) => closeness(tx.amount, h.amount) >= 0.35 && (h.weight ?? 1) === 1);
    const lastFive = alike.slice(0, AUTO_MIN_CHOICES);
    const biggest = Math.max(0, ...same.map((h) => h.amount));
    const account = top.answer.startsWith('acct:') ? chart.get(top.answer.slice(5)) : null;
    const allowed = top.answer === 'pass' || (!!account && (account.type === 'EXPENSE' || account.type === 'INCOME') && !SALARY.test(account.name));
    const autoFile = allowed && confidence >= SURE_AT && lastFive.length === AUTO_MIN_CHOICES && lastFive.every((h) => h.answer === top.answer)
        && !(tx.amount > 200 && tx.amount > biggest * 1.5);

    return { answer: top.answer, confidence, source, reason, alternatives: ranked.slice(1, 4).filter((r) => r.confidence >= 0.05), support: backing, autoFile };
}

/** Loans and pay change what a person owes or earns, so they are suggested but always confirmed. */
export const alwaysAsk = (answer: Answer, chart: AccountLike[]) =>
    isLoan(answer) || (answer.startsWith('acct:') && SALARY.test(chart.find((a) => `acct:${a.id}` === answer)?.name ?? ''));

/**
 * Has filing on its own been right for this person? Replays their history in order and scores only the ones it would have
 * filed. Under `need` right, nothing is filed for them.
 */
export function autoFileRecord(history: Past[], movements: Tx[], ctx: Context): { tried: number; right: number; trusted: boolean } {
    let tried = 0, right = 0;
    for (const h of [...history].sort((a, b) => a.at - b.at).slice(-200)) {
        if ((h.weight ?? 1) !== 1) continue;
        const p = predict(h, history, movements, ctx);
        if (!p.autoFile) continue;
        tried++; if (p.answer === h.answer) right++;
    }
    return { tried, right, trusted: tried === 0 || right / tried >= 0.95 };
}
