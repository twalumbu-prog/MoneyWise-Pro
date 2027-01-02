import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Minus, Plus, X } from 'lucide-react-native';
import { formatKwacha } from 'core';
import type { FeeCatalog, FeeQuote } from 'core';
import { hapticTick } from '../../lib/haptics';
import { colors, fonts, type } from '../../theme/tokens';
import { F, FeesAlert, fs, Tick } from './feesUi';

const money = (n: number) => formatKwacha(n);

/** What the parent has ticked: owed lines (with the amount for each), extra services (with how many), and discounts. */
export interface Basket {
    lines: Record<string, number>;
    extras: Record<string, number>;
    /** Days picked on the calendar for daily services (the count is the quantity). */
    days?: Record<string, string[]>;
    discounts: string[];
    /** Which of the catalog's terms a new service is paid for. */
    termIdx: number;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function shortDate(iso: string | null): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
    return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}` : '';
}

export const PER: Record<string, string> = { daily: 'a day', weekly: 'a week', monthly: 'a month', term: 'a term', termly: 'a term', once: 'one time', year: 'a year', yearly: 'a year' };
export const UNIT: Record<string, [string, string]> = { daily: ['day', 'days'], weekly: ['week', 'weeks'], monthly: ['month', 'months'] };

/** Services paid for by the term: chosen once for a term, never "two of them". */
export const isTermly = (cycle: string) => cycle === 'term' || cycle === 'termly';

/** What is being paid for one child: what the school is asking for, what the parent added, and discounts. */
export function FeesBasket({ catalog, basket, setBasket, quote, error, onAdd }: {
    catalog: FeeCatalog; basket: Basket; setBasket: (b: Basket) => void; quote: FeeQuote | null; error: string | null;
    /** Opens the services page, at one service when it is being changed. */
    onAdd: (serviceId?: string) => void;
}) {
    const [editing, setEditing] = useState<string | null>(null);
    const [draft, setDraft] = useState('');
    const { child } = catalog;
    const serviceById = new Map(catalog.categories.flatMap((c) => c.items.map((i) => [i.id, i] as const)));
    const chosen = Object.entries(basket.extras).filter(([, q]) => q > 0);
    const term = catalog.terms[basket.termIdx] ?? catalog.terms[0];
    const saving = (id: string) => quote?.discounts.find((d) => d.id === id && (!d.student_id || d.student_id === child.student_id))?.amount;

    const toggleLine = (id: string, balance: number) => {
        hapticTick();
        const next = { ...basket.lines };
        if (id in next) delete next[id]; else next[id] = balance;
        setEditing(null);
        setBasket({ ...basket, lines: next });
    };
    const commitPart = (id: string, balance: number) => {
        const v = Math.round(Number(draft) * 100) / 100;
        setEditing(null);
        if (!(v > 0)) return;
        setBasket({ ...basket, lines: { ...basket.lines, [id]: Math.min(v, balance) } });
    };
    const setQty = (id: string, q: number) => {
        hapticTick();
        const extras = { ...basket.extras };
        const days = { ...(basket.days ?? {}) };
        if (q <= 0) { delete extras[id]; delete days[id]; } else extras[id] = q;
        setBasket({ ...basket, extras, days });
    };
    const toggleDiscount = (id: string) => {
        hapticTick();
        const on = basket.discounts.includes(id);
        setBasket({ ...basket, discounts: on ? basket.discounts.filter((d) => d !== id) : [...basket.discounts, id] });
    };

    return (
        <View style={{ gap: 24 }}>
            {error && <FeesAlert>{error}</FeesAlert>}

            {child.items.length > 0 && (
                <View style={{ gap: 10 }}>
                    <Text style={fs.section}>Owed to the school</Text>
                    {child.items.map((l) => {
                        const on = l.id in basket.lines;
                        const amt = basket.lines[l.id] ?? l.balance;
                        const part = on && amt < l.balance - 0.005;
                        const due = l.due_date ? (l.overdue ? `Was due ${shortDate(l.due_date)}` : `Due ${shortDate(l.due_date)}`) : '';
                        const meta = [l.term ? `Term ${l.term}${l.year ? ` ${l.year}` : ''}` : l.year ? String(l.year) : '', due].filter(Boolean).join(' · ');
                        return (
                            <View key={l.id} style={[fs.card, on && fs.cardOn]}>
                                <Pressable onPress={() => toggleLine(l.id, l.balance)} style={fs.row} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`${l.name}, ${money(l.balance)}`}>
                                    <Tick on={on} />
                                    <View style={{ flex: 1, gap: 2 }}>
                                        <Text style={fs.name} numberOfLines={2}>{l.name}</Text>
                                        {!!meta && <Text style={fs.small}>{meta}</Text>}
                                    </View>
                                    <View style={{ alignItems: 'flex-end', gap: 2 }}>
                                        <Text style={fs.amount}>{money(amt)}</Text>
                                        {part && <Text style={fs.small}>of {money(l.balance)}</Text>}
                                    </View>
                                </Pressable>
                                {on && (editing === l.id ? (
                                    <View style={s.editRow}>
                                        <TextInput style={s.input} value={draft} onChangeText={setDraft} keyboardType="decimal-pad" autoFocus placeholder={`Up to ${money(l.balance)}`} placeholderTextColor={colors.textFaint} onSubmitEditing={() => commitPart(l.id, l.balance)} accessibilityLabel={`Amount to pay for ${l.name}`} />
                                        <Pressable onPress={() => commitPart(l.id, l.balance)} hitSlop={10} accessibilityRole="button"><Text style={fs.link}>Save</Text></Pressable>
                                    </View>
                                ) : (
                                    <Pressable onPress={() => { setEditing(l.id); setDraft(part ? String(amt) : ''); }} hitSlop={8} accessibilityRole="button" style={s.part}>
                                        <Text style={fs.link}>{part ? 'Change amount' : 'Pay part of it'}</Text>
                                    </Pressable>
                                ))}
                            </View>
                        );
                    })}
                </View>
            )}

            <View style={{ gap: 10 }}>
                <Text style={fs.section}>{child.items.length ? 'Other services' : 'Fees and services'}</Text>
                {!child.items.length && !chosen.length && <Text style={[fs.quiet, { marginTop: -4 }]}>Nothing is owing. You can pay a term ahead, or add transport, meals and more.</Text>}
                {chosen.length > 0 && (
                    <View style={fs.panel}>
                        {chosen.map(([id, q], i) => {
                            const it = serviceById.get(id);
                            if (!it) return null;
                            const unit = UNIT[it.cycle];
                            const daily = it.cycle === 'daily';
                            const termly = isTermly(it.cycle);
                            const what = termly ? term?.label ?? '' : unit ? `${q} ${q === 1 ? unit[0] : unit[1]} at ${money(it.amount)}` : q > 1 ? `${q} at ${money(it.amount)}` : PER[it.cycle] === 'one time' ? 'One-time' : PER[it.cycle] ?? '';
                            return (
                                <View key={id} style={[s.item, i > 0 && s.hair]}>
                                    <View style={s.top}>
                                        <View style={{ flex: 1, gap: 2 }}>
                                            <Text style={fs.name} numberOfLines={2}>{it.name}</Text>
                                            <Text style={fs.small}>{what}</Text>
                                        </View>
                                        <Text style={fs.amount}>{money(it.amount * q)}</Text>
                                    </View>
                                    <View style={s.actions}>
                                        {daily || termly ? (
                                            <Pressable onPress={() => onAdd(id)} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Change ${it.name}`}><Text style={fs.link}>{daily ? 'Change days' : 'Change term'}</Text></Pressable>
                                        ) : (
                                            <View style={s.stepper}>
                                                <Pressable disabled={q <= 1} onPress={() => setQty(id, q - 1)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Less ${it.name}`} style={s.stepBtn}><Minus size={16} color={q <= 1 ? '#C4C9D2' : F.ink} /></Pressable>
                                                <Text style={s.qty}>{q}</Text>
                                                <Pressable disabled={q >= it.max_quantity} onPress={() => setQty(id, q + 1)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`More ${it.name}`} style={s.stepBtn}><Plus size={16} color={q >= it.max_quantity ? '#C4C9D2' : F.ink} /></Pressable>
                                            </View>
                                        )}
                                        <Pressable onPress={() => setQty(id, 0)} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Remove ${it.name}`} style={s.remove}><X size={14} color={F.quiet} /><Text style={s.removeText}>Remove</Text></Pressable>
                                    </View>
                                </View>
                            );
                        })}
                    </View>
                )}
                <Pressable onPress={() => { hapticTick(); onAdd(); }} style={({ pressed }) => [s.add, pressed && { opacity: 0.7 }]} accessibilityRole="button">
                    <Plus size={18} color={F.blue} strokeWidth={2.4} /><Text style={s.addText}>{chosen.length ? 'Add another' : 'Add a service'}</Text>
                </Pressable>
            </View>

            {catalog.discounts.length > 0 && (
                <View style={{ gap: 10 }}>
                    <Text style={fs.section}>Discounts</Text>
                    {catalog.discounts.map((d) => {
                        const on = basket.discounts.includes(d.id);
                        const got = on ? saving(d.id) : undefined;
                        const off = d.type === 'percentage' ? `${d.amount}% off` : `${money(d.amount)} off`;
                        if (!d.eligible) {
                            return (
                                <View key={d.id} style={[s.locked, fs.row]}>
                                    <View style={{ flex: 1, gap: 2 }}><Text style={[fs.name, { color: F.quiet }]}>{d.name}</Text><Text style={fs.small}>{d.reason}</Text></View>
                                    <Text style={fs.small}>{off}</Text>
                                </View>
                            );
                        }
                        return (
                            <Pressable key={d.id} onPress={() => toggleDiscount(d.id)} style={[fs.card, fs.row, on && fs.cardOn]} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                                <Tick on={on} />
                                <View style={{ flex: 1, gap: 2 }}><Text style={fs.name}>{d.name}</Text>{!!d.description && <Text style={fs.small} numberOfLines={3}>{d.description}</Text>}</View>
                                <Text style={[fs.amount, { color: F.good }]}>{got ? `−${money(got)}` : off}</Text>
                            </Pressable>
                        );
                    })}
                    {catalog.discounts.some((d) => d.eligible) && <Text style={fs.small}>The school checks discounts against its own records.</Text>}
                </View>
            )}
        </View>
    );
}

const s = StyleSheet.create({
    part: { alignSelf: 'flex-start', paddingLeft: 48, paddingBottom: 12, marginTop: -4 },
    editRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingLeft: 48, paddingRight: 14, paddingBottom: 12 },
    input: { flex: 1, minWidth: 0, height: 42, borderRadius: 14, borderWidth: 1, borderColor: F.line, paddingHorizontal: 12, fontFamily: fonts.bodyMedium, fontSize: type.title, color: F.ink, backgroundColor: '#FFFFFF' },
    item: { paddingVertical: 14, gap: 12 },
    hair: { borderTopWidth: 1, borderTopColor: F.hair },
    top: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
    actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 24 },
    stepper: { flexDirection: 'row', alignItems: 'center', height: 36, borderRadius: 14, backgroundColor: F.tile, paddingHorizontal: 4 },
    stepBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
    qty: { minWidth: 22, textAlign: 'center', fontFamily: fonts.bodyBold, fontSize: type.title, color: F.ink },
    remove: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    removeText: { fontFamily: fonts.bodyMedium, fontSize: type.body, color: F.quiet },
    add: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 50, borderRadius: 14, backgroundColor: F.tint },
    addText: { fontFamily: fonts.bodyBold, fontSize: type.title, color: F.blueInk },
    locked: { borderRadius: 18, backgroundColor: F.tile },
});
