import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView, TextInput, ActivityIndicator, Keyboard, KeyboardAvoidingView, Platform, useWindowDimensions, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Search, X, Check, ChevronDown, ChevronUp, Plus, Contact } from 'lucide-react-native';
import { formatKwacha } from 'core';
import type { Account, HeldPerson } from 'core';
import { colors, fonts, radius } from '../../theme/tokens';
import { SheetModal } from '../SheetModal';
import { AccountGlyph } from '../AccountGlyph';
import { AnimatedCheck } from '../auth/AnimatedCheck';
import { OutlineWalletLogo } from '../home/OutlineWalletLogo';
import { hapticTick } from '../../lib/haptics';
import { ContactSuggestions, ContactPickerSheet, useContactBook } from '../payments/ContactPicker';
import { Fold, FOLD_MS } from './Fold';
import { ASK_NAME, KIND_EMOJI, KIND_HINT, NOTHING_PICKED, cashMissing, plainName, toNumber, type CashLine, type FormKind, type KindKey, type Picked } from './reviewDraft';

/** The choices whose answer is a person or employer, so the phone's contacts can help. */
const FROM_CONTACTS: KindKey[] = ['LOAN_REPAID', 'LOAN_GIVEN', 'LOAN_RECEIVED', 'REPAYMENT_RECEIVED'];

export interface TransferTarget { id: string; name: string; provider_type?: string | null; provider_name?: string | null }

interface Props {
    kinds: FormKind[];
    value: Picked;
    amount: number;
    isIn: boolean;
    walletName: string;
    /** The accounts of the right type, most likely first; the first `likely` of them go under "Most likely". */
    accounts: Account[];
    likely: number;
    accountsLoading: boolean;
    targets: TransferTarget[];
    targetsLoading: boolean;
    /** The name read from the message, offered for the choices that ask for one. */
    messageName: string | null;
    /** People money has been held for before. */
    people: HeldPerson[];
    onPick: (p: Picked) => void;
    onClose: () => void;
}

/**
 * The pop-up that says what a transaction was. First the types (Expense, Loan given, ...) as rows. Choosing one lifts it to
 * the top, folds the others away and cascades what it needs underneath: a search bar and the accounts, most likely first,
 * for Expense and Other income; the person's own accounts for a transfer; a name for a loan, salary or gift. Choosing the
 * answer closes it. Opened again with "Change", it starts at the type already chosen.
 */
export function CategorySheet({ visible, ...props }: Props & { visible: boolean }) {
    // A new body each time it opens, so a search or a half-typed name from last time is gone.
    const [opened, setOpened] = useState({ visible, n: 0 });
    if (opened.visible !== visible) setOpened({ visible, n: opened.n + (visible ? 1 : 0) });
    return (
        <SheetModal visible={visible} onRequestClose={props.onClose}>
            <Body key={opened.n} {...props} />
        </SheetModal>
    );
}

/** How far under the status bar the page's progress bar ends, plus a little air: where the pop-up's top sits. */
const BELOW_PROGRESS = 90;

function Body({ kinds, value, amount, isIn, walletName, accounts, likely, accountsLoading, targets, targetsLoading, messageName, people, onPick, onClose }: Props) {
    const insets = useSafeAreaInsets();
    // Something already chosen in full opens as the list, ticked; a choice still missing its account or name opens on it.
    const [open, setOpen] = useState<KindKey | null>(() => {
        const answered = value.kind === 'CASH' ? !cashMissing(value, amount, accounts.length > 0) : !!(value.accountId || value.transferId || value.who.trim());
        return answered ? null : value.kind;
    });
    const [query, setQuery] = useState('');
    const [who, setWho] = useState(value.who);
    const [purpose, setPurpose] = useState(value.purpose);
    const [lines, setLines] = useState<CashLine[]>(value.lines.length ? value.lines : [{ key: 0, amount: String(Math.round(amount * 100) / 100), accountId: null, note: '' }]);
    const [notSpent, setNotSpent] = useState(value.notSpent);
    const nextKey = useRef(Math.max(0, ...lines.map((l) => l.key)) + 1);


    // One height whatever is showing: from just under the page's progress bar to the foot of the screen (less the keyboard).
    const screen = useWindowDimensions().height;
    const [keyboard, setKeyboard] = useState(0);
    useEffect(() => {
        const ios = Platform.OS === 'ios';
        const shown = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e) => setKeyboard(e.endCoordinates.height));
        const hidden = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboard(0));
        return () => { shown.remove(); hidden.remove(); };
    }, []);
    const height = screen - keyboard - insets.top - BELOW_PROGRESS;
    const bottom = keyboard ? 2 : Math.max(insets.bottom, 16) + 8;
    // The accounts scroll inside their card: it gets the sheet, less the handle, title, type row and the gaps around them.
    const listHeight = Math.max(160, height - 128 - bottom);

    // Choosing folds everything back to the list of types, showing what was chosen, then the pop-up closes.
    const [done, setDone] = useState(false);
    const closer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => { if (closer.current) clearTimeout(closer.current); }, []);
    const pick = (p: Partial<Picked>, as: KindKey | null = open) => {
        hapticTick();
        Keyboard.dismiss();
        onPick({ ...NOTHING_PICKED, kind: as, ...p });
        setOpen(null);
        setDone(true);
        closer.current = setTimeout(onClose, FOLD_MS + 250);
    };
    const chosenDetail = (): string | null => {
        const account = accounts.find((a) => a.id === value.accountId);
        if (account) return plainName(account.name);
        if (value.transferId) return targets.find((t) => t.id === value.transferId)?.name ?? null;
        if (value.kind === 'CASH') return value.notSpent ? 'Not spent yet' : value.lines.map((l) => accounts.find((a) => a.id === l.accountId)?.name).filter((n): n is string => !!n).map(plainName).join(', ') || null;
        return value.who || null;
    };
    // Typing a name searches the phone's contacts as you go; the button beside it opens the whole list.
    const contacts = useContactBook(true);
    const [picking, setPicking] = useState(false);

    const toggle = (k: KindKey) => {
        hapticTick();
        setQuery('');
        if (open === k) { Keyboard.dismiss(); setOpen(null); return; }
        if (k !== value.kind) { setWho(''); setPurpose(''); }
        setOpen(k);
    };

    const q = query.trim().toLowerCase();
    const found = useMemo(() => (q ? accounts.filter((a) => a.name.toLowerCase().includes(q)) : accounts), [accounts, q]);
    const foundTargets = q ? targets.filter((t) => t.name.toLowerCase().includes(q)) : targets;
    const searchable = open === 'TRANSFER' && targets.length > 6;

    const search = (placeholder: string) => (
        <View style={styles.search}>
            <Search size={16} color={colors.textFaint} />
            <TextInput style={styles.searchInput} value={query} onChangeText={setQuery} placeholder={placeholder} placeholderTextColor={colors.textFaint} autoCorrect={false} returnKeyType="search" accessibilityLabel={placeholder} />
            {!!query && <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear search"><X size={15} color={colors.textFaint} /></Pressable>}
        </View>
    );
    const accountRow = (a: Account) => {
        const on = value.kind === open && value.accountId === a.id;
        return (
            <Pressable key={a.id} onPress={() => pick({ accountId: a.id })} style={({ pressed }) => [styles.option, on && styles.optionOn, pressed && { opacity: 0.6 }]} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={plainName(a.name)}>
                <View style={styles.glyph}><AccountGlyph name={a.name} type={a.type} size={18} /></View>
                <Text style={[styles.optionText, on && styles.optionTextOn]} numberOfLines={1}>{plainName(a.name)}</Text>
                {on && <Check size={18} color={colors.blue} />}
            </Pressable>
        );
    };

    const setLine = (key: number, patch: Partial<CashLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    const left = Math.round((amount - lines.reduce((s, l) => s + toNumber(l.amount), 0)) * 100) / 100;
    const cashWaits = cashMissing({ lines, notSpent }, amount, accounts.length > 0);
    const nameOk = who.trim().length >= 2;
    const doneName = <Pressable onPress={() => pick({ who: who.trim() })} disabled={!nameOk} style={[styles.done, !nameOk && { opacity: 0.45 }]} accessibilityRole="button"><Text style={styles.doneText}>Done</Text></Pressable>;

    // Held money: who (typed, picked from before, or from contacts), then what it is for.
    const typed = who.trim().toLowerCase();
    const known = people.some((x) => x.name.toLowerCase() === typed);
    const before = known ? [] : people.filter((x) => x.name.toLowerCase().includes(typed)).slice(0, 5);
    const [fromContacts, setFromContacts] = useState('');
    const usePerson = (x: HeldPerson) => { hapticTick(); setWho(x.name); if (!purpose.trim() && x.purpose) setPurpose(x.purpose); };
    const useContact = (name: string) => { hapticTick(); setWho(name); setFromContacts(name); };
    const saveHeld = () => pick({ who: who.trim(), purpose: purpose.trim() }, 'PASS');
    const doneHeld = <Pressable onPress={saveHeld} disabled={!nameOk} style={[styles.done, !nameOk && { opacity: 0.45 }]} accessibilityRole="button"><Text style={styles.doneText}>Done</Text></Pressable>;
    const whoTitle = isIn ? 'Who gave you this money?' : 'Whose money was it?';

    return (
        <KeyboardAvoidingView behavior="padding" style={styles.wrap} pointerEvents="box-none">
            <View style={[styles.sheet, { height }]} pointerEvents={done ? 'none' : 'auto'}>
                <View style={styles.handle} />
                <View style={styles.header}>
                    <Text style={styles.title} accessibilityRole="header">Categorise this transaction</Text>
                    <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close"><X size={20} color={colors.textMuted} /></Pressable>
                </View>

                <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={[styles.list, { paddingBottom: bottom }]}>
                    {kinds.map((k) => {
                        const on = open === k.key;
                        const detail = !on && value.kind === k.key ? chosenDetail() : null;
                        const hint = k.hint ?? (k.key === 'TRANSFER' ? (isIn ? 'Moved in from another account of yours.' : 'Moved to another account of yours.') : KIND_HINT[k.key]);
                        return (
                            // The others fold away as this one unfolds, and back again once something is chosen.
                            <Fold key={k.key} open={!open || on}>
                                <View style={styles.gap}>
                                    <View style={styles.kind}>
                                        <Pressable onPress={() => toggle(k.key)} style={({ pressed }) => [styles.head, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityState={{ expanded: on, selected: value.kind === k.key }} accessibilityLabel={on ? `${k.label}. Show the other types` : detail || hint ? `${k.label}, ${detail || hint}` : k.label}>
                                            <Text style={styles.kindEmoji}>{KIND_EMOJI[k.key]}</Text>
                                            <View style={{ flex: 1 }}>
                                                <Text style={[styles.kindText, (on || !!detail) && styles.kindTextOn]}>{k.label}</Text>
                                                {detail ? <Text style={styles.kindDetail} numberOfLines={1}>{detail}</Text> : !on && !!hint && <Text style={styles.kindDetail}>{hint}</Text>}
                                            </View>
                                            {on ? <ChevronUp size={18} color={colors.text} /> : value.kind === k.key && !open ? <AnimatedCheck checked /> : <ChevronDown size={18} color={colors.textFaint} />}
                                        </Pressable>
                                            <Fold open={on} appear>
                                                <View style={[styles.panel, { height: listHeight }]}>
                        {!!k.category && (
                            <View style={{ flex: 1 }}>
                                {search('Search for an account')}
                                <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 14 }}>
                                {accountsLoading ? <ActivityIndicator style={{ marginTop: 24 }} color={colors.blue} />
                                    : accounts.length === 0 ? (
                                        <View style={{ gap: 14 }}>
                                            <Text style={styles.hint}>You have no accounts of this kind yet. It will go under a general one.</Text>
                                            <Pressable onPress={() => pick({}, k.key)} style={styles.done} accessibilityRole="button"><Text style={styles.doneText}>Use {k.label}</Text></Pressable>
                                        </View>
                                    ) : q ? (found.length ? found.map(accountRow) : <Text style={[styles.hint, styles.none]}>No account matches “{query.trim()}”.</Text>)
                                        : (
                                            <>
                                                {likely > 0 && <Text style={styles.section}>Most likely</Text>}
                                                {found.slice(0, likely).map(accountRow)}
                                                {likely > 0 && found.length > likely && <Text style={styles.section}>All accounts</Text>}
                                                {found.slice(likely).map(accountRow)}
                                            </>
                                        )}
                            </ScrollView>
                            </View>
                        )}

                        {k.key === 'TRANSFER' && (
                            <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 14 }}>
                                {searchable && search('Search your accounts')}
                                <Text style={styles.section}>{isIn ? 'Which account did it come from?' : 'Which account did it go to?'}</Text>
                                {foundTargets.map((t) => {
                                    const on = value.kind === 'TRANSFER' && value.transferId === t.id;
                                    return (
                                        <Pressable key={t.id} onPress={() => pick({ transferId: t.id })} style={({ pressed }) => [styles.option, on && styles.optionOn, pressed && { opacity: 0.6 }]} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={t.name}>
                                            <View style={styles.glyph}><OutlineWalletLogo name={t.name} providerType={t.provider_type} providerName={t.provider_name} size={24} /></View>
                                            <Text style={[styles.optionText, on && styles.optionTextOn]} numberOfLines={1}>{t.name}</Text>
                                            {on && <Check size={18} color={colors.blue} />}
                                        </Pressable>
                                    );
                                })}
                                {targetsLoading ? <ActivityIndicator style={{ marginTop: 16 }} color={colors.blue} /> : !foundTargets.length && <Text style={[styles.hint, styles.none]}>{q ? `No account matches “${query.trim()}”.` : 'You have no other account to move money between yet.'}</Text>}
                            </ScrollView>
                        )}

                        {!!ASK_NAME[k.key] && (
                            <View style={{ flex: 1, gap: 12, paddingBottom: 12 }}>
                                <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 12 }}>
                                    <Text style={[styles.section, { paddingBottom: 0 }]}>{ASK_NAME[k.key]!.title}</Text>
                                    <View>
                                        <TextInput style={[styles.input, FROM_CONTACTS.includes(k.key) && { paddingRight: 50 }]} value={who} onChangeText={setWho} placeholder={FROM_CONTACTS.includes(k.key) ? 'Type a name or search contacts' : ASK_NAME[k.key]!.placeholder} placeholderTextColor={colors.textFaint} autoCapitalize="words" autoCorrect={false} returnKeyType="done" onSubmitEditing={() => { if (nameOk) pick({ who: who.trim() }); }} accessibilityLabel={ASK_NAME[k.key]!.title} />
                                        {FROM_CONTACTS.includes(k.key) && (
                                            <Pressable onPress={() => { hapticTick(); Keyboard.dismiss(); setPicking(true); }} style={styles.contactsBtn} accessibilityRole="button" accessibilityLabel="Choose from contacts">
                                                <Contact size={16} color={colors.blue} />
                                            </Pressable>
                                        )}
                                    </View>
                                    {/* Matches sit right under the field, so they show above the keyboard. */}
                                    {FROM_CONTACTS.includes(k.key) && who.trim().length >= 2 && <ContactSuggestions query={who} book={contacts} onPick={(c) => pick({ who: c.name })} />}
                                    {!!messageName && who.trim().toLowerCase() !== messageName.toLowerCase() && (
                                        <Pressable onPress={() => pick({ who: messageName })} style={styles.useName} accessibilityRole="button"><Text style={styles.useNameText} numberOfLines={1}>Use “{messageName}”</Text></Pressable>
                                    )}
                                    {keyboard > 0 && doneName}
                                </ScrollView>
                                {/* Pinned to the foot of the card; with the keyboard up it follows the matches instead. */}
                                {keyboard === 0 && doneName}
                            </View>
                        )}

                        {k.key === 'PASS' && (
                            <View style={{ flex: 1, gap: 12, paddingBottom: 12 }}>
                                <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 12 }}>
                                    <Text style={[styles.section, { paddingBottom: 0 }]}>{whoTitle}</Text>
                                    <View>
                                        <TextInput style={[styles.input, { paddingRight: 50 }]} value={who} onChangeText={setWho} placeholder="Type a name or search contacts" placeholderTextColor={colors.textFaint} autoCapitalize="words" autoCorrect={false} returnKeyType="done" accessibilityLabel={whoTitle} />
                                        <Pressable onPress={() => { hapticTick(); Keyboard.dismiss(); setPicking(true); }} style={styles.contactsBtn} accessibilityRole="button" accessibilityLabel="Choose from contacts">
                                            <Contact size={16} color={colors.blue} />
                                        </Pressable>
                                    </View>
                                    {before.length > 0 && (
                                        <View style={styles.people}>
                                            <Text style={styles.peopleHead}>Held money for before</Text>
                                            {before.map((x) => (
                                                <Pressable key={x.name} onPress={() => usePerson(x)} style={({ pressed }) => [styles.person, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={x.name}>
                                                    <View style={{ flex: 1 }}>
                                                        <Text style={styles.optionName} numberOfLines={1}>{x.name}</Text>
                                                        {!!x.purpose && <Text style={styles.kindDetail} numberOfLines={1}>{x.purpose}</Text>}
                                                    </View>
                                                    {x.held > 0.005 && <Text style={styles.heldAmount}>{formatKwacha(x.held)} held</Text>}
                                                </Pressable>
                                            ))}
                                        </View>
                                    )}
                                    {!known && who !== fromContacts && who.trim().length >= 2 && <ContactSuggestions query={who} book={contacts} onPick={(c) => useContact(c.name)} />}
                                    {!!messageName && typed !== messageName.toLowerCase() && (
                                        <Pressable onPress={() => { hapticTick(); setWho(messageName); }} style={styles.useName} accessibilityRole="button"><Text style={styles.useNameText} numberOfLines={1}>Use “{messageName}”</Text></Pressable>
                                    )}
                                    <Text style={[styles.section, { paddingBottom: 0, paddingTop: 4 }]}>What is it for? (Optional)</Text>
                                    <TextInput style={styles.input} value={purpose} onChangeText={setPurpose} placeholder="e.g. school fees" placeholderTextColor={colors.textFaint} returnKeyType="done" onSubmitEditing={() => { if (nameOk) saveHeld(); }} accessibilityLabel="What the money is for" />
                                    {keyboard > 0 && doneHeld}
                                </ScrollView>
                                {keyboard === 0 && doneHeld}
                            </View>
                        )}

                        {k.key === 'CASH' && (
                            <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingBottom: 12 }}>
                                <Text style={[styles.section, { paddingBottom: 0 }]}>What did you use the cash for?</Text>
                                <Text style={styles.hint}>{formatKwacha(amount)} moves from {walletName} into your Cash. Say what you spent it on so it’s tracked too.</Text>
                                {!notSpent && lines.map((l, i) => (
                                    <View key={l.key} style={styles.useCard}>
                                        <View style={styles.useTop}>
                                            <Text style={styles.useLabel}>{lines.length > 1 ? `Spent on (${i + 1})` : 'Spent on'}</Text>
                                            {lines.length > 1 && <Pressable onPress={() => { hapticTick(); setLines((ls) => ls.filter((x) => x.key !== l.key)); }} hitSlop={8} accessibilityRole="button" accessibilityLabel="Remove this line"><X size={16} color={colors.textMuted} /></Pressable>}
                                        </View>
                                        <View style={styles.amountRow}>
                                            <Text style={styles.amount}>K</Text>
                                            <TextInput style={[styles.amount, { flex: 1, alignSelf: 'stretch', paddingVertical: 0 }]} value={l.amount} keyboardType="decimal-pad" selectTextOnFocus onChangeText={(v) => setLine(l.key, { amount: v.replace(/[^0-9.,]/g, '') })} accessibilityLabel="Amount spent" />
                                        </View>
                                        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, paddingRight: 8 }}>
                                            {accounts.map((a) => {
                                                const on = l.accountId === a.id;
                                                return (
                                                    <Pressable key={a.id} onPress={() => { hapticTick(); setLine(l.key, { accountId: a.id }); }} style={[styles.chip, on && styles.chipOn]} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={plainName(a.name)}>
                                                        <AccountGlyph name={a.name} type={a.type} size={13} />
                                                        <Text style={[styles.chipText, on && styles.chipTextOn]} numberOfLines={1}>{plainName(a.name)}</Text>
                                                    </Pressable>
                                                );
                                            })}
                                        </ScrollView>
                                        <TextInput style={styles.input} value={l.note} onChangeText={(v) => setLine(l.key, { note: v })} placeholder="Note (optional), e.g. vegetables at the market" placeholderTextColor={colors.textFaint} returnKeyType="done" accessibilityLabel="Note for this line" />
                                    </View>
                                ))}
                                <Text style={[styles.hint, !notSpent && left < -0.005 && { color: colors.danger }]}>
                                    {notSpent ? 'It all stays in your Cash. Record what you buy with it later as a cash expense.'
                                        : left < -0.005 ? `That’s ${formatKwacha(-left)} more than you withdrew.` : left > 0.005 ? `${formatKwacha(left)} stays in your Cash.` : 'All of it is accounted for.'}
                                </Text>
                                <View style={styles.chips}>
                                    {!notSpent && left > 0.005 && (
                                        <Pressable onPress={() => { hapticTick(); setLines((ls) => [...ls, { key: nextKey.current++, amount: String(left), accountId: null, note: '' }]); }} style={styles.chip} accessibilityRole="button">
                                            <Plus size={14} color={colors.blue} /><Text style={[styles.chipText, { color: colors.blue }]}>Add another</Text>
                                        </Pressable>
                                    )}
                                    <Pressable onPress={() => { hapticTick(); setNotSpent((v) => !v); }} style={[styles.chip, notSpent && styles.chipOn]} accessibilityRole="checkbox" accessibilityState={{ checked: notSpent }}>
                                        <Text style={[styles.chipText, notSpent && styles.chipTextOn]}>Not spent yet</Text>
                                    </Pressable>
                                </View>
                                <Pressable onPress={() => pick({ lines, notSpent })} disabled={!!cashWaits} style={[styles.done, !!cashWaits && { opacity: 0.45 }]} accessibilityRole="button"><Text style={styles.doneText}>{cashWaits ?? 'Done'}</Text></Pressable>
                            </ScrollView>
                        )}
                                                </View>
                                            </Fold>
                                    </View>
                                </View>
                            </Fold>
                        );
                    })}
                </ScrollView>
            </View>
            <ContactPickerSheet visible={picking} onClose={() => setPicking(false)} book={contacts} onPick={(c) => { setPicking(false); if (open === 'PASS') useContact(c.name); else pick({ who: c.name }); }} />
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    wrap: { flex: 1, justifyContent: 'flex-end' },
    sheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 24, borderTopRightRadius: 24 },
    handle: { width: 36, height: 5, borderRadius: 3, backgroundColor: colors.borderStrong, alignSelf: 'center', marginTop: 10, marginBottom: 6 },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 10 },
    title: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text },
    list: { paddingHorizontal: 20, paddingTop: 4 },
    gap: { paddingBottom: 10 },
    kind: { borderRadius: 14, borderWidth: 1, borderColor: '#E6E8EC', backgroundColor: '#FFFFFF', overflow: 'hidden' },
    head: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingHorizontal: 16, paddingVertical: 10 },
    panel: { paddingHorizontal: 12 },
    contactsBtn: { position: 'absolute', right: 5, top: 5, width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EAF1FF' },
    kindEmoji: { fontSize: 18 },
    kindDetail: { fontFamily: fonts.body, fontSize: 12, color: '#52525B' },
    kindText: { fontFamily: fonts.bodyMedium, fontSize: 15, color: colors.text },
    kindTextOn: { fontFamily: fonts.bodyBold },
    search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: '#E6E8EC', backgroundColor: '#F9FAFB' },
    searchInput: { flex: 1, alignSelf: 'stretch', fontFamily: fonts.body, fontSize: 14, color: colors.text, padding: 0 },
    section: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#585858', paddingTop: 14, paddingBottom: 6 },
    option: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 12 },
    optionOn: { backgroundColor: '#F6FAFF' },
    glyph: { width: 38, height: 38, borderRadius: 10, backgroundColor: '#F5F6F8', alignItems: 'center', justifyContent: 'center' },
    optionText: { flex: 1, fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.text },
    optionTextOn: { fontFamily: fonts.bodyBold, color: '#00409A' },
    hint: { fontFamily: fonts.body, fontSize: 12, lineHeight: 17, color: colors.textMuted },
    none: { textAlign: 'center', paddingVertical: 28 },
    input: { height: 44, borderRadius: 12, borderWidth: 1, borderColor: '#E6E8EC', paddingHorizontal: 14, fontFamily: fonts.body, fontSize: 14, color: colors.text, backgroundColor: '#FFFFFF' },
    people: { borderRadius: 12, borderWidth: 1, borderColor: '#E6E8EC', paddingVertical: 4 },
    peopleHead: { fontFamily: fonts.bodyBold, fontSize: 11, color: '#585858', paddingHorizontal: 14, paddingVertical: 6 },
    person: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 9 },
    optionName: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.text },
    heldAmount: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#00409A' },
    useName: { alignSelf: 'flex-start', maxWidth: '100%', paddingHorizontal: 12, paddingVertical: 9, borderRadius: 10, backgroundColor: '#F2F4F5' },
    useNameText: { fontFamily: fonts.bodyMedium, fontSize: 13, color: '#585858' },
    done: { height: 51, borderRadius: radius.pill, backgroundColor: '#0047B3', alignItems: 'center', justifyContent: 'center' },
    doneText: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#FFFFFF' },
    useCard: { gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: '#E6E8EC', backgroundColor: '#FAFBFC' },
    useTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    useLabel: { fontFamily: fonts.bodyBold, fontSize: 11, color: '#585858' },
    amountRow: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 44, borderRadius: 12, borderWidth: 1, borderColor: '#E6E8EC', paddingHorizontal: 14, backgroundColor: '#FFFFFF' },
    amount: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 12, backgroundColor: '#F2F4F5', borderWidth: 1, borderColor: '#F2F4F5' },
    chipOn: { backgroundColor: '#F6FAFF', borderColor: colors.blue },
    chipText: { fontFamily: fonts.body, fontSize: 12, color: '#585858' },
    chipTextOn: { fontFamily: fonts.bodyBold, color: '#00409A' },
});
