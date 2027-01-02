import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { CalendarDays, Minus, Plus, Search, X } from 'lucide-react-native';
import { formatKwacha } from 'core';
import type { FeeCatalog, FeeService, FeeTerm } from 'core';
import { hapticTick } from '../../lib/haptics';
import { fonts, type } from '../../theme/tokens';
import { FeesCalendar } from './FeesCalendar';
import { isTermly, PER, UNIT } from './FeesBasket';
import type { Basket } from './FeesBasket';
import { PrimaryButton } from './PrimaryButton';
import { F, FeesFooter, fs, Tick } from './feesUi';

const money = (n: number) => formatKwacha(n);

/** Tiles per column: the strip stays two rows tall however many categories a school adds; the rest slide sideways. */
const ROWS = 2;
const TERM_MONTHS: Record<number, string> = { 1: 'Jan – Apr', 2: 'May – Aug', 3: 'Sep – Dec' };

/** The school's main tuition category: its type decides, and the name only settles ties ("Holiday Tuitions" is not it). */
const tuitionOf = (cats: FeeCatalog['categories']) => {
    const score = (c: FeeCatalog['categories'][number]) => (c.slug === 'tuition' ? 2 : 0) + (/tuition/i.test(c.name) ? 1 : 0);
    return cats.reduce<FeeCatalog['categories'][number] | undefined>((best, c) => (!best || score(c) > score(best) ? c : best), undefined);
};

/** The terms side by side. `chosen` is null until one is picked. */
function Terms({ terms, chosen, onPick }: { terms: FeeTerm[]; chosen: number | null; onPick: (i: number) => void }) {
    return (
        <View style={{ flexDirection: 'row', gap: 8 }} accessibilityRole="radiogroup">
            {terms.map((t, i) => {
                const on = i === chosen;
                return (
                    <Pressable key={t.label} onPress={() => onPick(i)} style={[s.term, on && fs.tabOn]} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={`${t.label}, ${TERM_MONTHS[t.term] ?? ''}`}>
                        <Text style={[s.termName, on && { color: F.blueInk }]}>Term {t.term}</Text>
                        <Text style={fs.small}>{TERM_MONTHS[t.term] ?? ''}</Text>
                        <Text style={fs.small}>{t.year}</Text>
                    </Pressable>
                );
            })}
        </View>
    );
}

/** What the school sells for this child (their grade only), by category. `focus` opens it at one service. */
export function FeesServices({ catalog, basket, setBasket, onDone, focus, bottomInset = 0 }: { catalog: FeeCatalog; basket: Basket; setBasket: (b: Basket) => void; onDone: () => void; focus?: string | null; bottomInset?: number }) {
    const cats = catalog.categories;
    const first = tuitionOf(cats);
    const [cat, setCat] = useState((cats.find((c) => c.items.some((i) => i.id === focus)) ?? first)?.key ?? '');
    const [q, setQ] = useState('');
    const [openCal, setOpenCal] = useState<string | null>(focus ?? null);
    const group = cats.find((c) => c.key === cat) ?? first;
    const term = catalog.terms[basket.termIdx] ?? catalog.terms[0];

    // Picked days belong to one term, so moving to another term lets go of them.
    const forTerm = (idx: number): Basket => {
        if (idx === basket.termIdx) return basket;
        const extras = { ...basket.extras };
        for (const id of Object.keys(basket.days ?? {})) delete extras[id];
        return { ...basket, termIdx: idx, extras, days: {} };
    };
    const pickTerm = (idx: number) => { hapticTick(); setBasket(forTerm(idx)); };
    const setQty = (id: string, n: number) => {
        hapticTick();
        const extras = { ...basket.extras };
        if (n <= 0) delete extras[id]; else extras[id] = n;
        setBasket({ ...basket, extras });
    };
    const setDays = (id: string, d: string[]) => {
        const extras = { ...basket.extras };
        if (d.length) extras[id] = d.length; else delete extras[id];
        setBasket({ ...basket, extras, days: { ...(basket.days ?? {}), [id]: d } });
    };
    // Choosing a term adds the service for it; choosing the same term again takes it off.
    const pickPeriod = (idx: number, id: string) => {
        hapticTick();
        const on = idx === basket.termIdx && (basket.extras[id] ?? 0) > 0;
        const base = forTerm(idx);
        const extras = { ...base.extras };
        if (on) delete extras[id]; else extras[id] = 1;
        setBasket({ ...base, extras });
    };

    if (!cats.length) return <Text style={[fs.quiet, { padding: 20 }]}>This school hasn’t put any services on MoneyWise yet.</Text>;

    const all = cats.flatMap((c) => c.items);
    const needle = q.trim().toLowerCase();
    const shown = needle ? all.filter((it) => `${it.name} ${it.description ?? ''}`.toLowerCase().includes(needle)) : group?.items ?? [];
    const termOnly = !needle && shown.length > 0 && shown.every((it) => isTermly(it.cycle));
    const only = termOnly && shown.length === 1;
    const added = Object.keys(basket.extras).length;
    const subtotal = all.reduce((sum, it) => sum + (basket.extras[it.id] ?? 0) * it.amount, 0);

    // Tuition first, then the school's order.
    const ordered = first ? [first, ...cats.filter((c) => c !== first)] : cats;
    const columns: (typeof ordered)[] = [];
    for (let i = 0; i < ordered.length; i += ROWS) columns.push(ordered.slice(i, i + ROWS));

    const price = (it: FeeService) => <Text style={fs.amount}>{money(it.amount)}<Text style={s.per}> {PER[it.cycle] ?? ''}</Text></Text>;

    return (
        <View style={{ flex: 1 }}>
            <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
                <View style={s.search}>
                    <Search size={16} color={F.faint} />
                    <TextInput value={q} onChangeText={setQ} placeholder="Search fees and services" placeholderTextColor={F.faint} style={s.searchInput} returnKeyType="search" />
                    {!!q && <Pressable onPress={() => setQ('')} hitSlop={12} accessibilityRole="button" accessibilityLabel="Clear search"><X size={16} color={F.quiet} /></Pressable>}
                </View>

                {!needle && cats.length > 1 && (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.strip} contentContainerStyle={{ gap: 8, paddingVertical: 14, paddingHorizontal: 20 }}>
                        {columns.map((col, ci) => (
                            <View key={ci} style={{ gap: 8, width: 132 }}>
                                {col.map((c) => {
                                    const on = c.key === group?.key;
                                    const n = c.items.filter((it) => basket.extras[it.id]).length;
                                    return (
                                        <Pressable key={c.key} onPress={() => { hapticTick(); setCat(c.key); }} style={[s.tile, on && fs.tabOn]} accessibilityRole="tab" accessibilityState={{ selected: on }}>
                                            <Text style={[s.tileText, on && fs.tabTextOn]} numberOfLines={2}>{c.name}</Text>
                                            {n > 0 && <View style={s.badge}><Text style={s.badgeText}>{n}</Text></View>}
                                        </Pressable>
                                    );
                                })}
                            </View>
                        ))}
                    </ScrollView>
                )}

                {!termOnly && shown.length > 0 && catalog.terms.length > 1 && <Terms terms={catalog.terms} chosen={basket.termIdx} onPick={pickTerm} />}

                {!shown.length ? <Text style={[fs.quiet, { textAlign: 'center', paddingVertical: 24 }]}>{needle ? `Nothing matches “${q.trim()}”.` : 'Nothing here yet.'}</Text> : (
                    <View style={fs.panel}>
                        {shown.map((it, i) => {
                            const n = basket.extras[it.id] ?? 0;
                            const on = n > 0;
                            const line = i > 0 && s.hair;
                            if (only) {
                                return (
                                    <View key={it.id} style={{ paddingVertical: 16, gap: 12 }}>
                                        <View style={{ gap: 3 }}><Text style={s.title}>{it.name}</Text>{price(it)}{!!it.description && <Text style={fs.small}>{it.description}</Text>}</View>
                                        <Text style={[s.ask, s.hair]}>Which term are you paying for?</Text>
                                        <Terms terms={catalog.terms} chosen={on ? basket.termIdx : null} onPick={(ti) => pickPeriod(ti, it.id)} />
                                        {on && added > 1 && <Text style={fs.small}>Everything you add for this child is paid for the same term.</Text>}
                                    </View>
                                );
                            }
                            if (isTermly(it.cycle)) {
                                return (
                                    <View key={it.id} style={line}>
                                        <Pressable onPress={() => pickPeriod(basket.termIdx, it.id)} style={s.row} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`${it.name}, ${money(it.amount)} a term`}>
                                            <Tick on={on} />
                                            <View style={{ flex: 1, gap: 2 }}><Text style={[s.option, on && { fontFamily: fonts.bodyBold }]}>{it.name}</Text>{price(it)}</View>
                                        </Pressable>
                                        {on && termOnly && (
                                            <View style={{ gap: 10, paddingBottom: 16 }}>
                                                <Terms terms={catalog.terms} chosen={basket.termIdx} onPick={(ti) => { if (ti !== basket.termIdx) pickPeriod(ti, it.id); }} />
                                                {added > 1 && <Text style={fs.small}>Everything you add for this child is paid for the same term.</Text>}
                                            </View>
                                        )}
                                    </View>
                                );
                            }
                            const daily = it.cycle === 'daily';
                            const unit = UNIT[it.cycle];
                            return (
                                <View key={it.id} style={line}>
                                    <View style={s.row}>
                                        <View style={{ flex: 1, gap: 2 }}>
                                            <Text style={s.option}>{it.name}</Text>
                                            {price(it)}
                                            {!!it.description && <Text style={fs.small} numberOfLines={2}>{it.description}</Text>}
                                        </View>
                                        {daily ? (
                                            <Pressable onPress={() => { hapticTick(); setOpenCal(openCal === it.id ? null : it.id); }} style={[s.pick, on && { backgroundColor: F.tint }]} accessibilityRole="button" accessibilityState={{ expanded: openCal === it.id }} accessibilityLabel={`Pick days for ${it.name}`}>
                                                <CalendarDays size={15} color={on ? F.blue : F.quiet} />
                                                <Text style={[s.pickText, on && { color: F.blueInk, fontFamily: fonts.bodyBold }]}>{on ? `${n} ${n === 1 ? 'day' : 'days'}` : 'Pick days'}</Text>
                                            </Pressable>
                                        ) : !on ? (
                                            <Pressable onPress={() => setQty(it.id, 1)} style={s.pick} accessibilityRole="button" accessibilityLabel={`Add ${it.name}`}><Plus size={15} color={F.quiet} /><Text style={s.pickText}>Add</Text></Pressable>
                                        ) : (
                                            <View style={{ alignItems: 'center', gap: 3 }}>
                                                <View style={[s.pick, { backgroundColor: F.tint, paddingHorizontal: 2, gap: 0 }]}>
                                                    <Pressable onPress={() => setQty(it.id, n - 1)} hitSlop={6} style={s.step} accessibilityRole="button" accessibilityLabel={`Less ${it.name}`}><Minus size={16} color={F.blueInk} /></Pressable>
                                                    <Text style={s.qty}>{n}</Text>
                                                    <Pressable disabled={n >= it.max_quantity} onPress={() => setQty(it.id, n + 1)} hitSlop={6} style={s.step} accessibilityRole="button" accessibilityLabel={`More ${it.name}`}><Plus size={16} color={n >= it.max_quantity ? '#A9C6F5' : F.blueInk} /></Pressable>
                                                </View>
                                                {unit && <Text style={fs.small}>{n === 1 ? unit[0] : unit[1]}</Text>}
                                            </View>
                                        )}
                                    </View>
                                    {daily && term && openCal === it.id && <FeesCalendar key={term.label} term={term.term} year={term.year} selected={basket.days?.[it.id] ?? []} onChange={(d) => setDays(it.id, d)} max={it.max_quantity} />}
                                </View>
                            );
                        })}
                    </View>
                )}
            </ScrollView>

            <FeesFooter inset={bottomInset}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                    <View style={{ flex: 1 }}>
                        <Text style={fs.small}>{added ? `${added} added` : 'Nothing added'}</Text>
                        <Text style={s.subtotal} numberOfLines={1} adjustsFontSizeToFit>{money(subtotal)}</Text>
                    </View>
                    <View style={{ width: 160 }}><PrimaryButton label="Done" onPress={onDone} /></View>
                </View>
            </FeesFooter>
        </View>
    );
}

const s = StyleSheet.create({
    body: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 28, gap: 16 },
    search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 46, paddingHorizontal: 14, borderRadius: 14, backgroundColor: F.tile },
    searchInput: { flex: 1, alignSelf: 'stretch', fontFamily: fonts.body, fontSize: type.title, color: F.ink, padding: 0 },
    // Edge to edge between two hairlines, so tiles slide off the screen and not off the margin.
    strip: { flexGrow: 0, marginHorizontal: -20, borderTopWidth: 1, borderBottomWidth: 1, borderColor: F.hair },
    tile: { height: 44, paddingHorizontal: 8, borderRadius: 14, backgroundColor: F.tile, borderWidth: 1.5, borderBottomWidth: 3, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
    tileText: { fontFamily: fonts.bodyMedium, fontSize: type.caption, lineHeight: 15, color: '#374151', textAlign: 'center' },
    badge: { position: 'absolute', top: -7, right: -5, minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, backgroundColor: F.blue, borderWidth: 1.5, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
    badgeText: { fontFamily: fonts.bodyBold, fontSize: 10, lineHeight: 13, color: '#FFFFFF' },
    title: { fontFamily: fonts.bodyBold, fontSize: type.heading, color: F.ink },
    per: { fontFamily: fonts.body, fontSize: type.body, color: F.quiet },
    ask: { fontFamily: fonts.bodyMedium, fontSize: type.body, color: '#374151', paddingTop: 14 },
    hair: { borderTopWidth: 1, borderTopColor: F.hair },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 13 },
    option: { fontFamily: fonts.bodyMedium, fontSize: type.title, lineHeight: 19, color: F.ink },
    term: { flex: 1, height: 72, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: F.tile, borderWidth: 1.5, borderBottomWidth: 3, borderColor: 'transparent' },
    termName: { fontFamily: fonts.bodyBold, fontSize: type.title, color: F.ink, marginBottom: 1 },
    pick: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 38, paddingHorizontal: 12, borderRadius: 14, backgroundColor: F.tile },
    pickText: { fontFamily: fonts.bodyMedium, fontSize: type.body, color: '#374151' },
    step: { width: 32, height: 34, alignItems: 'center', justifyContent: 'center' },
    qty: { minWidth: 20, textAlign: 'center', fontFamily: fonts.bodyBold, fontSize: type.title, color: F.blueInk },
    subtotal: { fontFamily: fonts.bodyBold, fontSize: 22, color: F.ink },
});
