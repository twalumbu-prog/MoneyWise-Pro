import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet, FlatList, TextInput, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronDown, Sparkles } from 'lucide-react-native';
import { accountService, cashbookService, onboardingService, type Account, type BusinessFindings, type ClassifyPreviewResult } from 'core';
import { colors, fonts, radius } from '../../../theme/tokens';
import { SheetModal } from '../../SheetModal';
import { BrandLogo, type BrandName } from './BrandLogo';
import { Card, Pill, kw, shortDate, text } from './ui';
import { trackCategoriesSaved, trackClassifyRun } from './analytics';

/**
 * Payments, invoices and orders found in a new business's mail, chats and wallet, each with an account picker.
 * "Classify with AI" fills them in; nothing is saved until "Save categories". Saving books a recorded transaction to
 * its account, and every saved category also teaches the business's AI memory.
 */
export interface ClassifyItem {
    id: string;
    /** 'entry' = a recorded transaction (its account can be set); 'captured' = read in mail or chats. */
    kind: 'entry' | 'captured';
    title: string;
    date: string;
    source: string;
    counterparty?: string | null;
    amount: number | null;
    direction: 'in' | 'out' | null;
}

export function classifyItemsFrom(f: BusinessFindings): ClassifyItem[] {
    return [
        ...(f.captured ?? []).map((c): ClassifyItem => ({ id: `c:${c.id}`, kind: 'captured', title: c.summary, date: c.date, source: c.source, counterparty: c.counterparty, amount: c.amount, direction: c.direction })),
        ...f.transactions.map((t): ClassifyItem => ({ id: `e:${t.id}`, kind: 'entry', title: t.description, date: t.date, source: 'Wallet', counterparty: null, amount: t.amount, direction: t.direction })),
    ];
}

const LOGOS: Record<string, BrandName> = { Gmail: 'gmail', Facebook: 'facebook', Instagram: 'instagram', WhatsApp: 'whatsapp' };
const INCOME_SIDE = ['INCOME', 'EQUITY', 'LIABILITY'];
const SPEND_SIDE = ['EXPENSE', 'EQUITY', 'ASSET', 'LIABILITY'];

export interface SavedCategory { item: ClassifyItem; accountId: string; accountName: string }

export function ClassifyList({ items, onSaved, onError }: {
    items: ClassifyItem[];
    onSaved?: (saved: SavedCategory[]) => void;
    onError?: (message: string | null) => void;
}) {
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [picks, setPicks] = useState<Record<string, string>>({});
    const [ai, setAi] = useState<Record<string, ClassifyPreviewResult>>({});
    const [classifying, setClassifying] = useState(false);
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState<Record<string, string>>({});
    const [picking, setPicking] = useState<ClassifyItem | null>(null);

    useEffect(() => { accountService.getAll().then(setAccounts).catch(() => setAccounts([])); }, []);

    const options = useMemo(() => {
        const active = accounts.filter((a) => a.is_active !== false);
        const side = (dir: ClassifyItem['direction']) => (dir ? active.filter((a) => (dir === 'in' ? INCOME_SIDE : SPEND_SIDE).includes(a.type)) : [...active])
            .sort((a, b) => Number(dir === 'in' ? a.type !== 'INCOME' : a.type !== 'EXPENSE') - Number(dir === 'in' ? b.type !== 'INCOME' : b.type !== 'EXPENSE') || a.name.localeCompare(b.name));
        return { in: side('in'), out: side('out'), any: side(null) };
    }, [accounts]);

    const nameOf = (id?: string) => accounts.find((a) => a.id === id)?.name ?? '';
    const describe = (i: ClassifyItem) => [i.title, i.counterparty].filter(Boolean).join(' — ');

    const classify = async () => {
        setClassifying(true); onError?.(null);
        const t0 = Date.now();
        try {
            const results = await onboardingService.classifyPreview(items.map((i) => ({ id: i.id, description: describe(i), amount: i.amount ?? 0, direction: i.direction })));
            trackClassifyRun({ items: items.length, classified: results.filter((r) => r.accountId).length, ms: Date.now() - t0 });
            setAi(Object.fromEntries(results.map((r) => [r.id, r])));
            // Fill only the ones nobody has chosen yet.
            setPicks((p) => ({ ...Object.fromEntries(results.filter((r) => r.accountId).map((r) => [r.id, r.accountId as string])), ...p }));
            if (!results.some((r) => r.accountId)) onError?.('The AI wasn’t sure about these. Pick the categories yourself; it learns from what you choose.');
        } catch (e: any) {
            trackClassifyRun({ items: items.length, classified: 0, ms: Date.now() - t0, failed: true });
            onError?.(e?.message || 'Could not classify those payments.');
        }
        setClassifying(false);
    };

    const pending = items.filter((i) => picks[i.id] && picks[i.id] !== saved[i.id]);
    const save = async () => {
        setSaving(true); onError?.(null);
        try {
            const done: SavedCategory[] = [];
            for (const it of pending) {
                if (it.kind === 'entry') await cashbookService.setEntryAccount(it.id.slice(2), picks[it.id]);
                done.push({ item: it, accountId: picks[it.id], accountName: nameOf(picks[it.id]) });
            }
            await onboardingService.classifyConfirm(done.map((d) => ({ description: describe(d.item), accountId: d.accountId })));
            trackCategoriesSaved(done.length, done.filter((d) => ai[d.item.id]?.accountId && ai[d.item.id]?.accountId !== d.accountId).length);
            setSaved((s) => ({ ...s, ...Object.fromEntries(done.map((d) => [d.item.id, d.accountId])) }));
            onSaved?.(done);
        } catch (e: any) { onError?.(e?.message || 'Could not save those categories.'); }
        setSaving(false);
    };

    if (!items.length) return null;
    return (
        <View style={{ gap: 10 }}>
            <Text style={text.small}>Pick a category for each, or let the AI do it.</Text>
            <View style={{ alignSelf: 'flex-start' }}>
                <Pill tone="blue" label={classifying ? 'Classifying…' : 'Classify with AI'} icon={<Sparkles size={14} color="#FFFFFF" />} busy={classifying} disabled={!accounts.length} onPress={() => void classify()} />
            </View>
            {items.map((it) => {
                const s = ai[it.id];
                return (
                    <Card key={it.id} style={{ padding: 14, gap: 8 }}>
                        <View style={{ flexDirection: 'row', gap: 10 }}>
                            <View style={{ flex: 1 }}>
                                <Text style={text.body} numberOfLines={2}>{it.title}</Text>
                                <View style={styles.source}>
                                    <Text style={styles.meta}>{shortDate(it.date)} ·</Text>
                                    {LOGOS[it.source] && <BrandLogo name={LOGOS[it.source]} size={13} />}
                                    <Text style={[styles.meta, { flexShrink: 1 }]} numberOfLines={1}>{it.source}{it.counterparty ? ` · ${it.counterparty}` : ''}</Text>
                                </View>
                            </View>
                            {it.amount != null && (
                                <Text style={[text.bold, it.direction === 'in' && { color: '#047857' }]}>{it.direction === 'in' ? '+' : it.direction === 'out' ? '−' : ''}{kw(it.amount)}</Text>
                            )}
                        </View>
                        <Pressable onPress={() => setPicking(it)} style={styles.select} accessibilityRole="button" accessibilityLabel={`Category for ${it.title}`}>
                            <Text style={[text.body, { flex: 1 }, !picks[it.id] && { color: colors.textFaint }]} numberOfLines={1}>{nameOf(picks[it.id]) || 'Select account…'}</Text>
                            <ChevronDown size={16} color={colors.textFaint} />
                        </Pressable>
                        {saved[it.id] && saved[it.id] === picks[it.id] ? (
                            <Text style={[styles.meta, { color: '#047857' }]}>Saved</Text>
                        ) : s?.accountId && picks[it.id] === s.accountId ? (
                            <Text style={[styles.meta, { color: colors.blue }]} numberOfLines={2}>Suggested by AI · {Math.round(s.confidence * 100)}%{s.reasoning ? ` — ${s.reasoning}` : ''}</Text>
                        ) : s && !s.accountId && !picks[it.id] ? (
                            <Text style={styles.meta}>{s.reasoning || 'The AI couldn’t decide this one.'} Pick a category yourself; it learns from your choice.</Text>
                        ) : null}
                    </Card>
                );
            })}
            {pending.length > 0 && (
                <View style={{ alignSelf: 'flex-start' }}>
                    <Pill tone="black" label={`Save ${pending.length === 1 ? 'category' : `${pending.length} categories`}`} busy={saving} onPress={() => void save()} />
                </View>
            )}
            <AccountPickerSheet
                visible={!!picking}
                accounts={picking?.direction ? options[picking.direction] : options.any}
                onClose={() => setPicking(null)}
                onPick={(id) => { if (picking) setPicks((p) => ({ ...p, [picking.id]: id })); setPicking(null); }}
            />
        </View>
    );
}

function AccountPickerSheet({ visible, accounts, onClose, onPick }: { visible: boolean; accounts: Account[]; onClose: () => void; onPick: (id: string) => void }) {
    const insets = useSafeAreaInsets();
    const { height } = useWindowDimensions();
    const [query, setQuery] = useState('');
    useEffect(() => { if (visible) setQuery(''); }, [visible]);
    const q = query.trim().toLowerCase();
    return (
        <SheetModal visible={visible} onRequestClose={onClose}>
            <View style={[styles.sheet, { height: height * 0.7, paddingBottom: Math.max(insets.bottom, 16) }]}>
                <TextInput value={query} onChangeText={setQuery} placeholder="Search accounts" placeholderTextColor={colors.textFaint} style={styles.search} />
                <FlatList
                    data={q ? accounts.filter((a) => a.name.toLowerCase().includes(q)) : accounts}
                    keyExtractor={(a) => a.id}
                    keyboardShouldPersistTaps="handled"
                    ListEmptyComponent={<Text style={[text.small, { paddingVertical: 16 }]}>No accounts found.</Text>}
                    renderItem={({ item }) => (
                        <Pressable onPress={() => onPick(item.id)} style={styles.accountRow} accessibilityRole="button">
                            <Text style={[text.body, { flex: 1 }]}>{item.name}</Text>
                            <Text style={styles.meta}>{item.type.charAt(0) + item.type.slice(1).toLowerCase()}</Text>
                        </Pressable>
                    )}
                />
            </View>
        </SheetModal>
    );
}

const styles = StyleSheet.create({
    source: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3 },
    meta: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted },
    select: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 12, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong },
    sheet: { backgroundColor: colors.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: 20 },
    search: { minHeight: 46, borderRadius: radius.md, backgroundColor: colors.canvas, paddingHorizontal: 14, fontFamily: fonts.body, fontSize: 15, color: colors.text, marginBottom: 8 },
    accountRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, borderBottomWidth: 1, borderColor: colors.border },
});
