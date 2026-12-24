/**
 * momoCapture.service.ts — mobile money messages captured on the phone → external-account ledger entries.
 *
 * Sources: the Android app's SMS receiver and notification listener (native, run even when the app is closed), an iOS
 * Shortcuts "message received" automation, and a manual paste. All of them hand over the raw message text; parsing,
 * dedupe and booking happen here so every source books exactly the same way.
 *
 * Booking goes through recordManualEntry — the same path as "New manual entry" — into either a per-provider external
 * account ("MTN MoMo", "Airtel Money", …) or the Cash account, per the user's setting. A message whose movement is
 * already in the ledger through Lenco (same amount, same direction, within half an hour on the MoneyWise wallet) is
 * marked MATCHED and never booked: those payments are real Lenco transactions and the sync owns them.
 *
 * Capturing a message never moves money by itself — a wallet's ledger balance changes only when its capture is
 * booked (or auto-posted, which is still an explicit per-user setting). "Wallet balances" in the app is read-only:
 * the operator's own running total from messages, shown next to the ledger figure, not written into it.
 */
import crypto from 'crypto';
import { supabase } from '../../lib/supabase';
import { recordManualEntry, ensureCashWallet, listExternalWallets, categoriesFor, suggestCategory, ManualEntryError } from '../manualEntry.service';
import { cashbookService } from '../cashbook.service';
import { moveEntryToWallet, logCorrection } from '../ledgerCorrections/ledgerCorrections.service';
import { ledgerService } from '../ledger.service';
import { PROVIDER_WALLET, walletProvider, pickProviderWallet, pickBankWallet, madeByMistake, isMadeUpMobileMoney, isBalanceAdjustment, BALANCE_CORRECTION_TEXT, findDoubles, type WalletLike, type EntryLike } from './walletMatch';
import { planChain } from './chain';
import { aiSecondOpinion, withinAiBudget, type AiVerdict } from './aiFallback';
import { messageTime, looseGuess, detectProvider, parseMomoMessage, parseBalanceOnly, parseBalanceMessage, diagnoseMessage, balanceDedupeKey, dedupeKey, describe, institutionOf, isPersonalNumber, isCashWithdrawal, type MomoProvider, type ParsedMomoMessage } from './parser';
import { mirrorMomoCapture, findBookedCaptureEntry } from '../capture/capture.momoMirror';
import { ensureWalletAssetAccount, findWalletAssetAccountId, ensureTransferClearingAccount, ensurePassThroughAccount } from '../walletAccount.service';
import { accountForTag, assertRepaymentFits, tagEntry } from '../debts.service';
import { autoLinkCapture, linkTransfer, markAsTransfer, ownAccountForLedgerAccount, transferOf } from '../ownTransfer.service';
import { isBankWalletPair, isLencoCollectionMessage, AUTO_WINDOW_MS, type MessageLeg } from '../ownTransferRules';
import { forArrival, recordFiled, suggestions as predictedFor } from '../prediction/prediction.service';
import { KIND, isCaptureKind, ownAccountFor, kindForAccount, type CaptureKind } from './captureKinds';
import { planAutoCategorize, needsLookup, BUSINESS_CATEGORY_CONFIDENCE, MAX_AI_LOOKUPS, type AutoPlan, type AutoCapture, type AutoAccount } from './autoCategorize';

export class MomoCaptureError extends Error {
    constructor(message: string, public httpStatus = 400) { super(message); }
}

export type CaptureSource = 'ANDROID_SMS' | 'ANDROID_NOTIFICATION' | 'IOS_SHORTCUT' | 'PASTE';
const SOURCES: CaptureSource[] = ['ANDROID_SMS', 'ANDROID_NOTIFICATION', 'IOS_SHORTCUT', 'PASTE'];

const LENCO_MATCH_WINDOW_MS = 30 * 60 * 1000;
const SAME_MESSAGE_WINDOW_MS = 15 * 60 * 1000;
const hashToken = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
/** Ledger dates are Zambian calendar days (CAT, UTC+2). */
const lusakaDate = (iso: string) => new Date(new Date(iso).getTime() + 2 * 3600 * 1000).toISOString().slice(0, 10);

async function settingsRow(userId: string, orgId: string) {
    const { data } = await supabase.from('momo_capture_settings').select('*').eq('user_id', userId).maybeSingle();
    if (data) return data;
    const { data: created, error } = await supabase.from('momo_capture_settings')
        .upsert({ user_id: userId, organization_id: orgId }, { onConflict: 'user_id' }).select('*').single();
    if (error) throw new MomoCaptureError(`Could not load capture settings: ${error.message}`, 500);
    return created;
}

export async function getSettings(userId: string, orgId: string) {
    const row = await settingsRow(userId, orgId);
    const { count } = await supabase.from('momo_captures').select('id', { count: 'exact', head: true })
        .eq('user_id', userId).eq('organization_id', orgId).eq('status', 'PENDING');
    const { count: openChecks } = await supabase.from('momo_balance_checks').select('id', { count: 'exact', head: true })
        .eq('user_id', userId).eq('organization_id', orgId).eq('status', 'OPEN');
    // The key belongs to the person and lands messages in ONE workspace (the one it was last set up in). Say so, and
    // count what already went to their other workspaces, so nothing seems to vanish.
    const devices = await listDevices(userId);
    const captureOrgId = (row.organization_id as string) ?? orgId;
    const [{ count: elsewhereCaptures }, { count: elsewhereIgnored }, captureWorkspaceName] = await Promise.all([
        supabase.from('momo_captures').select('id', { count: 'exact', head: true }).eq('user_id', userId).neq('organization_id', orgId),
        supabase.from('momo_ignored_messages').select('id', { count: 'exact', head: true }).eq('user_id', userId).neq('organization_id', orgId),
        workspaceName(captureOrgId),
    ]);
    return {
        captureWorkspace: { id: captureOrgId, name: captureWorkspaceName },
        capturingHere: captureOrgId === orgId,
        elsewhere: { captures: elsewhereCaptures ?? 0, ignored: elsewhereIgnored ?? 0 },
        autoPost: !!row.auto_post,
        destination: row.destination as 'PROVIDER' | 'CASH',
        hasToken: !!row.token_hash || devices.length > 0,
        devices,
        tokenCreatedAt: row.token_created_at ?? null,
        lastCaptureAt: row.last_capture_at ?? null,
        lastCaptureSource: row.last_capture_source ?? null,
        pendingCount: (count ?? 0) + (openChecks ?? 0),
        defaultProvider: (row.default_provider ?? null) as 'MTN' | 'AIRTEL' | 'ZAMTEL' | null,
    };
}

export async function updateSettings(userId: string, orgId: string, patch: { autoPost?: unknown; destination?: unknown; defaultProvider?: unknown }) {
    await settingsRow(userId, orgId);
    const update: Record<string, any> = { updated_at: new Date().toISOString() };
    if (typeof patch.autoPost === 'boolean') update.auto_post = patch.autoPost;
    if (patch.destination === 'PROVIDER' || patch.destination === 'CASH') update.destination = patch.destination;
    if (patch.defaultProvider === null || ['MTN', 'AIRTEL', 'ZAMTEL'].includes(patch.defaultProvider as string)) update.default_provider = patch.defaultProvider;
    await supabase.from('momo_capture_settings').update(update).eq('user_id', userId);
    return getSettings(userId, orgId);
}

/** Points the existing key at the workspace the person is in now. The key itself is unchanged, so the phone needs nothing. */
export async function moveCaptureHere(userId: string, orgId: string) {
    await settingsRow(userId, orgId);
    const { error } = await supabase.from('momo_capture_settings').update({ organization_id: orgId, updated_at: new Date().toISOString() }).eq('user_id', userId);
    if (error) throw new MomoCaptureError(`Could not move capture: ${error.message}`, 500);
    workspaceNames.delete(orgId);
    return getSettings(userId, orgId);
}

/**
 * Issues a fresh capture token (and invalidates the previous one). Only its hash is stored, so this is the one moment
 * the plaintext exists — the app hands it to the Android native layer / the iOS Shortcut straight away. Captures land
 * in the organisation that was active when the key was issued.
 */
export interface DeviceInfo { deviceId?: unknown; label?: unknown; platform?: unknown }

/**
 * Issues a capture key for ONE device. A phone that sends its `deviceId` gets its own key (a re-connect replaces only
 * that phone's key), so any number of phones can capture into the same account at once. A client that sends none (an
 * older app build) uses the single shared slot it always had. Only the hash is stored: this is the one moment the
 * plaintext exists. Captures land in the workspace that was active when the key was issued.
 */
export async function rotateToken(userId: string, orgId: string, device: DeviceInfo = {}): Promise<string> {
    await settingsRow(userId, orgId);
    const token = `mwc_${crypto.randomBytes(24).toString('base64url')}`;
    const now = new Date().toISOString();
    const deviceId = typeof device.deviceId === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(device.deviceId) ? device.deviceId : null;
    if (deviceId) {
        const label = typeof device.label === 'string' ? device.label.slice(0, 60) : null;
        const platform = ['ios', 'android'].includes(device.platform as string) ? (device.platform as string) : 'other';
        const { error } = await supabase.from('momo_capture_devices').upsert(
            { user_id: userId, organization_id: orgId, device_id: deviceId, label, platform, token_hash: hashToken(token), revoked_at: null, last_seen_at: null },
            { onConflict: 'user_id,device_id' });
        if (error) throw new MomoCaptureError(`Could not create a capture key: ${error.message}`, 500);
        await supabase.from('momo_capture_settings').update({ organization_id: orgId, updated_at: now }).eq('user_id', userId);
        return token;
    }
    const { error } = await supabase.from('momo_capture_settings')
        .update({ organization_id: orgId, token_hash: hashToken(token), token_created_at: now, updated_at: now })
        .eq('user_id', userId);
    if (error) throw new MomoCaptureError(`Could not create a capture key: ${error.message}`, 500);
    return token;
}

/** Turns off one device (by its app-generated id), or the shared slot of older builds when none is given. */
export async function revokeToken(userId: string, deviceId?: string | null) {
    if (deviceId) {
        await supabase.from('momo_capture_devices').update({ revoked_at: new Date().toISOString() }).eq('user_id', userId).eq('device_id', deviceId);
        return;
    }
    await supabase.from('momo_capture_settings').update({ token_hash: null, token_created_at: null, updated_at: new Date().toISOString() }).eq('user_id', userId);
}

/** Switch a device off by its row id (from the web / another phone). */
export async function removeDevice(userId: string, id: string) {
    await supabase.from('momo_capture_devices').update({ revoked_at: new Date().toISOString() }).eq('user_id', userId).eq('id', id);
}

export async function listDevices(userId: string) {
    const { data } = await supabase.from('momo_capture_devices').select('id, device_id, label, platform, created_at, last_seen_at')
        .eq('user_id', userId).is('revoked_at', null).order('created_at', { ascending: true });
    return (data ?? []).map((d: any) => ({ id: d.id as string, deviceId: d.device_id as string, label: (d.label as string | null) ?? null, platform: (d.platform as string | null) ?? 'other', createdAt: d.created_at as string, lastSeenAt: (d.last_seen_at as string | null) ?? null }));
}

export interface TokenOwner { userId: string; orgId: string; deviceId: string | null }

export async function resolveToken(token: string): Promise<TokenOwner | null> {
    if (typeof token !== 'string' || !token.startsWith('mwc_') || token.length > 100) return null;
    const hash = hashToken(token);
    // A failed lookup is not a rejected key: answering 401 makes the phone throw its key away and stop capturing.
    const dev = await supabase.from('momo_capture_devices').select('id, user_id').eq('token_hash', hash).is('revoked_at', null).maybeSingle();
    if (dev.error) throw new MomoCaptureError('Capture is temporarily unavailable', 503);
    if (dev.data) {
        // The workspace is the person's current capture workspace (one setting for all their devices).
        const st = await supabase.from('momo_capture_settings').select('organization_id').eq('user_id', dev.data.user_id).maybeSingle();
        if (st.error || !st.data) throw new MomoCaptureError('Capture is temporarily unavailable', 503);
        void supabase.from('momo_capture_devices').update({ last_seen_at: new Date().toISOString() }).eq('id', dev.data.id).then(() => undefined, () => undefined);
        return { userId: dev.data.user_id, orgId: st.data.organization_id, deviceId: dev.data.id };
    }
    const { data, error } = await supabase.from('momo_capture_settings').select('user_id, organization_id').eq('token_hash', hash).maybeSingle();
    if (error) throw new MomoCaptureError('Capture is temporarily unavailable', 503);
    return data ? { userId: data.user_id, orgId: data.organization_id, deviceId: null } : null;
}

/**
 * The Lenco-synced wallet entry this message describes, if there is one. Moves between the organisation's own wallets and
 * savings pots (an ADJUSTMENT with no external reference) never left Lenco, so no operator message can be about them: a
 * withdrawal of the same amount minutes after moving money out of savings is a different transaction.
 */
export async function findLencoTwin(orgId: string, p: ParsedMomoMessage, occurredAt: string): Promise<string | null> {
    const t = new Date(occurredAt).getTime();
    const { data } = await supabase.from('cashbook_entries').select('id')
        .eq('organization_id', orgId).eq('account_type', 'MONEYWISE_WALLET')
        .or('entry_type.neq.ADJUSTMENT,external_reference.not.is.null')
        .eq(p.direction === 'IN' ? 'debit' : 'credit', p.amount)
        .gte('created_at', new Date(t - LENCO_MATCH_WINDOW_MS).toISOString())
        .lte('created_at', new Date(t + LENCO_MATCH_WINDOW_MS).toISOString())
        .limit(1);
    if (data?.[0]) return data[0].id;
    // The other side of a transfer the person already pointed out: it was written into the receiving account then, so
    // booking this message as well would count the money twice.
    const { data: made } = await supabase.from('cashbook_entries').select('id')
        .eq('organization_id', orgId).like('external_reference', 'XFER-CP-%')
        .eq(p.direction === 'IN' ? 'debit' : 'credit', p.amount)
        .gte('created_at', new Date(t - LENCO_MATCH_WINDOW_MS).toISOString())
        .lte('created_at', new Date(t + LENCO_MATCH_WINDOW_MS).toISOString())
        .limit(1);
    return made?.[0]?.id ?? null;
}

export interface IngestInput {
    userId: string; orgId: string; source: unknown; text: unknown; sender?: unknown; occurredAt?: unknown; deviceId?: string | null;
}

/**
 * What the iPhone keeps (MomoCaptureStore.looksLikeMoneyMessage): an amount AND something only an operator or bank
 * writes. The phone ships the same defaults; these override them, so a new bank's wording is a deploy here, not an app
 * release. Patterns are ICU regexes (NSRegularExpression). Anything not matched never leaves the phone.
 */
export const DEVICE_RULES = {
    version: 2,
    amount: String.raw`(?i)(?:\b(?:ZMW|ZK)\s?\d|(?<![A-Za-z0-9])K\s?\d|\b(?:amount|amt)\s*[:.]?\s*(?:ZMW|ZK|K)?\s?\d)`,
    money: String.raw`(?i)(?:\b(?:ZMW|ZK)\b|\b(?:airtel|mtn|momo|zamtel|kwacha|zanaco|fnb|absa|stanbic|indo\s?zambia|izb|atlas\s?mara|ecobank|uba|lenco|natsave|investrust|first\s?capital|access\s?bank|bank)\b|\b(?:tid|txn|transaction\s?id|trans\.?\s?id|financial\s?transaction|ref(?:erence)?\s?(?:no)?\s?[:#.])|\b(?:bal|balance|avail(?:able)?\s?bal))`,
    // Filtering is ON: only money messages leave the phone, as the onboarding screen promises. The "allow" rule lets just
    // the in-app test message through (same as the phone's built-in default). Sending it explicitly also replaces the
    // old let-everything-through rule that iPhones stored while capture was being validated.
    allow: String.raw`(?i)^\s*MoneyWise test`,
    captureAll: false,
};

const workspaceNames = new Map<string, { name: string | null; at: number }>();
/** The organisation's display name, cached for a few minutes (asked on every captured message). */
export async function workspaceName(orgId: string): Promise<string | null> {
    const hit = workspaceNames.get(orgId);
    if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.name;
    const { data } = await supabase.from('organizations').select('name').eq('id', orgId).maybeSingle();
    const name = (data?.name as string | undefined) ?? null;
    workspaceNames.set(orgId, { name, at: Date.now() });
    return name;
}

export async function ingest(input: IngestInput) {
    const source = SOURCES.includes(input.source as CaptureSource) ? (input.source as CaptureSource) : null;
    if (!source) throw new MomoCaptureError('Unknown capture source');
    // Postgres rejects a NUL character, which would fail the same message on every retry.
    const text = typeof input.text === 'string' ? input.text.replace(/\u0000/g, '').trim() : '';
    if (!text) throw new MomoCaptureError('Message text is required');
    const sender = typeof input.sender === 'string' ? input.sender.slice(0, 60) : null;
    // The time printed in the message is when the money moved; the phone's time is only when it passed the message on.
    const stated = messageTime(text);
    const when = stated ? new Date(stated) : typeof input.occurredAt === 'string' || typeof input.occurredAt === 'number' ? new Date(input.occurredAt) : new Date();
    // A device clock can be off; anything implausible is stamped with the time it reached us.
    const occurredAt = (Number.isNaN(when.getTime()) || when.getTime() > Date.now() + 10 * 60 * 1000 || when.getTime() < Date.now() - 400 * 24 * 3600 * 1000)
        ? new Date().toISOString() : when.toISOString();

    // A confirmation from an ordinary phone number is a scam, not a transaction (see isPersonalNumber). Checked here as
    // well as on the phone, so older app versions are covered too.
    if (isPersonalNumber(sender)) {
        await logIgnored(input.deviceId ?? null, input.userId, input.orgId, source, text, sender, 'Sent from a personal phone number, not a mobile money provider or bank — possibly a scam');
        return { accepted: false as const, reason: 'PERSONAL_NUMBER' as const };
    }

    const rules = parseMomoMessage(text, sender);
    // The rules turned it away. If it still looks like a payment (aiFallback.paymentLikeness), a model gets a second look, automatically; what it says is checked in
    // aiFallback.ts and an accepted reading only ever waits for confirmation (it is never booked on arrival).
    let aiVerdict: AiVerdict | null = null;
    if (!rules && !parseBalanceMessage(text, sender) && withinAiBudget(input.userId)) {
        aiVerdict = await aiSecondOpinion(text, sender);
    }
    const parsed = rules ?? (aiVerdict?.accepted ? aiVerdict.parsed : null);
    const readByAi = !rules && !!parsed;
    await supabase.from('momo_capture_settings')
        .update({ last_capture_at: new Date().toISOString(), last_capture_source: source }).eq('user_id', input.userId);
    // A message that doesn't name its provider is filed under the one this phone number is on.
    const fallbackProvider = async (found: MomoProvider): Promise<MomoProvider> =>
        found !== 'OTHER' ? found : (((await settingsRow(input.userId, input.orgId)).default_provider as MomoProvider | null) ?? 'OTHER');
    // A bank's message never takes the phone's mobile money provider: it waits for (or finds) the bank account instead.
    if (parsed && !parsed.institution) parsed.provider = await fallbackProvider(parsed.provider);
    if (!parsed) {
        // Not a transaction. A balance enquiry reply is compared with the ledger and offers a one-tap adjustment, but
        // is never booked by itself: an account's balance only moves when the person records something.
        const reading = parseBalanceOnly(text, sender);
        const bal = parseBalanceMessage(text, sender);
        if (bal) {
            const balanceCheck = await recordBalanceCheck(input.deviceId ?? null, input.userId, input.orgId, source, text, await fallbackProvider(bal.provider), bal.balance, occurredAt);
            if ('duplicate' in balanceCheck) await logIgnored(input.deviceId ?? null, input.userId, input.orgId, source, text, sender, 'Balance reading already captured (same figure within a few minutes)');
            return { accepted: true as const, balanceCheck };
        }
        await logIgnored(input.deviceId ?? null, input.userId, input.orgId, source, text, sender, aiVerdict && !aiVerdict.accepted ? aiVerdict.reason : undefined);
        return { accepted: false as const, reason: reading ? 'BALANCE_ONLY' as const : 'NOT_A_TRANSACTION' as const };
    }

    // Already in the ledger: through Lenco, or because a screenshot of this same confirmation was approved first.
    const twin = await findLencoTwin(input.orgId, parsed, occurredAt)
        ?? await findBookedCaptureEntry(input.orgId, dedupeKey(parsed, text));
    // A message with no transaction id is recognised by its wording. The same wording within a few minutes is the
    // same message arriving twice (SMS and its notification); hours or days apart it is another transaction of the
    // same amount from the same person, which must not be thrown away as a duplicate.
    let key = dedupeKey(parsed, text);
    if (!parsed.reference) {
        const t = new Date(occurredAt).getTime();
        const { data: near } = await supabase.from('momo_captures').select('id')
            .eq('organization_id', input.orgId).like('dedupe_key', `${key}%`)
            .gte('occurred_at', new Date(t - SAME_MESSAGE_WINDOW_MS).toISOString())
            .lte('occurred_at', new Date(t + SAME_MESSAGE_WINDOW_MS).toISOString()).limit(1);
        if (near?.length) { await logIgnored(input.deviceId ?? null, input.userId, input.orgId, source, text, sender, 'Already captured — the same message arrived again (from this or another phone)'); return { accepted: true as const, duplicate: true }; }
        key = `${key}:${Math.floor(t / 60000)}`;
    }
    // One payment can arrive as two differently worded messages (a wallet debit and a "you sent" receipt). The same
    // transaction id, direction and amount is the same movement, whichever provider each was read as.
    if (parsed.reference) {
        const { data: same } = await supabase.from('momo_captures').select('id').eq('organization_id', input.orgId)
            .eq('provider_reference', parsed.reference).eq('direction', parsed.direction).eq('amount', parsed.amount).limit(1);
        if (same?.length) {
            await logIgnored(input.deviceId ?? null, input.userId, input.orgId, source, text, sender, 'Already captured — the same message arrived again (from this or another phone)');
            return { accepted: true as const, duplicate: true };
        }
    }
    const insert = (dedupe_key: string) => supabase.from('momo_captures').insert({
        organization_id: input.orgId, user_id: input.userId, device_id: input.deviceId ?? null, source, provider: parsed.provider, sender,
        raw_text: text.slice(0, 1200), direction: parsed.direction, amount: parsed.amount, fee: parsed.fee,
        balance_after: parsed.balanceAfter, counterparty: parsed.counterparty, provider_reference: parsed.reference,
        occurred_at: occurredAt, dedupe_key, ...(readByAi ? { read_by: 'AI' } : {}),
        status: twin ? 'MATCHED' : 'PENDING', matched_entry_id: twin,
    }).select('*').single();
    let { data: row, error } = await insert(key);
    if (error?.code === '23505' && parsed.reference) {
        // The same transaction id going the other way is a second movement, not a repeat: a reversal quotes the id
        // of the payment it undoes, and a transfer between two of your own lines shows the id on both sides.
        const { data: existing } = await supabase.from('momo_captures').select('direction')
            .eq('organization_id', input.orgId).eq('dedupe_key', key).limit(1);
        if (existing?.length && existing[0].direction !== parsed.direction) ({ data: row, error } = await insert(`${key}:${parsed.direction}`));
    }
    if (error || !row) {
        if (error?.code === '23505') { await logIgnored(input.deviceId ?? null, input.userId, input.orgId, source, text, sender, 'Already captured — the same message arrived again (from this or another phone)'); return { accepted: true as const, duplicate: true }; }
        throw new MomoCaptureError(`Could not save the message: ${error?.message}`, 500);
    }

    // A bank's message waits for the person: few banks' real wording has been seen yet, so nothing read from one reaches an
    // account until they confirm it. Mobile money books on arrival as before.
    if (!twin && !readByAi && !parsed.institution) {
        const settings = await settingsRow(input.userId, input.orgId);
        // Every captured movement goes into its provider's account the moment it arrives, so the account always shows
        // everything that happened. With auto-record ON the category is chosen as before (learnt, then suggested); with
        // it OFF the movement sits in Suspense until the person classifies it. Only a message whose account can't be
        // told (no provider named, no default set) stays waiting, because nothing can be booked without an account.
        try {
            // A payment into Lenco is never categorised by guesswork: it is very often a deposit into their own wallet, and a
            // guessed category would then stand in the way of joining the two.
            // A cash withdrawal with auto-record on is cash moving into their own Cash account, never spending, so it is
            // booked as that move rather than given a guessed category. With auto-record off it waits like any other.
            const autoBook = settings.auto_post && !isLencoCollectionMessage(text);
            // Automatic classifying files only what this person has chosen the same way several times running. Everything else
            // still lands in the account, with a suggestion waiting for one tap.
            const learnt = autoBook && !parsed.withdrawal ? await forArrival(input.userId, input.orgId, row).catch((e: any) => { console.error('[MoMo capture] prediction failed:', e?.message); return null; }) : null;
            const best = learnt?.autoFile ? learnt.suggestion.best : null;
            const filed = best?.kind === 'PASS_THROUGH' ? await ensurePassThroughAccount(input.orgId) : best?.kind === 'ACCOUNT' ? best.accountId : null;
            const how = !autoBook ? { suspense: true } : parsed.withdrawal ? { transferWalletId: (await ensureCashWallet(input.orgId)).id }
                : filed ? { accountId: filed } : learnt?.ready ? { suspense: true } : {};
            const capture = await post(input.userId, input.orgId, row.id, how, { autoPosted: true });
            if (filed && capture.entry?.entryId) await recordFiled(input.userId, input.orgId, row.id, capture.entry.entryId, filed, learnt!.suggestion.reason);
            // A payment that is really a deposit into one of their own wallets is joined to it, not left as spending.
            await autoLinkCapture(input.orgId, row.id);
            // Or it is the other side of a bank message that is waiting: money moved between their bank and this wallet.
            await pairBankTransfer(input.userId, input.orgId, row.id);
            return { accepted: true as const, capture };
        }
        catch (e: any) { console.error('[MoMo capture] booking on arrival failed, left waiting:', e.message); }
    }
    // The exception to waiting: the mobile money side of the same transfer is already recorded, so two messages agree.
    if (!twin && !readByAi && parsed.institution && await pairBankTransfer(input.userId, input.orgId, row.id)) {
        const { data: booked } = await supabase.from('momo_captures').select('*').eq('id', row.id).single();
        return { accepted: true as const, capture: booked ?? row };
    }
    // The message is saved. Nothing after this may fail the request: the phone would retry, be told "duplicate",
    // and never show its prompt.
    try { await mirrorMomoCapture(row); } catch (e: any) { console.error('[MoMo capture] mirror failed:', e?.message); }
    return { accepted: true as const, capture: row };
}

const legOf = (c: any): MessageLeg => ({ direction: c.direction, amount: c.amount, at: Date.parse(c.occurred_at), text: String(c.raw_text ?? '') });
const bankOf = (c: any): string | null => (c.provider === 'OTHER' && c.read_by !== 'AI' ? institutionOf(String(c.raw_text ?? ''), c.sender) : null);

/**
 * Money moved between the person's bank and their mobile money arrives as two messages ("paid from Acc.." and "You have
 * received"). When the two match (isBankWalletPair) and there is only one possible partner, the waiting bank side is
 * recorded in the bank account and the two are joined as a transfer, so neither counts as income or spending. A mobile
 * money side the person has already given a category is left as they filed it. Works whichever message arrives first.
 */
export async function pairBankTransfer(userId: string, orgId: string, captureId: string): Promise<boolean> {
    try {
        const { data: c } = await supabase.from('momo_captures').select('*').eq('id', captureId).eq('organization_id', orgId).maybeSingle();
        const self = c as any;
        if (!self) return false;
        const isBank = !!bankOf(self);
        if (isBank ? self.status !== 'PENDING' : self.status !== 'POSTED' || self.provider === 'OTHER') return false;
        const at = Date.parse(self.occurred_at);
        const { data: others } = await supabase.from('momo_captures').select('*')
            .eq('organization_id', orgId).eq('user_id', userId).eq('amount', self.amount)
            .eq('direction', self.direction === 'IN' ? 'OUT' : 'IN').eq('status', isBank ? 'POSTED' : 'PENDING')
            .gte('occurred_at', new Date(at - AUTO_WINDOW_MS).toISOString()).lte('occurred_at', new Date(at + AUTO_WINDOW_MS).toISOString()).limit(10);
        const matches = (others ?? []).filter((o: any) => (isBank ? o.provider !== 'OTHER' : !!bankOf(o))
            && isBankWalletPair(legOf(isBank ? self : o), legOf(isBank ? o : self)));
        if (matches.length !== 1) return false;
        const bank = isBank ? self : matches[0], wallet = isBank ? matches[0] : self;
        // Cash taken out or paid in at an agent is cash, not a move between bank and wallet.
        if (!wallet.cashbook_entry_id || isCashWithdrawal(wallet.raw_text, wallet.direction)) return false;
        if (!pickBankWallet(await listExternalWallets(orgId), bankOf(bank))) return false;
        const { data: entry } = await supabase.from('cashbook_entries').select('account_id, accounts(code)').eq('id', wallet.cashbook_entry_id).eq('organization_id', orgId).maybeSingle();
        if (!entry || ((entry as any).account_id && (entry as any).accounts?.code !== 'QB-SUSPENSE')) return false;
        if (await transferOf(wallet.cashbook_entry_id)) return false;

        const booked = await post(userId, orgId, bank.id, { suspense: true }, { autoPosted: true });
        const bankEntry = booked.entry.entryId as string;
        const [out, into] = bank.direction === 'OUT' ? [bankEntry, wallet.cashbook_entry_id] : [wallet.cashbook_entry_id, bankEntry];
        await linkTransfer(orgId, out, into, { mode: 'AUTO' });
        return true;
    } catch (e: any) {
        console.error('[MoMo capture] pairing a bank transfer failed:', e?.message);
        return false;
    }
}

export async function list(userId: string, orgId: string, status?: unknown) {
    let q = supabase.from('momo_captures').select('*').eq('user_id', userId).eq('organization_id', orgId)
        .order('occurred_at', { ascending: false }).limit(100);
    if (typeof status === 'string' && ['PENDING', 'POSTED', 'MATCHED', 'DISMISSED'].includes(status)) q = q.eq('status', status);
    const { data, error } = await q;
    if (error) throw new MomoCaptureError(error.message, 500);
    const rows = data ?? [];
    // Cash taken out at an agent or ATM: the app offers it as a move into their Cash account and asks what the cash was for.
    for (const r of rows as any[]) r.is_withdrawal = isCashWithdrawal(r.raw_text, r.direction);
    // Waiting ones the app couldn't place when they arrived (no provider named) get another look with today's rules
    // (Airtel's transaction ID is now recognised), so they book into the right account. Nothing is booked here.
    for (const r of rows as any[]) {
        if (r.status !== 'PENDING' || r.provider !== 'OTHER') continue;
        const now = detectProvider(String(r.raw_text ?? ''), r.sender);
        if (now === 'OTHER') continue;
        r.provider = now;
        await supabase.from('momo_captures').update({ provider: now, updated_at: new Date().toISOString() }).eq('id', r.id).eq('provider', 'OTHER');
    }
    // Which of the person's accounts each waiting one will book into (the one chosen for it, else its provider's), so the
    // app can show it under that account and mark the account as having transactions to classify. Nothing is created.
    if ((rows as any[]).some((r) => r.status === 'PENDING')) {
        const wallets = await listExternalWallets(orgId).catch(() => []);
        for (const r of rows as any[]) {
            if (r.status !== 'PENDING') continue;
            r.wallet_id = r.external_wallet_id ?? (r.provider !== 'OTHER' ? pickProviderWallet(wallets, r.provider) : pickBankWallet(wallets, institutionOf(String(r.raw_text ?? ''), r.sender)))?.id ?? null;
        }
    }
    // Waiting ones get a suggested category, so confirming them can be one tap (or none) plus Next.
    if (status !== 'PENDING' || rows.length === 0) return rows;
    const s = await categorySuggestions(userId, orgId).catch((e) => {
        console.warn('[MoMo capture] suggestions failed:', e?.message);
        return null;
    });
    if (!s) return rows;
    const withSuggestion: any[] = rows.map((r: any) => ({
        ...r,
        suggested_account_id: (() => { const k = contactKey(r.direction, r.counterparty); return k ? s.byContact.get(k) ?? null : null; })(),
        ranked_account_ids: s.ranked[r.direction as 'IN' | 'OUT'] ?? [],
    }));
    // Nobody to learn from (a new contact): fall back to the workspace's own categoriser (memory, rules, then AI), the same one
    // that categorises manual entries, so the category is already picked and confirming is one tap. The newest few only, to keep this quick.
    // The person's own patterns first (person, amount, timing), then known merchants, then the AI: see services/prediction.
    const predicted = withSuggestion.some((r) => r.status === 'PENDING')
        ? await predictedFor(userId, orgId).then((l) => new Map(l.map((x) => [x.captureId, x]))).catch((e: any) => { console.error('[MoMo capture] predictions failed:', e?.message); return null; }) : null;
    for (const r of withSuggestion) {
        const p = r.status === 'PENDING' ? predicted?.get(r.id) : undefined;
        if (!p) continue;
        r.suggestion = p;
        r.suggested_account_id = p.best?.kind === 'ACCOUNT' ? p.best.accountId : null;
    }
    const unsuggested = withSuggestion.filter((r) => !r.suggested_account_id && !r.suggestion).slice(0, 8);
    await Promise.all(unsuggested.map(async (r) => {
        try {
            const pick = await suggestCategory(orgId, r.direction === 'IN' ? 'IN' : 'OUT', describe({ ...r, counterparty: r.counterparty } as ParsedMomoMessage), Number(r.amount));
            if (pick?.account?.id) r.suggested_account_id = pick.account.id;
        } catch { /* leave it for the person to pick */ }
    }));
    return withSuggestion;
}

/**
 * Who a transaction was with, as a stable key: the phone number when the message has one (names are spelt and
 * truncated differently from one message to the next), else the name. Null when there is nothing to go on.
 */
// Not the SMS sender: that is the operator ("MoMo", "Airtel"), never the other party.
export function contactKey(direction: string, counterparty: string | null | undefined): string | null {
    const text = counterparty || '';
    const digits = (text.match(/\+?\d[\d ]{6,}/)?.[0] || '').replace(/\D/g, '');
    if (digits.length >= 9) return `${direction}|tel:${digits.slice(-9)}`;
    const name = text.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
    if (name.length >= 3) return `${direction}|name:${name}`;
    return null;
}

/**
 * Auto-categorise the waiting captures (see autoCategorize.ts): a proposal only, nothing is booked. The person's own
 * past choice with each contact first; the rest go to the categoriser once per contact, most frequent contacts first,
 * within a time budget so the request always finishes.
 */
export async function autoCategorize(userId: string, orgId: string): Promise<AutoPlan> {
    const started = Date.now();
    const { data, error } = await supabase.from('momo_captures').select('id, direction, counterparty, amount, status, provider, fee, balance_after, occurred_at, raw_text')
        .eq('user_id', userId).eq('organization_id', orgId).in('status', ['PENDING', 'MATCHED'])
        .order('occurred_at', { ascending: false }).limit(1000);
    if (error) throw new MomoCaptureError(error.message, 500);
    const rows = (data ?? []) as any[];
    const captures: AutoCapture[] = rows.map((r) => ({ ...r, contactKey: contactKey(r.direction, r.counterparty) }));
    const [suggestions, chartRes] = await Promise.all([
        categorySuggestions(userId, orgId).catch(() => ({ byContact: new Map<string, string>(), ranked: { IN: [], OUT: [] } })),
        supabase.from('accounts').select('id, name, type, is_active').eq('organization_id', orgId).in('type', ['INCOME', 'EXPENSE']),
    ]);
    const chart = (chartRes.data ?? []) as AutoAccount[];
    const aiPicks = new Map<string, { accountId: string; confidence: number } | null>();
    const lookups = needsLookup(captures, suggestions.byContact, chart).slice(0, MAX_AI_LOOKUPS);
    const byId = new Map(rows.map((r) => [r.id, r]));
    // A few at a time; stop starting new ones after 25 seconds (the request may run for 45).
    for (let i = 0; i < lookups.length && Date.now() - started < 25_000; i += 6) {
        await Promise.all(lookups.slice(i, i + 6).map(async (c) => {
            const r = byId.get(c.id);
            const key = c.contactKey ?? `capture:${c.id}`;
            try {
                const pick = await suggestCategory(orgId, r.direction === 'IN' ? 'IN' : 'OUT', describe(r as ParsedMomoMessage), Number(r.amount), BUSINESS_CATEGORY_CONFIDENCE);
                aiPicks.set(key, pick?.account?.id ? { accountId: pick.account.id, confidence: Number(pick.confidence) || 0 } : null);
            } catch { aiPicks.set(key, null); }
        }));
    }
    return planAutoCategorize(captures, suggestions.byContact, aiPicks, chart);
}

/**
 * Learnt from the person's own booked captures: the category last used with each contact, and the categories they
 * use most, per direction (to order the chips). Only choices that reached the ledger count.
 */
export async function categorySuggestions(userId: string, orgId: string) {
    const { data: booked, error } = await supabase.from('momo_captures')
        .select('direction, counterparty, cashbook_entry_id, occurred_at')
        .eq('user_id', userId).eq('organization_id', orgId).eq('status', 'POSTED').not('cashbook_entry_id', 'is', null)
        .order('occurred_at', { ascending: false }).limit(400);
    if (error) throw new Error(error.message);
    const ids = (booked ?? []).map((b: any) => b.cashbook_entry_id as string);
    const accountOf = new Map<string, string>();
    for (let i = 0; i < ids.length; i += 200) {
        const { data: entries } = await supabase.from('cashbook_entries').select('id, account_id')
            .eq('organization_id', orgId).in('id', ids.slice(i, i + 200)).not('account_id', 'is', null).neq('entry_type', 'ADJUSTMENT');
        for (const e of entries ?? []) accountOf.set((e as any).id, (e as any).account_id);
    }
    // Most-used categories come from everything in the books, not just mobile money: someone new to capture still gets
    // their usual categories first. Last 120 days, so habits that changed fade out.
    const { data: ledger } = await supabase.from('cashbook_entries').select('entry_type, account_id')
        .eq('organization_id', orgId).not('account_id', 'is', null).in('entry_type', ['INFLOW', 'EXPENSE', 'DISBURSEMENT'])
        .gte('date', new Date(Date.now() - 120 * 86400_000).toISOString().slice(0, 10))
        .order('date', { ascending: false }).limit(1000);
    return buildSuggestions(
        (booked ?? []).map((b: any) => ({ ...b, account_id: accountOf.get(b.cashbook_entry_id) ?? null })),
        (ledger ?? []).map((e: any) => ({ direction: e.entry_type === 'INFLOW' ? 'IN' : 'OUT', account_id: e.account_id })),
    );
}

/**
 * Pure part of categorySuggestions. `history` (booked captures, newest first) gives the category last used with each
 * contact; the ranking counts `ledger` (every categorised entry) when given, else `history`.
 */
export function buildSuggestions(
    history: { direction: string; counterparty: string | null; account_id: string | null }[],
    ledger?: { direction: string; account_id: string | null }[],
) {
    const byContact = new Map<string, string>();
    const counts: Record<'IN' | 'OUT', Map<string, number>> = { IN: new Map(), OUT: new Map() };
    const count = (direction: string, accountId: string) => {
        if (direction === 'IN' || direction === 'OUT') counts[direction].set(accountId, (counts[direction].get(accountId) ?? 0) + 1);
    };
    for (const h of history) {
        if (!h.account_id || (h.direction !== 'IN' && h.direction !== 'OUT')) continue;
        const key = contactKey(h.direction, h.counterparty);
        if (key && !byContact.has(key)) byContact.set(key, h.account_id);   // newest wins
        if (!ledger) count(h.direction, h.account_id);
    }
    for (const e of ledger ?? []) if (e.account_id) count(e.direction, e.account_id);
    const top = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id]) => id);
    return { byContact, ranked: { IN: top(counts.IN), OUT: top(counts.OUT) } };
}

/**
 * What each mobile money account holds in MoneyWise: the booked ledger balance of its provider account, and nothing
 * else. A balance only moves when the person records a transaction (or taps "Adjust" on a balance check) — never from
 * a message alone, whether it is still waiting for review, dismissed, or just states a balance. Providers with no
 * account yet are left out rather than shown as zero.
 */
export async function balances(_userId: string, orgId: string) {
    const wallets = await listExternalWallets(orgId);
    const out: { provider: MomoProvider; name: string; balance: number; asOf: string }[] = [];
    for (const [provider, name] of Object.entries(PROVIDER_WALLET) as [MomoProvider, string][]) {
        const wallet = pickProviderWallet(wallets, provider);
        if (!wallet) continue;
        const balance = await cashbookService.getCurrentBalance(orgId, wallet.id);
        out.push({ provider, name: wallet.name, balance: Math.round(Number(balance) * 100) / 100, asOf: new Date().toISOString() });
    }
    return out;
}

/** Every capture with where it ended up in the ledger (account, category, status) — for the web review page. */
export async function listWithEntries(userId: string, orgId: string, status?: unknown) {
    const rows = await list(userId, orgId, status);
    const ids = rows.map((r: any) => r.cashbook_entry_id).filter(Boolean);
    const entries = new Map<string, any>();
    if (ids.length) {
        const { data } = await supabase.from('cashbook_entries').select('id, reference_number, status, account_id, account_type, date, description').in('id', ids);
        const accountIds = [...new Set((data ?? []).map((e: any) => e.account_id).filter(Boolean))];
        const accounts = new Map<string, any>();
        if (accountIds.length) {
            const { data: acc } = await supabase.from('accounts').select('id, code, name').in('id', accountIds);
            (acc ?? []).forEach((a: any) => accounts.set(a.id, a));
        }
        const walletIds = [...new Set((data ?? []).map((e: any) => e.account_type).filter(Boolean))];
        const wallets = new Map<string, string>();
        if (walletIds.length) {
            const { data: w } = await supabase.from('external_wallets').select('id, name').in('id', walletIds);
            (w ?? []).forEach((x: any) => wallets.set(x.id, x.name));
        }
        (data ?? []).forEach((e: any) => entries.set(e.id, {
            reference_number: e.reference_number, status: e.status, date: e.date,
            category: e.account_id ? accounts.get(e.account_id) ?? null : null,
            account: wallets.get(e.account_type) ?? null,
        }));
    }
    return rows.map((r: any) => ({ ...r, entry: r.cashbook_entry_id ? entries.get(r.cashbook_entry_id) ?? null : null }));
}

const IGNORED_KEEP_DAYS = 30;

/** Remembers a message the parser ignored, and why. Never allowed to break ingest. */
async function logIgnored(deviceId: string | null, userId: string, orgId: string, source: CaptureSource, text: string, sender: string | null, reason?: string) {
    try {
        const d = diagnoseMessage(text, sender);
        const sensitive = d.kind === 'IGNORED' && d.sensitive;
        await supabase.from('momo_ignored_messages').insert({
            organization_id: orgId, user_id: userId, device_id: deviceId, source, reason: reason ?? (d.kind === 'IGNORED' ? d.reason : 'Not booked'),
            raw_text: sensitive ? '[hidden: looks like a one-time code]' : text.slice(0, 300),
        });
        await supabase.from('momo_ignored_messages').delete().eq('user_id', userId)
            .lt('created_at', new Date(Date.now() - IGNORED_KEEP_DAYS * 24 * 3600 * 1000).toISOString());
    } catch (e: any) { console.error('[MoMo capture] could not log ignored message:', e?.message); }
}

/** Every message the phone sent that wasn't booked, across all of the person's workspaces (each tagged with its own). */
export async function listIgnored(userId: string, orgId: string) {
    const { data, error } = await supabase.from('momo_ignored_messages').select('*')
        .eq('user_id', userId).order('created_at', { ascending: false }).limit(100);
    if (error) throw new MomoCaptureError(error.message, 500);
    const rows = data ?? [];
    const names = new Map<string, string | null>();
    for (const id of new Set(rows.map((r: any) => r.organization_id as string))) names.set(id, await workspaceName(id));
    return rows.map((r: any) => ({ ...r, workspace: names.get(r.organization_id) ?? null, elsewhere: r.organization_id !== orgId }));
}

/** Dry run for the web tester: how a pasted message would be read, nothing saved. */
export function testParse(text: unknown) {
    const t = typeof text === 'string' ? text : '';
    if (!t.trim()) throw new MomoCaptureError('Paste a message to test');
    return diagnoseMessage(t, null);
}


/**
 * When the other side of an entry is another of the organisation's own wallets' accounts, that is a transfer: that wallet
 * has to move too, not just the books.
 */
async function transferWalletFor(orgId: string, accountId: string | null | undefined, from: { id: string }) {
    if (!accountId) return null;
    for (const w of await listExternalWallets(orgId)) {
        if (w.id === from.id) continue;
        if ((await findWalletAssetAccountId(orgId, w as any)) === accountId) return w;
    }
    return null;
}

async function walletFor(orgId: string, provider: MomoProvider, destination: string) {
    if (destination === 'CASH') return ensureCashWallet(orgId);
    // Zambia has three mobile money services (MTN, Airtel, Zamtel). A message we can't place is never given a made-up
    // "Mobile Money" account: the person chooses which of their accounts it went through.
    if (provider === 'OTHER') throw new MomoCaptureError('We couldn’t tell which account this was. Choose the account the money went through.', 400);
    const name = PROVIDER_WALLET[provider];
    const existing = pickProviderWallet(await listExternalWallets(orgId), provider);
    if (existing) return existing;
    const { data, error } = await supabase.from('external_wallets')
        .insert({ organization_id: orgId, name, provider_type: 'MOBILE_MONEY', provider_name: name })
        .select('id, name, provider_type, provider_name').single();
    if (data) { await ensureWalletAssetAccount(orgId, data as any); return data; }
    // Lost a race with a concurrent capture creating the same account.
    const again = pickProviderWallet(await listExternalWallets(orgId), provider);
    if (again) return again;
    throw new MomoCaptureError(`Could not create the ${name} account: ${error?.message}`, 500);
}

/**
 * The ledger account one of the plain choices (captureKinds) books to; the choice is the whole classification.
 * Salary / Gift / Savings / Investment: the person's own matching account, set up once if they have none.
 * Expense / Other income: a category of that kind that is known to fit (one the app already picked for it, the one used
 * last time with this contact, or the categoriser when it is sure), else a general one ("General Expenses",
 * "Other Income"), so it is never left uncategorised. Loans: the debts account for that tag.
 */
async function accountForKind(orgId: string, kind: CaptureKind, chosen: string | null, ctx: { userId: string; counterparty: string | null; text: string; amount: number; typedNote: boolean }): Promise<string> {
    const def = KIND[kind];
    if (def.debtTag) {
        try { return await accountForTag(orgId, def.debtTag); } catch (e: any) { throw new MomoCaptureError(e.message, e.httpStatus ?? 400); }
    }
    const { data } = await supabase.from('accounts').select('id, name, type, is_active').eq('organization_id', orgId);
    const chart = (data ?? []) as { id: string; name: string; type: string; is_active: boolean | null }[];
    if (def.category) {
        const dir = def.direction;
        const fits = (id: string | null | undefined) => !!id && chart.some((a) => a.id === id && a.is_active !== false && kindForAccount(a, dir) === kind);
        if (fits(chosen)) return chosen!;
        const key = ctx.typedNote ? null : contactKey(dir, ctx.counterparty);
        if (key) {
            const last = (await categorySuggestions(ctx.userId, orgId).catch(() => null))?.byContact.get(key);
            if (fits(last)) return last!;
        }
        const pick = await suggestCategory(orgId, dir, ctx.text, ctx.amount, 0.7).catch(() => null);
        if (fits(pick?.account?.id)) return pick!.account.id;
    }
    const found = ownAccountFor(kind, chart);
    if (found) return found.id;
    const own = (def.own ?? def.general)!;
    const { data: byCode } = await supabase.from('accounts').select('id').eq('organization_id', orgId).eq('code', own.code).maybeSingle();
    if (byCode) return byCode.id;
    const { data: made, error } = await supabase.from('accounts')
        .insert({ organization_id: orgId, code: own.code, name: own.name, type: own.type, subtype: own.type === 'INCOME' ? 'Revenue' : 'Expense', is_active: true, description: 'Set up when a transaction was confirmed' })
        .select('id').single();
    if (made) return made.id;
    const { data: again } = await supabase.from('accounts').select('id').eq('organization_id', orgId).eq('code', own.code).maybeSingle();
    if (again) return again.id;
    throw new MomoCaptureError(`Could not set up the ${own.name} account: ${error?.message}`, 500);
}

/** Who a loan was with: a name given, else the name in the message, else its number, else "Unnamed contact". */
function loanCounterparty(typed: unknown, counterparty: string | null | undefined): string {
    const t = typeof typed === 'string' ? typed.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    if (t.length >= 2) return t;
    const raw = String(counterparty ?? '');
    const name = raw.replace(/\+?\d[\d ]{5,}/g, '').replace(/\s+/g, ' ').trim();
    if (name.length >= 2) return name.slice(0, 80);
    const number = raw.match(/\+?\d{5,13}/)?.[0];
    return number ?? 'Unnamed contact';
}

/**
 * Books a capture. The PENDING → POSTED flip happens first and conditionally, so two taps (or a tap racing auto-post)
 * can't book it twice; a failed booking puts it back to PENDING.
 */
export async function post(userId: string, orgId: string, id: string, overrides: { direction?: unknown; amount?: unknown; accountId?: unknown; description?: unknown; walletId?: unknown; date?: unknown; fee?: unknown; feeAccountId?: unknown; feeWalletId?: unknown; kind?: unknown; counterpartyName?: unknown; suspense?: boolean; transferWalletId?: unknown; passThrough?: unknown } = {}, mirror: { autoPosted?: boolean } = {}) {
    const { data: claimed } = await supabase.from('momo_captures').update({ status: 'POSTED', updated_at: new Date().toISOString() })
        .eq('id', id).eq('user_id', userId).eq('organization_id', orgId).in('status', ['PENDING', 'MATCHED']).select('*').maybeSingle();
    if (!claimed) throw new MomoCaptureError('This message was already handled or no longer exists', 409);
    // The row comes back already flipped to POSTED, so what it was before has to be worked out: a failed booking
    // must put it back in the review list, not leave it looking recorded with nothing in the ledger.
    const previousStatus = claimed.matched_entry_id ? 'MATCHED' : 'PENDING';

    try {
        // Held for someone else and paid on: neither income nor spending.
        if (overrides.passThrough === true) overrides = { ...overrides, kind: undefined, transferWalletId: undefined, accountId: await ensurePassThroughAccount(orgId) };
        const settings = await settingsRow(userId, orgId);
        // The account it lands in: the one chosen in the review, else the one saved on the capture, else its provider's default.
        // A message from a bank goes to the person's account for that bank when they have exactly one.
        const bankWalletId = !overrides.walletId && !claimed.external_wallet_id && claimed.provider === 'OTHER'
            ? pickBankWallet(await listExternalWallets(orgId), institutionOf(String(claimed.raw_text ?? ''), claimed.sender))?.id ?? null : null;
        const chosenWalletId = typeof overrides.walletId === 'string' && overrides.walletId ? overrides.walletId : ((claimed.external_wallet_id as string | null) ?? bankWalletId);
        const wallet = chosenWalletId
            ? ((await listExternalWallets(orgId)).find((w) => w.id === chosenWalletId) ?? (() => { throw new MomoCaptureError('That account no longer exists. Choose another.', 400); })())
            : await walletFor(orgId, claimed.provider, settings.destination);
        await ensureWalletAssetAccount(orgId, wallet);
        const direction = overrides.direction === 'IN' || overrides.direction === 'OUT' ? overrides.direction : claimed.direction;
        const amount = Number(overrides.amount) > 0 ? Number(overrides.amount) : Number(claimed.amount);
        const description = typeof overrides.description === 'string' && overrides.description.trim().length >= 2
            ? overrides.description.trim()
            : describe({ ...claimed, direction, counterparty: claimed.counterparty } as ParsedMomoMessage);
        const date = typeof overrides.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(overrides.date) ? overrides.date : lusakaDate(claimed.occurred_at);
        const fee = overrides.fee !== undefined ? (money(overrides.fee, 'Fee') ?? 0) : Number(claimed.fee) || 0;
        // No category chosen (the prompt's quick Record, or auto-record): the one last used with this contact, if any;
        // otherwise recordManualEntry suggests one as before.
        let accountId = typeof overrides.accountId === 'string' ? overrides.accountId : null;
        // A note the person typed says what it was for, so it is categorised from that (in recordManualEntry), not from
        // what was used with this contact last time.
        // (The web review sends its pre-filled description back unchanged; that is not a note, so it keeps the contact's.)
        const typedNote = typeof overrides.description === 'string' && overrides.description.trim().length >= 2
            && overrides.description.trim() !== describe({ ...claimed, direction, counterparty: claimed.counterparty } as ParsedMomoMessage);
        // One of the plain choices (Salary, Loan given, ...): it decides the account.
        const kind = isCaptureKind(overrides.kind) ? overrides.kind : null;
        const debtTag = kind ? KIND[kind].debtTag : undefined;
        const loanWith = debtTag ? loanCounterparty(overrides.counterpartyName, claimed.counterparty) : null;
        if (kind) {
            if (KIND[kind].direction !== direction) throw new MomoCaptureError(direction === 'IN' ? 'That choice is for money that went out; this came in.' : 'That choice is for money that came in; this went out.', 400);
            // Before anything is booked: a repayment larger than what is owed is refused here, not after it lands on the debts account.
            if (debtTag && loanWith) {
                try { await assertRepaymentFits(orgId, debtTag, loanWith, amount); } catch (e: any) { throw new MomoCaptureError(e.message, e.httpStatus ?? 400); }
            }
            accountId = await accountForKind(orgId, kind, accountId, { userId, counterparty: claimed.counterparty, text: description, amount, typedNote });
        }
        // A MoneyWise wallet chosen as the other side is a transfer into it, not a category (and its rows only ever come
        // from real payments, so none is invented here).
        const picked = typeof overrides.transferWalletId === 'string' && overrides.transferWalletId ? overrides.transferWalletId : null;
        const toWallet = picked ? { id: picked, name: 'the chosen account' }
            : accountId ? await ownAccountForLedgerAccount(orgId, accountId).then((a) => (a?.kind === 'WALLET' ? a : null)) : null;
        if (toWallet) accountId = null;
        // Booked on arrival (see bookOnArrival): in the wallet at once, with no category chosen on the person's behalf. The
        // ledger parks the other side in Suspense until they classify it, so a guess is never booked as if it were confirmed.
        const parkInSuspense = (overrides.suspense === true || !!toWallet) && !accountId;
        // Paying into Lenco is often a deposit into their own wallet: what it was last time says nothing about this time.
        if (!accountId && !typedNote && !parkInSuspense && !/broadpay/i.test(String(claimed.counterparty ?? ''))) {
            const key = contactKey(direction, claimed.counterparty);
            if (key) accountId = (await categorySuggestions(userId, orgId).catch(() => null))?.byContact.get(key) ?? null;
        }

        // Another of your own accounts on the other side = a transfer: both wallets get an entry, joined by the transfers account.
        const otherWallet = await transferWalletFor(orgId, accountId, wallet);
        const clearingId = otherWallet ? await ensureTransferClearingAccount(orgId) : null;
        // Stamped with the time the money moved, so the account lists (and runs its balance) in the order things happened.
        const movedAt = lusakaDate(claimed.occurred_at) === date ? new Date(claimed.occurred_at).getTime() : null;
        const stamp = (offset: number) => (movedAt === null ? {} : { transactionAt: new Date(movedAt + offset).toISOString() });
        const entry = await recordManualEntry({ orgId, userId, direction, amount, description, date, ...stamp(0), externalWalletId: wallet.id, accountId: clearingId ?? accountId, context: claimed.note ?? null, anyAccount: true, ...(parkInSuspense ? { autoCategorize: false } : {}) });
        // Nobody picked this category (Record pressed on the phone's prompt, or a guess): not to be learnt as their choice.
        if (!kind && !parkInSuspense && !otherWallet && !mirror.autoPosted && typeof overrides.accountId !== 'string' && entry.entryId && entry.category) {
            await recordFiled(userId, orgId, id, entry.entryId, entry.category.id, 'Filed from what you usually choose').catch(() => undefined);
        }
        if (otherWallet) {
            await ensureWalletAssetAccount(orgId, otherWallet);
            await recordManualEntry({
                orgId, userId, direction: direction === 'IN' ? 'OUT' : 'IN', amount, date, ...stamp(0), externalWalletId: otherWallet.id, accountId: clearingId, anyAccount: true,
                description: direction === 'IN' ? `Transfer to ${wallet.name}` : `Transfer from ${wallet.name}`,
            });
        }
        // From here the movement is in the ledger, so nothing below may send the capture back to PENDING (the catch
        // would, and a second tap would then book it twice).
        const { data: done } = await supabase.from('momo_captures')
            .update({ cashbook_entry_id: entry.entryId, updated_at: new Date().toISOString() }).eq('id', id).select('*').single();
        // A loan choice: the booking is already on the debts account; this links it to the debt with that person.
        if (debtTag && loanWith && entry.entryId) {
            await tagEntry(orgId, userId, { entryId: entry.entryId, tag: debtTag, counterpartyName: loanWith })
                .catch((e: any) => console.error(`[MoMo capture] linking ${id} to a debt with ${loanWith} failed:`, e?.message));
        }
        if (toWallet && entry.entryId) {
            await markAsTransfer(orgId, userId, entry.entryId, toWallet.id)
                .catch((e: any) => console.error(`[MoMo capture] marking ${id} as a transfer to ${toWallet.name} failed:`, e?.message));
        }
        // The operator's charge leaves the same wallet, so it's booked beside the movement it belongs to.
        if (fee > 0) {
            try {
                // The fee leaves whichever wallet was charged: the one chosen in the review, else the one the money moved in.
                const feeWalletId = typeof overrides.feeWalletId === 'string' && overrides.feeWalletId ? overrides.feeWalletId : wallet.id;
                const feeWallet = feeWalletId === wallet.id ? wallet : ((await listExternalWallets(orgId)).find((w) => w.id === feeWalletId) ?? wallet);
                if (feeWallet.id !== wallet.id) await ensureWalletAssetAccount(orgId, feeWallet);
                // The operator's charge is always a charge: on arrival it goes to Transaction charges, not to Suspense.
                const feeAccountId = typeof overrides.feeAccountId === 'string' && overrides.feeAccountId ? overrides.feeAccountId
                    : parkInSuspense ? await cashbookService.getOrCreateTransactionChargesAccount(orgId) : null;
                await recordManualEntry({ orgId, userId, direction: 'OUT', amount: fee, description: `${description} · fee`, date, ...stamp(1), externalWalletId: feeWallet.id, accountId: feeAccountId, anyAccount: true });
            } catch (e: any) {
                console.error(`[MoMo capture] fee of ${fee} for capture ${id} was not booked:`, e.message);
            }
        }
        // The balance the newest recorded message states wins. Never allowed to undo the booking above.
        if (!chosenWalletId || wallet.id === pickProviderWallet(await listExternalWallets(orgId), claimed.provider as MomoProvider)?.id) await syncToLatestBalance(orgId, userId, claimed.provider, settings.destination)
            .catch((e: any) => console.error(`[MoMo capture] balance sync after ${id} failed:`, e?.message));
        await mirrorMomoCapture(done, mirror);
        return { ...done, entry };
    } catch (e: any) {
        await supabase.from('momo_captures').update({ status: previousStatus, updated_at: new Date().toISOString() }).eq('id', id);
        if (e instanceof ManualEntryError) throw new MomoCaptureError(e.message, e.httpStatus);
        throw e;
    }
}

export async function dismiss(userId: string, orgId: string, id: string) {
    const { data } = await supabase.from('momo_captures').update({ status: 'DISMISSED', updated_at: new Date().toISOString() })
        .eq('id', id).eq('user_id', userId).eq('organization_id', orgId).in('status', ['PENDING', 'MATCHED']).select('*').maybeSingle();
    if (!data) throw new MomoCaptureError('This message was already handled or no longer exists', 409);
    await mirrorMomoCapture(data);
    return data;
}


// ── The latest message's balance wins (only once recorded) ─────────────────

export interface RecordedCapture { direction: string; amount: number | string; fee: number | string | null; balance_after: number | string | null; occurred_at: string }

/**
 * What a provider account should hold, from the person's RECORDED captures (newest first): the balance stated by the
 * most recent message that states one — the operator's own figure, so it beats anything worked out from our records —
 * plus whatever recorded transactions happened after it (an MTN deposit message, say, states no balance). Ordered by
 * the time in the message, not by when it was recorded, so recording an older message later never rolls the
 * balance back. Null when no recorded message states a balance: then the booked total stands as it is. Pure.
 */
export function latestBalanceTarget(rows: RecordedCapture[]): { balance: number; asOf: string } | null {
    const sorted = [...rows].sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
    const anchor = sorted.findIndex((r) => r.balance_after !== null && r.balance_after !== undefined && Number.isFinite(Number(r.balance_after)));
    if (anchor === -1) return null;
    let balance = Number(sorted[anchor].balance_after);
    for (const r of sorted.slice(0, anchor)) {
        balance += (r.direction === 'IN' ? 1 : -1) * Number(r.amount) - (Number(r.fee) > 0 ? Number(r.fee) : 0);
    }
    return { balance: Math.round(balance * 100) / 100, asOf: sorted[anchor].occurred_at };
}

/**
 * After a capture is recorded: makes the provider account's running balance agree with every message that states one
 * (see chain.ts). A small shortfall on a payment becomes the provider's transaction charge; anything else is shown as
 * its own "difference" line where it happened. Each fix has a fixed reference per message, so re-running only ever
 * updates it: a message that arrives late takes over what an earlier difference line was standing in for.
 * Not for captures booked to Cash.
 */
export async function syncToLatestBalance(orgId: string, userId: string, provider: MomoProvider, destination: string) {
    if (destination === 'CASH' || provider === 'OTHER') return null;
    const wallet = await walletFor(orgId, provider, 'PROVIDER');
    const [{ data: entryRows, error }, { data: caps, error: capError }, { data: checks }] = await Promise.all([
        supabase.from('cashbook_entries').select('id, entry_type, description, debit, credit, reference_number, date, created_at')
            .eq('organization_id', orgId).eq('account_type', wallet.id).neq('status', 'PENDING').range(0, 9999),
        supabase.from('momo_captures').select('id, direction, amount, balance_after, occurred_at, cashbook_entry_id')
            .eq('organization_id', orgId).eq('provider', provider).eq('status', 'POSTED').not('cashbook_entry_id', 'is', null).not('balance_after', 'is', null).limit(1000),
        supabase.from('momo_balance_checks').select('id, balance, observed_at').eq('organization_id', orgId).eq('provider', provider).eq('status', 'ADJUSTED').limit(100),
    ]);
    if (error || capError) throw new Error((error || capError)!.message);
    const rows = (entryRows ?? []) as any[];
    const isFix = (r: any) => /^(CHG|GAP)-/.test(String(r.reference_number ?? ''));
    const isOldCorrection = (r: any) => !isFix(r) && r.entry_type === 'ADJUSTMENT' && BALANCE_CORRECTION_TEXT.test(String(r.description ?? ''));
    const own = rows.filter((r) => !isFix(r) && !isOldCorrection(r));
    const here = new Set(own.map((r) => r.id));
    const anchors = [
        ...(caps ?? []).filter((c: any) => here.has(c.cashbook_entry_id)).map((c: any) => ({
            id: c.id as string, date: lusakaDate(c.occurred_at), at: new Date(c.occurred_at).getTime(), balance: Number(c.balance_after), direction: c.direction as 'IN' | 'OUT', amount: Number(c.amount) })),
        ...(checks ?? []).map((c: any) => ({ id: c.id as string, date: lusakaDate(c.observed_at), at: new Date(c.observed_at).getTime(), balance: Number(c.balance), direction: 'NONE' as const, amount: 0 })),
    ];
    if (!anchors.length) return null;
    const fixes = planChain(own.map((r) => ({ date: r.date, at: new Date(r.created_at).getTime(), delta: round2(Number(r.debit || 0) - Number(r.credit || 0)) })), anchors);

    const refOf = (kind: string, id: string) => `${kind === 'CHARGE' ? 'CHG' : 'GAP'}-${id.replace(/-/g, '').slice(0, 16).toUpperCase()}`;
    const byRef = new Map(rows.filter(isFix).map((r) => [r.reference_number as string, r]));
    const touched: string[] = [];
    let earliest: { date: string; created_at: string } | null = null;
    const mark = (date: string, created_at: string) => { if (!earliest || (date + created_at) < (earliest.date + earliest.created_at)) earliest = { date, created_at }; };
    let adjustedBy = 0;
    const wanted = new Set<string>();
    let chargesAccount: string | null = null;
    for (const f of fixes) {
        const ref = refOf(f.kind, f.anchorId);
        wanted.add(ref);
        const at = new Date(f.at).toISOString();
        const when = new Date(f.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lusaka' });
        const fields = {
            entry_type: f.kind === 'CHARGE' ? 'EXPENSE' : 'ADJUSTMENT',
            description: f.kind === 'CHARGE' ? `${wallet.name} · Transaction charge`
                : f.first ? `${wallet.name} · Difference from your balance message (balance before ${when})`
                : `${wallet.name} · Difference from your balance message (not in any message, before ${when})`,
            debit: f.delta > 0 ? f.delta : 0,
            credit: f.delta < 0 ? -f.delta : 0,
            date: f.date,
        };
        const have = byRef.get(ref);
        if (have) {
            if (Math.abs(Number(have.debit) - fields.debit) < EPS && Math.abs(Number(have.credit) - fields.credit) < EPS) continue;
            adjustedBy += f.delta - (Number(have.debit) - Number(have.credit));
            await supabase.from('cashbook_entries').update(fields).eq('id', have.id);
            touched.push(have.id);
            mark(have.date, have.created_at);
            continue;
        }
        if (f.kind === 'CHARGE') chargesAccount ??= await cashbookService.getOrCreateTransactionChargesAccount(orgId);
        try {
            const made: any = await cashbookService.createEntry(orgId, {
                ...fields, reference_number: ref, created_by: userId, account_type: wallet.id,
                ...(f.kind === 'CHARGE' ? { account_id: chargesAccount, status: 'ACCOUNTED' } : {}), transaction_at: at,
            } as any);
            adjustedBy += f.delta;
            if (made?.id) touched.push(made.id);
            mark(f.date, at);
        } catch (e: any) {
            // Another booking made the same fix at the same moment: it is already there.
            if (!/duplicate|unique/i.test(String(e?.message))) throw e;
        }
    }
    // Fixes no longer needed (the missing message arrived) and the old single correction rows are emptied, not deleted.
    const stale = rows.filter((r) => ((isFix(r) && !wanted.has(r.reference_number)) || isOldCorrection(r)) && (Number(r.debit) || Number(r.credit)));
    for (const r of stale) {
        adjustedBy -= Number(r.debit || 0) - Number(r.credit || 0);
        // An emptied row is never listed (see cashbookService.getEntries).
        await supabase.from('cashbook_entries').update({ debit: 0, credit: 0, entry_type: 'ADJUSTMENT' }).eq('id', r.id);
        touched.push(r.id);
        mark(r.date, r.created_at);
    }
    const from = earliest as { date: string; created_at: string } | null;
    if (from) await cashbookService.recalculateBalancesFrom(orgId, from.date, from.created_at, wallet.id);
    for (const id of touched) await ledgerService.repostForCashbookEntry(id).catch((e: any) => console.error('[MoMo capture] repost of a balance fix failed:', e?.message));
    const target = latestBalanceTarget(await balanceAnchors(orgId, provider));
    return target ? { balance: target.balance, adjustedBy: round2(adjustedBy) } : null;
}

/** The fixed reference of an account's one balance-correction row (see syncToLatestBalance). */
export const balanceSyncRef = (walletId: string) => `BALSYNC-${walletId.replace(/-/g, '').slice(0, 16).toUpperCase()}`;

/**
 * Everything that fixes or moves a provider account's balance, for latestBalanceTarget:
 *   - recorded captures (their movement, and the balance their message states, when it states one);
 *   - balance readings the person accepted ("Adjust to match", or the opening balance taken from their messages):
 *     a stated balance with no movement of its own.
 * One rule for everything, so a balance check and a recorded message can never pull the account two different ways.
 */
async function balanceAnchors(orgId: string, provider: MomoProvider): Promise<RecordedCapture[]> {
    const [captures, checks] = await Promise.all([
        supabase.from('momo_captures')
            .select('direction, amount, fee, balance_after, occurred_at')
            .eq('organization_id', orgId).eq('provider', provider).eq('status', 'POSTED').not('cashbook_entry_id', 'is', null)
            .order('occurred_at', { ascending: false }).limit(500),
        supabase.from('momo_balance_checks')
            .select('balance, observed_at')
            .eq('organization_id', orgId).eq('provider', provider).eq('status', 'ADJUSTED')
            .order('observed_at', { ascending: false }).limit(50),
    ]);
    if (captures.error) throw new Error(captures.error.message);
    if (checks.error) throw new Error(checks.error.message);
    const readings: RecordedCapture[] = (checks.data ?? []).map((c: any) => ({ direction: 'NONE', amount: 0, fee: 0, balance_after: c.balance, occurred_at: new Date(c.observed_at).toISOString() }));
    const recorded = ((captures.data ?? []) as RecordedCapture[]).map((r) => ({ ...r, occurred_at: new Date(r.occurred_at).toISOString() }));
    return [...recorded, ...readings];
}

// ── Balance checks ──────────────────────────────────────────────────────────

const EPS = 0.005;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The provider's account in MoneyWise, if it exists yet (never created just to compare). */
async function existingProviderWallet(orgId: string, provider: MomoProvider) {
    return pickProviderWallet(await listExternalWallets(orgId), provider) ?? null;
}

/**
 * Compares a balance reading with MoneyWise using the same rule that sets balances (latestBalanceTarget):
 *   what the account SHOULD hold now = the phone's figure + every message recorded since that moment;
 *   what it DOES hold now           = the account's running balance.
 * The difference is exactly what "Adjust to match" books. Messages still waiting are NOT counted: they move the
 * account when they are recorded. (The old version added every waiting message from before the reading on top of the
 * account, so a freshly imported history, whose effect the phone's figure already includes, showed as hundreds of
 * kwacha "missing", and adjusting booked that as income.)
 *
 * A reading older than a balance MoneyWise already follows (a newer message or an accepted reading) is superseded.
 */
async function evaluateCheck(check: any) {
    const provider = check.provider as MomoProvider;
    const observedAt = new Date(check.observed_at).toISOString();
    const anchors = await balanceAnchors(check.organization_id, provider);
    const newer = anchors.some((a) => a.balance_after !== null && a.balance_after !== undefined && a.occurred_at > observedAt);
    const wallet = await existingProviderWallet(check.organization_id, provider);
    const ledger = round2(wallet ? Number(await cashbookService.getCurrentBalance(check.organization_id, wallet.id)) : 0);
    const { data: waiting } = await supabase.from('momo_captures').select('direction, amount, fee')
        .eq('organization_id', check.organization_id).eq('provider', provider).eq('status', 'PENDING').gt('occurred_at', observedAt);
    const pendingNet = round2((waiting ?? []).reduce((sum, c: any) =>
        sum + (c.direction === 'IN' ? Number(c.amount) : -(Number(c.amount) + Number(c.fee ?? 0))), 0));
    const target = latestBalanceTarget([...anchors, { direction: 'NONE', amount: 0, fee: 0, balance_after: check.balance, occurred_at: observedAt }]);
    const difference = round2((target?.balance ?? Number(check.balance)) - ledger);
    const status = newer ? 'SUPERSEDED' : Math.abs(difference) < EPS ? 'IN_SYNC' : 'OPEN';
    const { data } = await supabase.from('momo_balance_checks')
        .update({ ledger_balance: ledger, pending_net: pendingNet, difference, status, updated_at: new Date().toISOString() })
        .eq('id', check.id).in('status', ['OPEN', 'IN_SYNC']).select('*').maybeSingle();
    return data ?? { ...check, ledger_balance: ledger, pending_net: pendingNet, difference, status };
}

async function recordBalanceCheck(deviceId: string | null, userId: string, orgId: string, source: CaptureSource, text: string, provider: MomoProvider, balance: number, observedAt: string) {
    const settings = await settingsRow(userId, orgId);
    const { data: row, error } = await supabase.from('momo_balance_checks').insert({
        organization_id: orgId, user_id: userId, device_id: deviceId, source, provider, raw_text: text.slice(0, 600), balance, observed_at: observedAt,
        dedupe_key: balanceDedupeKey(provider, balance, observedAt),
        // Captures booked to Cash don't track the provider's own balance, so there is nothing to compare with.
        status: settings.destination === 'CASH' ? 'NO_ACCOUNT' : 'OPEN',
    }).select('*').single();
    if (error) {
        if (error.code === '23505') return { duplicate: true as const };
        throw new MomoCaptureError(`Could not save the balance: ${error.message}`, 500);
    }
    if (row.status === 'NO_ACCOUNT') return row;
    // The newest check is the only one worth acting on.
    await supabase.from('momo_balance_checks').update({ status: 'SUPERSEDED', updated_at: new Date().toISOString() })
        .eq('user_id', userId).eq('organization_id', orgId).eq('provider', provider).eq('status', 'OPEN').lt('observed_at', observedAt).neq('id', row.id);
    return evaluateCheck(row);
}

/** Open balance differences, re-compared with the ledger as it is now (a capture booked since may have closed the gap). */
export async function listAllBalanceChecks(userId: string, orgId: string) {
    const { data, error } = await supabase.from('momo_balance_checks').select('*')
        .eq('user_id', userId).eq('organization_id', orgId).order('observed_at', { ascending: false }).limit(100);
    if (error) throw new MomoCaptureError(error.message, 500);
    return data ?? [];
}

export async function listBalanceChecks(userId: string, orgId: string) {
    const { data, error } = await supabase.from('momo_balance_checks').select('*')
        .eq('user_id', userId).eq('organization_id', orgId).eq('status', 'OPEN').order('observed_at', { ascending: false }).limit(10);
    if (error) throw new MomoCaptureError(error.message, 500);
    const fresh = await Promise.all((data ?? []).map(evaluateCheck));
    return fresh.filter((c: any) => c.status === 'OPEN');
}

/** One tap: books the difference so the provider account matches the phone's balance. */
export async function adjustToBalance(userId: string, orgId: string, id: string) {
    const { data: found } = await supabase.from('momo_balance_checks').select('*')
        .eq('id', id).eq('user_id', userId).eq('organization_id', orgId).eq('status', 'OPEN').maybeSingle();
    if (!found) throw new MomoCaptureError('This balance check was already handled or no longer exists', 409);
    const check = await evaluateCheck(found);
    if (check.status !== 'OPEN') return check;

    const { data: claimed } = await supabase.from('momo_balance_checks').update({ status: 'ADJUSTED', updated_at: new Date().toISOString() })
        .eq('id', id).eq('status', 'OPEN').select('*').maybeSingle();
    if (!claimed) throw new MomoCaptureError('This balance check was already handled', 409);
    try {
        // The reading is now a balance MoneyWise follows. The same rule as everywhere else then books one ADJUSTMENT
        // (not income or spending) so the account equals the reading plus whatever was recorded after it.
        const synced = await syncToLatestBalance(orgId, userId, check.provider as MomoProvider, 'PROVIDER');
        const { data: done } = await supabase.from('momo_balance_checks')
            .update({ updated_at: new Date().toISOString() }).eq('id', id).select('*').single();
        return { ...done, synced };
    } catch (e: any) {
        await supabase.from('momo_balance_checks').update({ status: 'OPEN', updated_at: new Date().toISOString() }).eq('id', id);
        throw e;
    }
}

/**
 * Onboarding on Android: instead of asking "where do you keep your money and how much is there", set each mobile money
 * account from the newest balance its own messages state (a confirmation's "new balance", or a balance enquiry reply).
 * Run after the first import of past messages. The figure becomes a balance MoneyWise follows (an accepted reading),
 * so recording any of the imported messages later never moves the account away from it; messages after it do.
 * Safe to run again. Providers with messages but no stated balance come back with found: false.
 */
export async function openingBalancesFromMessages(userId: string, orgId: string) {
    const out: { provider: MomoProvider; name: string; found: boolean; balance?: number; asOf?: string }[] = [];
    for (const provider of ['MTN', 'AIRTEL', 'ZAMTEL'] as MomoProvider[]) {
        const [cap, chk, any] = await Promise.all([
            supabase.from('momo_captures').select('id, balance_after, occurred_at, source, raw_text')
                .eq('organization_id', orgId).eq('user_id', userId).eq('provider', provider).not('balance_after', 'is', null)
                .order('occurred_at', { ascending: false }).limit(1).maybeSingle(),
            supabase.from('momo_balance_checks').select('*')
                .eq('organization_id', orgId).eq('user_id', userId).eq('provider', provider).neq('status', 'DISMISSED')
                .order('observed_at', { ascending: false }).limit(1).maybeSingle(),
            supabase.from('momo_captures').select('id', { count: 'exact', head: true })
                .eq('organization_id', orgId).eq('user_id', userId).eq('provider', provider),
        ]);
        const fromCapture = cap.data && Number.isFinite(Number(cap.data.balance_after)) ? cap.data : null;
        const fromCheck = chk.data ?? null;
        if (!fromCapture && !fromCheck) {
            if ((any.count ?? 0) > 0) out.push({ provider, name: PROVIDER_WALLET[provider], found: false });
            continue;
        }
        const useCheck = !!fromCheck && (!fromCapture || new Date(fromCheck.observed_at).getTime() >= new Date(fromCapture.occurred_at).getTime());
        const balance = round2(Number(useCheck ? fromCheck!.balance : fromCapture!.balance_after));
        const asOf = new Date(useCheck ? fromCheck!.observed_at : fromCapture!.occurred_at).toISOString();

        // Claim the reading: only the request that turns it into an accepted reading books the balance. Two runs at once
        // (a second tap while the first was still waiting) each used to book the whole opening balance, doubling the
        // account. A reading that is already accepted has already been booked, so a later run books nothing.
        let claimed = false;
        if (useCheck) {
            const { data: won } = await supabase.from('momo_balance_checks').update({ status: 'ADJUSTED', updated_at: new Date().toISOString() })
                .eq('id', fromCheck!.id).neq('status', 'ADJUSTED').select('id').maybeSingle();
            claimed = !!won;
        } else {
            const key = balanceDedupeKey(provider, balance, asOf);
            const ins = await supabase.from('momo_balance_checks').insert({
                organization_id: orgId, user_id: userId, source: fromCapture!.source, provider, balance, observed_at: asOf,
                raw_text: `Opening balance from your messages: ${String(fromCapture!.raw_text ?? '').slice(0, 400)}`,
                dedupe_key: key, status: 'ADJUSTED',
            });
            if (ins.error && ins.error.code === '23505') {
                const { data: won } = await supabase.from('momo_balance_checks').update({ status: 'ADJUSTED', updated_at: new Date().toISOString() })
                    .eq('organization_id', orgId).eq('dedupe_key', key).neq('status', 'ADJUSTED').select('id');
                claimed = (won ?? []).length > 0;
            } else if (ins.error) {
                throw new MomoCaptureError(`Could not save the balance: ${ins.error.message}`, 500);
            } else {
                claimed = true;
            }
        }
        // Older readings still waiting for a decision have nothing left to say.
        await supabase.from('momo_balance_checks').update({ status: 'SUPERSEDED', updated_at: new Date().toISOString() })
            .eq('organization_id', orgId).eq('provider', provider).eq('status', 'OPEN').lte('observed_at', asOf);
        await walletFor(orgId, provider, 'PROVIDER');
        if (claimed) await syncToLatestBalance(orgId, userId, provider, 'PROVIDER');
        out.push({ provider, name: PROVIDER_WALLET[provider], found: true, balance, asOf });
    }
    return out;
}

export async function dismissBalanceCheck(userId: string, orgId: string, id: string) {
    const { data } = await supabase.from('momo_balance_checks').update({ status: 'DISMISSED', updated_at: new Date().toISOString() })
        .eq('id', id).eq('user_id', userId).eq('organization_id', orgId).eq('status', 'OPEN').select('*').maybeSingle();
    if (!data) throw new MomoCaptureError('This balance check was already handled or no longer exists', 409);
    return data;
}


/**
 * Everything the person's phones have sent, newest first, in one list: captures, balance readings and the messages
 * that were not booked (with why). Across all workspaces; `workspace` / `elsewhere` say where each went and `device`
 * which phone sent it.
 */
export async function listEverything(userId: string, orgId: string, limit = 200) {
    const cap = Math.min(Math.max(Number(limit) || 200, 1), 500);
    const [caps, bals, igns, devices] = await Promise.all([
        supabase.from('momo_captures').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(cap),
        supabase.from('momo_balance_checks').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(cap),
        supabase.from('momo_ignored_messages').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(cap),
        supabase.from('momo_capture_devices').select('id, label, platform').eq('user_id', userId),
    ]);
    for (const r of [caps, bals, igns]) if (r.error) throw new MomoCaptureError(r.error.message, 500);
    const deviceName = new Map<string, string>((devices.data ?? []).map((d: any) => [d.id, d.label || (d.platform === 'android' ? 'Android' : d.platform === 'ios' ? 'iPhone' : 'Phone')]));
    const names = new Map<string, string | null>();
    const orgs = new Set<string>([...(caps.data ?? []), ...(bals.data ?? []), ...(igns.data ?? [])].map((r: any) => r.organization_id));
    for (const id of orgs) names.set(id, await workspaceName(id));
    const common = (r: any) => ({
        id: r.id as string, source: r.source as string, at: (r.occurred_at ?? r.observed_at ?? r.created_at) as string, receivedAt: r.created_at as string,
        device: r.device_id ? (deviceName.get(r.device_id) ?? 'A phone') : null,
        workspace: names.get(r.organization_id) ?? null, elsewhere: r.organization_id !== orgId,
    });
    const out = [
        ...(caps.data ?? []).map((r: any) => ({ ...common(r), kind: 'TRANSACTION' as const, text: r.raw_text as string, status: r.status as string, direction: r.direction as string | null, amount: Number(r.amount) as number | null, provider: r.provider as string | null, note: null as string | null, comment: (r.note as string | null) ?? null, guess: null as ReturnType<typeof looseGuess> | null, movable: false })),
        ...(bals.data ?? []).map((r: any) => ({ ...common(r), kind: 'BALANCE' as const, text: r.raw_text as string, status: r.status as string, direction: null as string | null, amount: Number(r.balance) as number | null, provider: r.provider as string | null, note: null as string | null, comment: null as string | null, guess: null as ReturnType<typeof looseGuess> | null, movable: false })),
        ...(igns.data ?? []).map((r: any) => ({ ...common(r), kind: 'NOT_BOOKED' as const, text: r.raw_text as string, status: 'IGNORED', direction: null as string | null, amount: null as number | null, provider: null as string | null, note: r.reason as string | null, comment: null as string | null,
            // A message can be moved into Captured by hand unless it is another workspace's, or a hidden one-time code.
            movable: r.organization_id === orgId && !String(r.raw_text).startsWith('[hidden'), guess: looseGuess(String(r.raw_text), null) })),
    ];
    return out.sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1)).slice(0, cap);
}


// ── Editing a capture, and moving a not-booked message into Captured ──────────────────────────────

const PROVIDERS: MomoProvider[] = ['MTN', 'AIRTEL', 'ZAMTEL', 'OTHER'];
const money = (v: unknown, what: string, opts: { required?: boolean } = {}): number | null => {
    if (v === null || v === undefined || v === '') { if (opts.required) throw new MomoCaptureError(`${what} is required`); return null; }
    const n = Number(String(v).replace(/,/g, ''));
    if (!Number.isFinite(n) || n < 0 || (opts.required && n <= 0)) throw new MomoCaptureError(`${what} must be a valid amount`);
    return Math.round(n * 100) / 100;
};
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, max) : null);

interface CaptureFields { accountId?: unknown; provider?: unknown; direction?: unknown; amount?: unknown; fee?: unknown; balanceAfter?: unknown; counterparty?: unknown; reference?: unknown; sender?: unknown; note?: unknown }

/** Reads whichever of the editable fields were sent; anything left out is left alone. */
function readFields(f: CaptureFields) {
    const out: Record<string, any> = {};
    if (f.provider !== undefined) {
        if (!PROVIDERS.includes(f.provider as MomoProvider)) throw new MomoCaptureError('Choose MTN, Airtel, Zamtel or Other as the provider');
        out.provider = f.provider;
    }
    if (f.direction !== undefined) {
        if (f.direction !== 'IN' && f.direction !== 'OUT') throw new MomoCaptureError('Direction must be money in or money out');
        out.direction = f.direction;
    }
    if (f.accountId !== undefined) out.accountId = typeof f.accountId === 'string' && f.accountId ? f.accountId : null;
    if (f.amount !== undefined) out.amount = money(f.amount, 'Amount', { required: true });
    if (f.fee !== undefined) out.fee = money(f.fee, 'Fee');
    if (f.balanceAfter !== undefined) out.balance_after = money(f.balanceAfter, 'Balance after');
    if (f.counterparty !== undefined) out.counterparty = text(f.counterparty, 80);
    if (f.reference !== undefined) out.provider_reference = text(f.reference, 60);
    if (f.sender !== undefined) out.sender = text(f.sender, 60);
    if (f.note !== undefined) out.note = text(f.note, 500);
    return out;
}


/** The provider a given external account stands for (its default name), or OTHER for banks and custom accounts. */
function providerOfWallet(w: WalletLike): MomoProvider {
    return walletProvider(w);
}

/** Validates a chosen account and fills `external_wallet_id` and the provider that goes with it. */
async function applyAccountChoice(orgId: string, update: Record<string, any>) {
    if (!('accountId' in update)) return;
    const id = update.accountId as string | null;
    delete update.accountId;
    if (!id) { update.external_wallet_id = null; return; }
    const w = (await listExternalWallets(orgId)).find((x) => x.id === id);
    if (!w) throw new MomoCaptureError('Choose one of your accounts', 400);
    update.external_wallet_id = w.id;
    update.provider = providerOfWallet(w);
}

/** Corrects a capture that is still waiting (or matched), before it is booked. */
export async function editCapture(userId: string, orgId: string, id: string, patch: CaptureFields) {
    const { data: row } = await supabase.from('momo_captures').select('*').eq('id', id).eq('user_id', userId).eq('organization_id', orgId).maybeSingle();
    if (!row) throw new MomoCaptureError('This message no longer exists', 404);
    if (row.status !== 'PENDING' && row.status !== 'MATCHED') throw new MomoCaptureError('This message is already booked or dismissed, so it can no longer be edited', 409);
    const update = readFields(patch);
    await applyAccountChoice(orgId, update);
    // The same transaction id (and provider) is what stops one message being captured twice, so it follows the edit.
    const provider = update.provider ?? row.provider;
    const reference = 'provider_reference' in update ? update.provider_reference : row.provider_reference;
    if (reference && ('provider_reference' in update || 'provider' in update)) {
        const suffix = /:(IN|OUT)$/.exec(row.dedupe_key)?.[0] ?? '';
        update.dedupe_key = `${provider}:REF:${String(reference).toUpperCase()}${suffix}`;
    }
    update.updated_at = new Date().toISOString();
    const { data, error } = await supabase.from('momo_captures').update(update).eq('id', id).eq('user_id', userId).in('status', ['PENDING', 'MATCHED']).select('*').maybeSingle();
    if (error) {
        if (error.code === '23505') throw new MomoCaptureError('Another captured message already has that transaction reference', 409);
        throw new MomoCaptureError(`Could not save: ${error.message}`, 500);
    }
    if (!data) throw new MomoCaptureError('This message was already handled', 409);
    try { await mirrorMomoCapture(data); } catch (e: any) { console.error('[MoMo capture] mirror after edit failed:', e?.message); }
    return data;
}

/**
 * Turns a message that was not booked into a captured transaction, using the details the person confirmed. The
 * message text is the one that was kept; the not-booked entry is removed so it is not listed twice.
 */
export async function moveIgnoredToCaptured(userId: string, orgId: string, id: string, fields: CaptureFields) {
    const { data: ign } = await supabase.from('momo_ignored_messages').select('*').eq('id', id).eq('user_id', userId).eq('organization_id', orgId).maybeSingle();
    if (!ign) throw new MomoCaptureError('This message no longer exists', 404);
    if (String(ign.raw_text).startsWith('[hidden')) throw new MomoCaptureError('This looked like a one-time code, so its text was not kept and it cannot be captured', 400);
    const f = readFields(fields);
    await applyAccountChoice(orgId, f);
    if (f.amount == null) throw new MomoCaptureError('Amount is required');
    if (!f.direction) throw new MomoCaptureError('Choose whether money came in or went out');
    const settings = await settingsRow(userId, orgId);
    const provider: MomoProvider = f.provider ?? ((settings.default_provider as MomoProvider | null) ?? 'OTHER');
    const reference = f.provider_reference ?? null;
    const dedupe_key = reference ? `${provider}:REF:${String(reference).toUpperCase()}`
        : dedupeKey({ provider, direction: f.direction, amount: f.amount, fee: null, balanceAfter: null, counterparty: null, reference: null } as ParsedMomoMessage, ign.raw_text);
    const { data: row, error } = await supabase.from('momo_captures').insert({
        organization_id: orgId, user_id: userId, device_id: ign.device_id ?? null, source: ign.source, provider, sender: f.sender ?? null,
        raw_text: String(ign.raw_text).slice(0, 1200), direction: f.direction, amount: f.amount, fee: f.fee ?? null,
        balance_after: f.balance_after ?? null, counterparty: f.counterparty ?? null, provider_reference: reference, external_wallet_id: f.external_wallet_id ?? null,
        occurred_at: ign.created_at, dedupe_key, status: 'PENDING', note: f.note ?? null,
    }).select('*').single();
    if (error) {
        if (error.code === '23505') throw new MomoCaptureError('A captured message with that transaction reference already exists', 409);
        throw new MomoCaptureError(`Could not capture it: ${error.message}`, 500);
    }
    await supabase.from('momo_ignored_messages').delete().eq('id', id);
    try { await mirrorMomoCapture(row); } catch (e: any) { console.error('[MoMo capture] mirror after move failed:', e?.message); }
    return row;
}


// ── Accounting review: what booking will post, and the choices that change it ─────────────────────

/** The accounts a capture can be booked to / categorised under, for the review dialog and the account dropdown. */
export async function accountingOptions(_userId: string, orgId: string) {
    const [wallets, { data: accts }] = await Promise.all([
        listExternalWallets(orgId),
        supabase.from('accounts').select('id, code, name, type').eq('organization_id', orgId).eq('is_active', true).order('name'),
    ]);
    const pick = (t: string) => (accts ?? []).filter((a: any) => a.type === t).map((a: any) => ({ id: a.id as string, code: (a.code as string | null) ?? null, name: a.name as string, emoji: null as string | null }));
    return {
        wallets: wallets.map((w) => ({ id: w.id, name: w.name, providerType: w.provider_type, provider: providerOfWallet(w) })),
        income: pick('INCOME'), expense: pick('EXPENSE'),
        // The whole chart, for the debit / credit pickers in the review.
        accounts: (accts ?? []).map((a: any) => ({ id: a.id as string, code: (a.code as string | null) ?? null, name: a.name as string, type: a.type as string })),
    };
}

interface PreviewInput { bestGuess?: unknown; feeWalletId?: unknown; direction?: unknown; amount?: unknown; fee?: unknown; accountId?: unknown; feeAccountId?: unknown; walletId?: unknown; description?: unknown; date?: unknown }

/**
 * The double entry booking this capture would post, without posting it: the money account on one side, the category
 * on the other (the person's choice, else the AI's suggestion with its reasoning, else Suspense), and the operator's
 * fee as its own pair. Mirrors post(): every figure and account here is what post() will use when given the same input.
 */
export async function previewPosting(userId: string, orgId: string, id: string, input: PreviewInput = {}) {
    const { data: c } = await supabase.from('momo_captures').select('*').eq('id', id).eq('user_id', userId).eq('organization_id', orgId).maybeSingle();
    if (!c) throw new MomoCaptureError('This message no longer exists', 404);
    const direction = input.direction === 'IN' || input.direction === 'OUT' ? input.direction : (c.direction as 'IN' | 'OUT');
    const amount = money(input.amount ?? c.amount, 'Amount', { required: true })!;
    const fee = input.fee !== undefined ? (money(input.fee, 'Fee') ?? 0) : Number(c.fee) || 0;
    const settings = await settingsRow(userId, orgId);
    const wallets = await listExternalWallets(orgId);
    const wanted = typeof input.walletId === 'string' && input.walletId ? input.walletId : (c.external_wallet_id as string | null);
    let wallet = wanted ? wallets.find((w) => w.id === wanted) ?? null : null;
    let walletWillBeCreated = false;
    if (!wallet) {
        if (settings.destination === 'CASH') wallet = wallets.find((w) => w.name.toLowerCase() === 'cash') ?? null;
        else {
            // The same match booking uses, so the preview shows the account it will really land in.
            wallet = pickProviderWallet(wallets, c.provider as MomoProvider) ?? null;
            if (!wallet && c.provider !== 'OTHER') walletWillBeCreated = true;
        }
    }
    const walletName = wallet?.name ?? (settings.destination === 'CASH' ? 'Cash' : PROVIDER_WALLET[c.provider as MomoProvider]);

    // The asset account the money account maps to in the ledger.
    let assetAcct: { id: string; code: string | null; name: string } | null = null;
    if (wallet) {
        const assetId = await findWalletAssetAccountId(orgId, wallet as any);
        if (assetId) assetAcct = ((await supabase.from('accounts').select('id, code, name').eq('id', assetId).maybeSingle()).data as any) ?? null;
    }
    const assetLabel = assetAcct ? { accountId: assetAcct.id, code: assetAcct.code, name: assetAcct.name, type: 'ASSET' as const, willBeCreated: false }
        : { accountId: null as string | null, code: null as string | null, name: walletName, type: 'ASSET' as const, willBeCreated: true };

    const note = typeof c.note === 'string' ? c.note : '';
    const baseDescription = typeof input.description === 'string' && input.description.trim().length >= 2 ? input.description.trim() : describe({ ...c, direction } as ParsedMomoMessage);
    const description = note ? `${baseDescription} · ${note}`.slice(0, 300) : baseDescription;

    const categories = await categoriesFor(orgId, direction);
    const chart = (await supabase.from('accounts').select('id, code, name, type').eq('organization_id', orgId).eq('is_active', true)).data ?? [];
    const lookup = async (accountId: unknown, dir: 'IN' | 'OUT', desc: string, amt: number, list: any[]) => {
        if (typeof accountId === 'string' && accountId) {
            // Any account in the chart may be chosen (a manual double entry), not only an income / expense category.
            const a = chart.find((x: any) => x.id === accountId);
            if (!a) throw new MomoCaptureError('That account does not exist or is switched off', 400);
            if (assetAcct && a.id === assetAcct.id) throw new MomoCaptureError('The debit and credit can\'t be the same account', 400);
            return { account: a, source: 'USER' as const, reasoning: null as string | null, confidence: null as number | null };
        }
        // bestGuess: the app's review screen shows the pick for the person to confirm, so any match beats none.
        const sug = await suggestCategory(orgId, dir, desc, amt, input.bestGuess === true ? 0 : 0.5);
        return sug ? { account: sug.account, source: 'AI' as const, reasoning: sug.reasoning, confidence: sug.confidence } : { account: null, source: null, reasoning: null, confidence: null };
    };
    const main = await lookup(input.accountId, direction, description, amount, categories);
    const catLine = main.account
        ? { accountId: main.account.id as string, code: (main.account.code as string | null) ?? null, name: main.account.name as string, type: String(main.account.type ?? (direction === 'IN' ? 'INCOME' : 'EXPENSE')), suspense: false }
        : { accountId: null as string | null, code: null as string | null, name: 'Suspense (not categorised yet)', type: 'SUSPENSE' as const, suspense: true };

    // Picking another of your own wallets' accounts is a transfer in the books, but only the account chosen above has its
    // wallet balance move, so say so.
    let otherWalletNote: string | null = null;
    if (wallet) {
        const tw = await transferWalletFor(orgId, catLine.accountId, wallet);
        if (tw) otherWalletNote = `A transfer between your own accounts: ${tw.name}'s balance on the Wallets page ${direction === 'IN' ? 'goes down' : 'goes up'} too.`;
    }
    // The wallet the fee is charged to (defaults to the one the money moved in).
    const feeWalletChosen = typeof input.feeWalletId === 'string' && input.feeWalletId ? wallets.find((w) => w.id === input.feeWalletId) ?? null : null;
    const feeWalletName = feeWalletChosen?.name ?? walletName;
    let feeAssetLabel = assetLabel;
    if (feeWalletChosen && feeWalletChosen.id !== wallet?.id) {
        const fid = await findWalletAssetAccountId(orgId, feeWalletChosen as any);
        feeAssetLabel = fid ? { accountId: fid, code: null as string | null, name: feeWalletName, type: 'ASSET' as const, willBeCreated: false } : { accountId: null, code: null, name: feeWalletName, type: 'ASSET' as const, willBeCreated: true };
    }
    const lines: { role: string; accountId: string | null; code: string | null; name: string; type: string; debit: number; credit: number; note: string | null }[] = [];
    const asset = (debit: number, credit: number, role: string, note: string | null) => lines.push({ role, accountId: assetLabel.accountId, code: assetLabel.code, name: assetLabel.name, type: 'ASSET', debit, credit, note: assetLabel.willBeCreated ? 'This account will be created when you post' : note });
    const cat = (debit: number, credit: number, role: string) => lines.push({ role, accountId: catLine.accountId, code: catLine.code, name: catLine.name, type: catLine.type, debit, credit, note: catLine.suspense ? 'No category chosen, so it sits in Suspense until one is set' : otherWalletNote });
    if (direction === 'IN') { asset(amount, 0, 'MONEY', 'Money received'); cat(0, amount, 'CATEGORY'); }
    else { cat(amount, 0, 'CATEGORY'); asset(0, amount, 'MONEY', 'Money paid out'); }

    let feeInfo: { source: 'USER' | 'AI' | null; reasoning: string | null; confidence: number | null; accountId: string | null } | null = null;
    if (fee > 0) {
        const expense = await categoriesFor(orgId, 'OUT');
        const f = await lookup(input.feeAccountId, 'OUT', `${description} · fee`, fee, expense);
        feeInfo = { source: f.source, reasoning: f.reasoning, confidence: f.confidence, accountId: f.account?.id ?? null };
        lines.push({ role: 'FEE_CATEGORY', accountId: f.account?.id ?? null, code: f.account?.code ?? null, name: f.account?.name ?? 'Suspense (not categorised yet)', type: f.account ? String(f.account.type ?? 'EXPENSE') : 'SUSPENSE', debit: fee, credit: 0, note: 'Operator fee' });
        lines.push({ role: 'FEE_MONEY', accountId: feeAssetLabel.accountId, code: feeAssetLabel.code, name: feeAssetLabel.name, type: 'ASSET', debit: 0, credit: fee, note: feeAssetLabel.willBeCreated ? 'This account will be created when you post' : (feeWalletChosen && feeWalletChosen.id !== wallet?.id ? `Fee charged to ${feeWalletName}` : 'Operator fee paid from the same account') });
    }
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const totalDebit = r2(lines.reduce((t, l) => t + l.debit, 0)), totalCredit = r2(lines.reduce((t, l) => t + l.credit, 0));
    return {
        direction, amount, fee, description: baseDescription, note: note || null,
        date: typeof input.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : lusakaDate(c.occurred_at),
        wallet: { id: wallet?.id ?? null, name: walletName, willBeCreated: walletWillBeCreated },
        category: { accountId: main.account?.id ?? null, source: main.source, reasoning: main.reasoning, confidence: main.confidence },
        fee_category: feeInfo,
        lines, totals: { debit: totalDebit, credit: totalCredit, balanced: totalDebit === totalCredit },
    };
}


const BANK_WORDS = /\b(bank|fnb|zanaco|absa|stanbic|indo\s?zambia|izb|atlas\s?mara|ecobank|uba|natsave|investrust|access|first\s?capital|cavmont|bancabc|standard\s?chartered|citi|zicb|first\s?alliance)\b/i;

/** Adds an external account (a bank like FNB, a mobile money line, cash …) so captures can be booked into it. */
export async function createAccount(_userId: string, orgId: string, nameIn: unknown, typeIn?: unknown) {
    const name = typeof nameIn === 'string' ? nameIn.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
    if (name.length < 2) throw new MomoCaptureError('Give the account a name, for example FNB');
    const providerType = ['BANK', 'MOBILE_MONEY', 'CUSTOM'].includes(typeIn as string) ? (typeIn as string) : BANK_WORDS.test(name) ? 'BANK' : /\b(cash|petty)\b/i.test(name) ? 'CUSTOM' : 'MOBILE_MONEY';
    const existing = (await listExternalWallets(orgId)).find((w) => w.name.toLowerCase() === name.toLowerCase());
    if (existing) return { id: existing.id, name: existing.name, providerType: existing.provider_type, provider: providerOfWallet(existing), existed: true };
    const { data, error } = await supabase.from('external_wallets').insert({ organization_id: orgId, name, provider_type: providerType, provider_name: null }).select('id, name, provider_type, provider_name').single();
    if (error || !data) throw new MomoCaptureError(`Could not add the account: ${error?.message}`, 500);
    await ensureWalletAssetAccount(orgId, { id: data.id as string, name: data.name as string, provider_type: data.provider_type as string });
    return { id: data.id as string, name: data.name as string, providerType: data.provider_type as string, provider: providerOfWallet(data as any), existed: false };
}


// ── Accounts a capture made by mistake ──────────────────────────────────────────────────────────────────────────────
// Two kinds: a made-up "Mobile Money" (the provider couldn't be told), and a default-named duplicate ("MTN MoMo")
// made beside the person's own account for that provider. Nothing changes until the person approves, and they see
// the balances it will leave first. Each transaction moves through the audited, reversible moveEntryToWallet; one
// recorded twice is set aside (zeroed, the amount kept in its description, audited) instead of counted twice; and a
// provider account ends at the balance in the person's latest message from that provider, through the same
// syncToLatestBalance booking uses, so "Balance set" corrections from two accounts can never stack up.

export interface MisfiledEntry {
    id: string; walletId: string; date: string; description: string; amount: number; direction: 'IN' | 'OUT';
    /** A "Balance set" correction, not a transaction: it moves with the account and the balance is set again after. */
    adjustment: boolean;
    suggestedWalletId: string | null; suggestedWhy: string | null;
    /** The same transaction already recorded in another account (same amount and direction, within a day). */
    twin: { walletId: string; walletName: string; entryId: string } | null;
}
export type MisfiledAccount =
    | { kind: 'MADE_UP'; wallet: { id: string; name: string; balance: number }; entries: MisfiledEntry[]; wallets: { id: string; name: string }[] }
    | {
        kind: 'DUPLICATE'; wallet: { id: string; name: string; balance: number }; provider: MomoProvider;
        /** The two accounts for this provider: keep one, the other's transactions move into it and it is removed. */
        accounts: { id: string; name: string; balance: number; transactions: number; madeByCapture: boolean }[];
        suggestedKeepId: string; entries: MisfiledEntry[];
    };

type BookedEntry = EntryLike & { account_type: string; created_at: string; wallet_id: string | null };

async function walletEntries(orgId: string, walletId: string): Promise<BookedEntry[]> {
    const { data } = await supabase.from('cashbook_entries').select('id, date, debit, credit, description, entry_type, account_type, created_at, wallet_id')
        .eq('organization_id', orgId).eq('account_type', walletId).order('date', { ascending: false }).limit(500);
    return ((data ?? []) as any[]).map((e) => ({ ...e, date: String(e.date).slice(0, 10), debit: Number(e.debit) || 0, credit: Number(e.credit) || 0 }));
}

async function capturesFor(orgId: string, entryIds: string[]) {
    if (!entryIds.length) return new Map<string, any>();
    const { data } = await supabase.from('momo_captures').select('id, cashbook_entry_id, raw_text, sender, provider, direction, amount, fee, balance_after, occurred_at')
        .eq('organization_id', orgId).in('cashbook_entry_id', entryIds);
    return new Map(((data ?? []) as any[]).map((c) => [c.cashbook_entry_id as string, c]));
}

const toMisfiledEntry = (e: BookedEntry, extra: Partial<MisfiledEntry> = {}): MisfiledEntry => ({
    id: e.id, walletId: e.account_type, date: e.date, description: String(e.description ?? ''),
    amount: e.debit || e.credit, direction: e.debit > 0 ? 'IN' : 'OUT', adjustment: isBalanceAdjustment(e),
    suggestedWalletId: null, suggestedWhy: null, twin: null, ...extra,
});
const balanceOf = async (orgId: string, walletId: string) => Math.round(Number(await cashbookService.getCurrentBalance(orgId, walletId)) * 100) / 100;

export async function misfiledAccounts(_userId: string, orgId: string): Promise<MisfiledAccount[]> {
    const all = await listExternalWallets(orgId);
    const wrong = madeByMistake(all);
    if (wrong.length === 0) return [];
    const real = all.filter((w) => !wrong.includes(w));
    const out: MisfiledAccount[] = [];
    for (const w of wrong) {
        const entries = await walletEntries(orgId, w.id);
        const caps = await capturesFor(orgId, entries.map((e) => e.id));
        // Only one a capture actually booked into: an account the person made themselves is theirs.
        if (caps.size === 0) continue;
        if (isMadeUpMobileMoney(w)) {
            const cache = new Map<string, BookedEntry[]>();
            const list: MisfiledEntry[] = [];
            for (const e of entries) {
                const c = caps.get(e.id);
                const provider: MomoProvider = c ? detectProvider(String(c.raw_text ?? ''), c.sender) : 'OTHER';
                const target = provider !== 'OTHER' ? pickProviderWallet(real, provider) : undefined;
                let twin: MisfiledEntry['twin'] = null;
                if (target) {
                    if (!cache.has(target.id)) cache.set(target.id, await walletEntries(orgId, target.id));
                    const d = findDoubles([e], cache.get(target.id)!)[0];
                    if (d) twin = { walletId: target.id, walletName: target.name, entryId: d.twinId };
                }
                list.push(toMisfiledEntry(e, { suggestedWalletId: target?.id ?? null, suggestedWhy: target ? `The message came from ${PROVIDER_WALLET[provider]}` : null, twin }));
            }
            out.push({ kind: 'MADE_UP', wallet: { id: w.id, name: w.name, balance: await balanceOf(orgId, w.id) }, entries: list, wallets: real.map((x) => ({ id: x.id, name: x.name })) });
            continue;
        }
        const provider = walletProvider(w);
        const partner = pickProviderWallet(real, provider);
        if (!partner) continue;
        const partnerEntries = await walletEntries(orgId, partner.id);
        const twinsOfW = new Map(findDoubles(entries, partnerEntries).map((d) => [d.entryId, d.twinId]));
        const twinsOfP = new Map(findDoubles(partnerEntries, entries).map((d) => [d.entryId, d.twinId]));
        const txCount = (l: BookedEntry[]) => l.filter((e) => !isBalanceAdjustment(e)).length;
        out.push({
            kind: 'DUPLICATE', provider,
            wallet: { id: w.id, name: w.name, balance: await balanceOf(orgId, w.id) },
            accounts: [
                { id: partner.id, name: partner.name, balance: await balanceOf(orgId, partner.id), transactions: txCount(partnerEntries), madeByCapture: false },
                { id: w.id, name: w.name, balance: await balanceOf(orgId, w.id), transactions: txCount(entries), madeByCapture: true },
            ],
            // Keep the one holding the history (fewer moves, same result); a tie keeps the person's own.
            suggestedKeepId: txCount(entries) > txCount(partnerEntries) ? w.id : partner.id,
            entries: [
                ...entries.map((e) => toMisfiledEntry(e, { twin: twinsOfW.has(e.id) ? { walletId: partner.id, walletName: partner.name, entryId: twinsOfW.get(e.id)! } : null })),
                ...partnerEntries.map((e) => toMisfiledEntry(e, { twin: twinsOfP.has(e.id) ? { walletId: w.id, walletName: w.name, entryId: twinsOfP.get(e.id)! } : null })),
            ],
        });
    }
    return out;
}

export interface MisfiledFixInput { walletId?: unknown; keepId?: unknown; moves?: unknown; setAside?: unknown }
export interface MisfiledPreview {
    removed: { id: string; name: string; balance: number };
    balances: { walletId: string; name: string; before: number; after: number; basis: 'PHONE' | 'SUM'; asOf: string | null }[];
    moving: number; settingAside: number;
}

/**
 * Works out a fix (what moves where, what is set aside, the balances it leaves) and, with `apply`, does it. The same
 * plan is shown to the person first, so what they approve is what happens.
 */
export async function planMisfiledFix(userId: string, orgId: string, input: MisfiledFixInput, apply: boolean) {
    const all = await listExternalWallets(orgId);
    const wrong = madeByMistake(all);
    const bad = wrong.find((w) => w.id === input.walletId);
    if (!bad) throw new MomoCaptureError('That account is not one to fix', 400);
    const aside = new Set((Array.isArray(input.setAside) ? input.setAside : []).filter((x): x is string => typeof x === 'string'));
    const real = all.filter((w) => !wrong.includes(w));

    // removed: the account that goes. kept: every account receiving entries.
    let removed: typeof bad;
    const moveTo = new Map<string, string>();               // entryId -> wallet id
    let removedEntries: BookedEntry[];
    let remaining: typeof all;                                // the accounts left afterwards
    if (isMadeUpMobileMoney(bad)) {
        removed = bad;
        removedEntries = await walletEntries(orgId, bad.id);
        remaining = real;
        const chosen = new Map(((Array.isArray(input.moves) ? input.moves : []) as any[])
            .filter((m) => typeof m?.entryId === 'string' && typeof m?.toWalletId === 'string').map((m) => [m.entryId as string, m.toWalletId as string]));
        for (const e of removedEntries) {
            const to = chosen.get(e.id);
            if (!to || !real.some((w) => w.id === to)) throw new MomoCaptureError('Choose one of your accounts for each transaction', 400);
            moveTo.set(e.id, to);
        }
    } else {
        const provider = walletProvider(bad);
        const partner = pickProviderWallet(real, provider);
        if (!partner) throw new MomoCaptureError('That account is not one to fix', 400);
        const keepId = input.keepId === bad.id ? bad.id : partner.id;
        removed = keepId === bad.id ? partner : bad;
        removedEntries = await walletEntries(orgId, removed.id);
        remaining = all.filter((w) => w.id !== removed.id && !(wrong.includes(w) && w.id !== keepId));
        for (const e of removedEntries) moveTo.set(e.id, keepId);
    }

    // A transaction set aside must really be recorded already where it is going.
    const targetIds = [...new Set(moveTo.values())];
    const targetEntries = new Map<string, BookedEntry[]>();
    for (const id of targetIds) targetEntries.set(id, await walletEntries(orgId, id));
    const twinOf = new Map<string, string>();
    for (const e of removedEntries) {
        if (!aside.has(e.id)) continue;
        const d = findDoubles([e], targetEntries.get(moveTo.get(e.id)!) ?? [])[0];
        if (!d) throw new MomoCaptureError('Only a transaction already recorded in the account it moves to can be set aside', 400);
        twinOf.set(e.id, d.twinId);
    }

    // The balances it leaves: a provider's account is set to the person's latest message from that provider when one
    // states a balance (counting the captures moving into it), else it is what was there plus what moves in.
    const caps = await capturesFor(orgId, removedEntries.map((e) => e.id));
    const synced = new Map<string, MomoProvider>();         // target wallet -> provider whose balance it follows
    const balances: MisfiledPreview['balances'] = [];
    for (const id of targetIds) {
        const w = all.find((x) => x.id === id)!;
        const before = await balanceOf(orgId, id);
        const net = removedEntries.filter((e) => moveTo.get(e.id) === id && !aside.has(e.id)).reduce((s, e) => s + e.debit - e.credit, 0);
        const sum = Math.round((before + net) * 100) / 100;
        const provider = walletProvider(w);
        let phone: { balance: number; asOf: string } | null = null;
        if (provider !== 'OTHER' && pickProviderWallet(remaining, provider)?.id === id) {
            synced.set(id, provider);
            const incoming: RecordedCapture[] = removedEntries
                .filter((e) => moveTo.get(e.id) === id && !aside.has(e.id))
                .map((e) => caps.get(e.id)).filter((c) => c && c.provider !== provider)
                .map((c: any) => ({ direction: c.direction, amount: c.amount, fee: c.fee, balance_after: c.balance_after, occurred_at: new Date(c.occurred_at).toISOString() }));
            phone = latestBalanceTarget([...(await balanceAnchors(orgId, provider)), ...incoming]);
        }
        balances.push({ walletId: id, name: w.name, before, after: phone?.balance ?? sum, basis: phone ? 'PHONE' : 'SUM', asOf: phone?.asOf ?? null });
    }
    const preview: MisfiledPreview = {
        removed: { id: removed.id, name: removed.name, balance: await balanceOf(orgId, removed.id) },
        balances, moving: removedEntries.length - aside.size, settingAside: aside.size,
    };
    if (!apply) return { preview };

    const sourceRef = `misfiled:${removed.id}`;
    for (const e of removedEntries) {
        const to = moveTo.get(e.id)!;
        if (aside.has(e.id)) await setAsideDouble(orgId, userId, e, twinOf.get(e.id)!, sourceRef);
        const r = await moveEntryToWallet(orgId, e.id, to, sourceRef, `Was in "${removed.name}", an account a capture made by mistake; moved by the person`, { actor: userId, apply: true });
        if (r.outcome !== 'APPLIED' && r.outcome !== 'NOOP') continue;
        const target = all.find((w) => w.id === to)!;
        const p = walletProvider(target);
        await supabase.from('momo_captures').update({ external_wallet_id: to, ...(p !== 'OTHER' ? { provider: p } : {}), updated_at: new Date().toISOString() })
            .eq('organization_id', orgId).eq('cashbook_entry_id', e.id);
    }
    const { count } = await supabase.from('cashbook_entries').select('id', { count: 'exact', head: true }).eq('organization_id', orgId).eq('account_type', removed.id);
    let gone = false;
    if ((count ?? 0) === 0) {
        const acct = await findWalletAssetAccountId(orgId, removed as any);
        if (acct) await supabase.from('accounts').update({ is_active: false }).eq('id', acct).eq('organization_id', orgId);
        await supabase.from('momo_captures').update({ external_wallet_id: null }).eq('organization_id', orgId).eq('external_wallet_id', removed.id);
        gone = !(await supabase.from('external_wallets').delete().eq('id', removed.id).eq('organization_id', orgId)).error;
    }
    // Last: each provider account to its latest message, the same correction booking makes.
    for (const provider of new Set(synced.values())) await syncToLatestBalance(orgId, userId, provider, 'PROVIDER');
    return { preview, moved: removedEntries.length - aside.size, setAside: aside.size, removed: gone };
}

/**
 * One transaction recorded twice: zeroed and its ledger lines removed, as a capture undo does, with the amount kept
 * in its description and an audit row, so it can be restored. It stays in the history.
 */
async function setAsideDouble(orgId: string, userId: string, e: BookedEntry, twinId: string, sourceRef: string) {
    if (!(e.debit > 0 || e.credit > 0)) return;
    const was = e.debit - e.credit;
    const tag = `[Set aside: recorded twice, kept ${twinId.slice(0, 8)}] | was ${was >= 0 ? '+' : ''}${was.toFixed(2)} | `;
    const { error } = await supabase.from('cashbook_entries').update({ debit: 0, credit: 0, description: `${tag}${e.description ?? ''}`.slice(0, 500) })
        .eq('id', e.id).eq('organization_id', orgId).eq('debit', e.debit).eq('credit', e.credit);
    if (error) throw new MomoCaptureError(`Could not set the double aside: ${error.message}`, 500);
    await ledgerService.removeForCashbookEntry(e.id, orgId);
    await cashbookService.recalculateBalancesFrom(orgId, e.date, e.created_at, e.account_type, e.wallet_id || undefined);
    await logCorrection({ orgId, entryId: e.id, field: 'amount', oldValue: was.toFixed(2), newValue: '0.00', actionCode: 'SET_ASIDE_DOUBLE', reason: `Same transaction as ${twinId}`, sourceRef, actor: userId });
}
