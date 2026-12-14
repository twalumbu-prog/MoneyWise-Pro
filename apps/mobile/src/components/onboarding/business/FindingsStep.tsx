import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Image, ActivityIndicator } from 'react-native';
import { Check, Sparkles } from 'lucide-react-native';
import { onboardingService, type BusinessFindings } from 'core';
import { colors, fonts, radius } from '../../../theme/tokens';
import { ProviderLogo } from '../personal/moneyUi';
import { AnimatedCheckbox } from '../personal/AnimatedCheckbox';
import { BrandLogo, isBrand } from './BrandLogo';
import { ClassifyList, classifyItemsFrom } from './ClassifyList';
import { BizShell, Card, Pill, kw, text, type Shell } from './ui';
import { trackFindingsOpened, trackFirstLookRetried, trackFirstLookShown } from './analytics';

type Found = NonNullable<BusinessFindings['sources']>[number];
type Tab = 'payments' | 'contacts' | 'banks' | 'bills';

const sourceLine = (s: Found) => {
    const items = s.kind === 'gmail' ? `${s.items} email${s.items === 1 ? '' : 's'}` : `${s.items} message${s.items === 1 ? '' : 's'}`;
    if (s.state === 'error') return s.error || 'Something went wrong. Reconnect it in Settings.';
    if (s.state === 'looking') return 'Taking a first look…';
    if (s.state === 'syncing') return `${items} in so far · the rest is syncing in the background`;
    if (s.kind === 'whatsapp' && s.items === 0) return 'Connected · new chats are recorded as they arrive';
    return `Up to date · ${items}`;
};
const CADENCE: Record<string, string> = { WEEKLY: 'Every week', BIWEEKLY: 'Every two weeks', MONTHLY: 'Every month', QUARTERLY: 'Every quarter', YEARLY: 'Every year' };
/** How long the page keeps checking for the background sync (every 5 s). */
const WATCH_MS = 3 * 60_000;

export function StepFirstFindings({ shell, onSave }: {
    shell: Shell;
    onSave: (data: { transactions: number; bills: number; captured: number; contacts: number; banks: string[]; billKeys: string[] }) => void;
}) {
    const [f, setF] = useState<BusinessFindings | null>(null);
    const [failed, setFailed] = useState(false);
    const [watching, setWatching] = useState(true);
    const [attempt, setAttempt] = useState(0);
    const [slow, setSlow] = useState(false);
    const [open, setOpen] = useState<Tab | null>(null);
    const [classifyError, setClassifyError] = useState<string | null>(null);
    const [excluded, setExcluded] = useState<{ banks: string[]; bills: string[] }>({ banks: [], bills: [] });
    const toggle = (k: 'banks' | 'bills', v: string) => setExcluded((e) => ({ ...e, [k]: e[k].includes(v) ? e[k].filter((x) => x !== v) : [...e[k], v] }));

    // A quick first look shows something straight away; then keep checking while the rest syncs.
    useEffect(() => {
        let stop = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const started = Date.now();
        setFailed(false); setWatching(true); setSlow(false);
        const slowTimer = setTimeout(() => { if (!stop) setSlow(true); }, 30_000);
        const busy = (r: BusinessFindings) => (r.sources ?? []).some((x) => x.state === 'looking' || x.state === 'syncing') || (!r.sources && r.totalRecorded === 0);
        let reported = false;
        const show = (r: BusinessFindings) => {
            if (stop) return;
            if (!reported && !busy(r)) {
                reported = true;
                trackFirstLookShown({ payments: r.totalRecorded + (r.captured?.length ?? 0), contacts: r.contacts?.length ?? 0, sources: r.sources?.length ?? 0, sourcesWithError: (r.sources ?? []).filter((x) => x.state === 'error').length, waitedMs: Date.now() - started });
            }
            setF(r);
            if (busy(r) && Date.now() - started < WATCH_MS) timer = setTimeout(() => void onboardingService.getFindings().then(show).catch(() => undefined), 5000);
            else setWatching(false);
        };
        if (attempt > 0) trackFirstLookRetried();
        onboardingService.firstLook(attempt > 0)
            .catch(() => onboardingService.getFindings())
            .then(show)
            .catch(() => { if (!stop) setFailed(true); });
        return () => { stop = true; clearTimeout(timer); clearTimeout(slowTimer); };
    }, [attempt]);

    const captured = f?.captured ?? [];
    const contacts = f?.contacts ?? [];
    const sources = f?.sources ?? [];
    const syncing = watching && sources.some((x) => x.state === 'looking' || x.state === 'syncing');
    const tiles: { k: Tab; n: number; l: string }[] = f ? [
        { k: 'payments', n: f.totalRecorded + captured.length, l: 'payments and orders found' },
        { k: 'contacts', n: contacts.length, l: 'customers and suppliers' },
        { k: 'banks', n: f.providers.length, l: 'banks and networks' },
        { k: 'bills', n: f.bills.length, l: 'regular payments' },
    ] : [];
    const empty = f && f.totalRecorded === 0 && !captured.length && !contacts.length && !f.providers.length && !f.bills.length;

    return (
        <BizShell
            shell={shell}
            onContinue={() => onSave({
                transactions: f?.totalRecorded ?? 0, bills: f?.bills.length ?? 0, captured: captured.length, contacts: contacts.length,
                banks: (f?.providers ?? []).map((p) => p.code).filter((c) => !excluded.banks.includes(c)),
                billKeys: (f?.bills ?? []).map((b) => b.key).filter((k) => !excluded.bills.includes(k)),
            })}
        >
            {!f && !failed && (
                <Card>
                    <View style={styles.row}><ActivityIndicator color={colors.blue} /><Text style={text.bold}>Taking a first look…</Text></View>
                    <Text style={[text.small, { marginTop: 6 }]}>Reading today’s emails and your latest chats. This takes a few seconds — everything older keeps syncing in the background.</Text>
                </Card>
            )}
            {failed && (
                <Card style={{ gap: 10 }}>
                    <Text style={text.bold}>We couldn’t take a look right now</Text>
                    <Text style={text.small}>Nothing is lost. Try again, or carry on and everything will appear in your books as it syncs.</Text>
                    <View style={{ alignSelf: 'flex-start' }}><Pill label="Try again" onPress={() => { setF(null); setAttempt((n) => n + 1); }} /></View>
                </Card>
            )}
            {f && (
                <View style={{ gap: 16 }}>
                    {f.profile && (f.profile.pictureUrl || f.profile.about) ? (
                        <Card style={styles.row}>
                            {f.profile.pictureUrl ? <Image source={{ uri: f.profile.pictureUrl }} style={styles.picture} /> : <Sparkles size={22} color={colors.textMuted} />}
                            <View style={{ flex: 1 }}>
                                <Text style={text.bold} numberOfLines={1}>{f.profile.name || 'Your business'}</Text>
                                <Text style={text.small} numberOfLines={2}>{f.profile.about || 'Logo found — we’ll use it on your store, invoices and receipts.'}</Text>
                            </View>
                        </Card>
                    ) : null}

                    {sources.length > 0 && (
                        <Card style={{ gap: 12 }}>
                            {sources.map((x) => (
                                <View key={x.id} style={styles.row}>
                                    {isBrand(x.kind) ? <BrandLogo name={x.kind} size={22} /> : <View style={styles.dot} />}
                                    <View style={{ flex: 1 }}>
                                        <Text style={text.body} numberOfLines={1}>{x.label}</Text>
                                        <Text style={[text.small, x.state === 'error' && { color: colors.danger }]}>{sourceLine(x)}</Text>
                                    </View>
                                    {x.state === 'error' ? <Pill label="Try again" onPress={() => setAttempt((n) => n + 1)} />
                                        : x.state === 'looking' || (x.state === 'syncing' && watching) ? <ActivityIndicator color={colors.textFaint} />
                                        : x.state === 'live' ? <Check size={18} color="#047857" /> : null}
                                </View>
                            ))}
                        </Card>
                    )}
                    {slow && syncing && <Text style={text.small}>This is taking longer than usual. You don’t have to wait: press Continue and it keeps syncing while you finish setting up.</Text>}

                    <View style={styles.tiles}>
                        {tiles.map((x) => (
                            <Pressable
                                key={x.k}
                                disabled={!x.n}
                                onPress={() => { if (open !== x.k) trackFindingsOpened(x.k, x.n); setOpen(open === x.k ? null : x.k); }}
                                style={[styles.tile, open === x.k && { borderColor: '#000000' }]}
                                accessibilityRole="button"
                                accessibilityState={{ expanded: open === x.k, disabled: !x.n }}
                            >
                                <Text style={styles.count}>{x.n}</Text>
                                <Text style={text.small}>{x.l}</Text>
                                {x.n > 0 && <Text style={[text.link, { marginTop: 6 }]}>{open === x.k ? 'Hide' : 'View'}</Text>}
                            </Pressable>
                        ))}
                    </View>

                    {open === 'payments' && (
                        <View style={{ gap: 10 }}>
                            <ClassifyList items={classifyItemsFrom(f)} onError={setClassifyError} />
                            {classifyError && <Text style={text.error}>{classifyError}</Text>}
                            {f.totalRecorded > f.transactions.length && <Text style={text.small}>And {f.totalRecorded - f.transactions.length} more in your books.</Text>}
                        </View>
                    )}
                    {open === 'contacts' && (
                        <Card style={{ gap: 12 }}>
                            {contacts.map((c) => (
                                <View key={c.name} style={styles.row}>
                                    <Text style={[text.body, { flex: 1 }]} numberOfLines={1}>{c.name}</Text>
                                    <Text style={styles.meta}>{c.role === 'contact' ? '' : `${c.role[0].toUpperCase()}${c.role.slice(1)} · `}{c.source}</Text>
                                </View>
                            ))}
                        </Card>
                    )}
                    {open === 'banks' && (
                        <Card style={{ gap: 12 }}>
                            {f.providers.map((p) => {
                                const on = !excluded.banks.includes(p.code);
                                const mobile = ['AIRTEL', 'MTN', 'ZAMTEL'].includes(p.code);
                                return (
                                    <Pressable key={p.code} onPress={() => toggle('banks', p.code)} style={styles.row} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                                        <AnimatedCheckbox checked={on} />
                                        <ProviderLogo type={mobile ? 'MOBILE_MONEY' : 'BANK'} code={p.code} name={p.name} size={28} />
                                        <Text style={[text.body, { flex: 1 }]} numberOfLines={1}>{p.name}</Text>
                                    </Pressable>
                                );
                            })}
                            <Text style={styles.meta}>Seen in your mailbox. Untick any you don’t use for the business.</Text>
                        </Card>
                    )}
                    {open === 'bills' && (
                        <Card style={{ gap: 12 }}>
                            {f.bills.map((b) => {
                                const on = !excluded.bills.includes(b.key);
                                return (
                                    <Pressable key={b.key} onPress={() => toggle('bills', b.key)} style={styles.row} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                                        <AnimatedCheckbox checked={on} />
                                        <View style={{ flex: 1 }}>
                                            <Text style={text.body} numberOfLines={1}>{b.title}</Text>
                                            <Text style={styles.meta}>{CADENCE[b.cadence] ?? b.cadence}</Text>
                                        </View>
                                        {b.amount > 0 && <Text style={text.bold}>{kw(b.amount)}</Text>}
                                    </Pressable>
                                );
                            })}
                            <Text style={styles.meta}>Ticked ones are suggested when you set up your regular payments.</Text>
                        </Card>
                    )}
                    {empty && (
                        <Card>
                            <Text style={text.bold}>{syncing ? 'Still syncing…' : 'Nothing yet — that’s normal'}</Text>
                            <Text style={[text.small, { marginTop: 4 }]}>{syncing ? 'You can carry on — syncing keeps going while you finish setting up.' : 'New payments are recorded as they arrive. We’ll email you when the first ones are in.'}</Text>
                        </Card>
                    )}
                    {!empty && syncing && <Text style={text.small}>More is coming in. You can carry on — syncing keeps going while you finish setting up.</Text>}
                </View>
            )}
        </BizShell>
    );
}

const styles = StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    picture: { width: 48, height: 48, borderRadius: 14 },
    dot: { width: 22, height: 22, borderRadius: 6, backgroundColor: colors.canvas },
    tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    tile: { width: '47%', flexGrow: 1, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: 14 },
    count: { fontFamily: fonts.bodyBold, fontSize: 24, color: colors.text },
    meta: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted },
});
