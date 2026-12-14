import { useState, useMemo } from 'react';
import {
    View, Text, Pressable, TextInput, FlatList, StyleSheet,
} from 'react-native';
import { Search, X, Check, Building2 } from 'lucide-react-native';
import { colors, fonts, radius } from '../../theme/tokens';
import { SheetModal } from '../SheetModal';

export interface AccountOption {
    id: string;
    name: string;
    code?: string;
    accountType?: string;
}

export const AccountPickerSheet: React.FC<{
    visible: boolean;
    title?: string;
    /** The suggested accounts, shown first (e.g. only expense accounts for a payment). */
    accounts: AccountOption[];
    /** Every account in the chart. When given, they are listed below the suggestions and searched too,
     *  so any account can be picked whatever the transaction is. */
    allAccounts?: AccountOption[];
    selectedId?: string;
    onClose: () => void;
    onSelect: (acc: AccountOption) => void;
}> = ({ visible, title = 'Select Ledger Account', accounts, allAccounts, selectedId, onClose, onSelect }) => {
    const [query, setQuery] = useState('');

    type Row = { kind: 'header'; id: string; label: string } | { kind: 'account'; id: string; acc: AccountOption };

    const rows = useMemo<Row[]>(() => {
        const q = query.trim().toLowerCase();
        const matches = (a: AccountOption) =>
            !q ||
            a.name.toLowerCase().includes(q) ||
            (a.code || '').toLowerCase().includes(q) ||
            (a.accountType || '').toLowerCase().includes(q);
        const suggestedIds = new Set(accounts.map((a) => a.id));
        const others = (allAccounts ?? [])
            .filter((a) => !suggestedIds.has(a.id))
            .sort((a, b) => (a.accountType || '').localeCompare(b.accountType || '') || a.name.localeCompare(b.name));
        const sug = accounts.filter(matches);
        const rest = others.filter(matches);
        const out: Row[] = [];
        if (rest.length > 0 && sug.length > 0) out.push({ kind: 'header', id: 'h:suggested', label: 'Suggested' });
        sug.forEach((a) => out.push({ kind: 'account', id: a.id, acc: a }));
        if (rest.length > 0) {
            out.push({ kind: 'header', id: 'h:all', label: sug.length > 0 ? 'All other accounts' : 'All accounts' });
            rest.forEach((a) => out.push({ kind: 'account', id: `all:${a.id}`, acc: a }));
        }
        return out;
    }, [accounts, allAccounts, query]);

    return (
        <SheetModal visible={visible} onRequestClose={onClose}>
            <View style={styles.overlay} pointerEvents="box-none">
                <View style={styles.sheet}>
                    <View style={styles.handle} />

                    <View style={styles.header}>
                        <Text style={styles.title}>{title}</Text>
                        <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close">
                            <X size={20} color={colors.textMuted} />
                        </Pressable>
                    </View>

                    <View style={styles.searchBar}>
                        <Search size={16} color={colors.textFaint} />
                        <TextInput
                            style={styles.searchInput}
                            value={query}
                            onChangeText={setQuery}
                            placeholder={allAccounts ? 'Search all accounts by name, code or type…' : 'Search by account name or code…'}
                            placeholderTextColor={colors.textFaint}
                            autoCapitalize="none"
                            autoCorrect={false}
                        />
                        {query.length > 0 && (
                            <Pressable onPress={() => setQuery('')} hitSlop={8}>
                                <X size={15} color={colors.textFaint} />
                            </Pressable>
                        )}
                    </View>

                    <FlatList
                        data={rows}
                        keyExtractor={(row) => row.id}
                        contentContainerStyle={styles.list}
                        keyboardShouldPersistTaps="handled"
                        renderItem={({ item: row }) => {
                            if (row.kind === 'header') {
                                return <Text style={styles.sectionHeader}>{row.label}</Text>;
                            }
                            const item = row.acc;
                            const isSelected = item.id === selectedId;
                            return (
                                <Pressable
                                    style={({ pressed }) => [styles.row, isSelected && styles.rowSelected, pressed && styles.rowPressed]}
                                    onPress={() => {
                                        onSelect(item);
                                        onClose();
                                    }}
                                >
                                    <View style={styles.rowLeft}>
                                        <View style={[styles.iconBox, isSelected && styles.iconBoxSelected]}>
                                            <Building2 size={16} color={isSelected ? colors.blue : colors.textMuted} />
                                        </View>
                                        <View style={{ flex: 1 }}>
                                            <Text style={[styles.accName, isSelected && styles.accNameSelected]} numberOfLines={1}>
                                                {item.name}
                                            </Text>
                                            <View style={styles.accMetaRow}>
                                                {!!item.code && <Text style={styles.accCode}>{item.code}</Text>}
                                                {!!item.accountType && (
                                                    <View style={styles.typeBadge}>
                                                        <Text style={styles.typeBadgeText}>{item.accountType}</Text>
                                                    </View>
                                                )}
                                            </View>
                                        </View>
                                    </View>
                                    {isSelected && <Check size={18} color={colors.blue} />}
                                </Pressable>
                            );
                        }}
                        ListEmptyComponent={
                            <View style={styles.empty}>
                                <Text style={styles.emptyText}>No matching accounts found.</Text>
                            </View>
                        }
                    />
                </View>
            </View>
        </SheetModal>
    );
};

const styles = StyleSheet.create({
    overlay: { flex: 1, justifyContent: 'flex-end' },
    backdrop: { ...StyleSheet.absoluteFillObject },
    sheet: {
        backgroundColor: colors.surface,
        borderTopLeftRadius: 24, borderTopRightRadius: 24,
        maxHeight: '82%', minHeight: '55%',
        paddingBottom: 30,
    },
    handle: { width: 36, height: 5, borderRadius: 3, backgroundColor: colors.border, alignSelf: 'center', marginTop: 10, marginBottom: 8 },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 10 },
    title: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text },
    searchBar: {
        flexDirection: 'row', alignItems: 'center', gap: 8,
        marginHorizontal: 20, marginVertical: 8, paddingHorizontal: 12, paddingVertical: 10,
        backgroundColor: colors.canvasAlt, borderRadius: radius.lg,
        borderWidth: 1, borderColor: colors.border,
    },
    searchInput: { flex: 1, fontFamily: fonts.body, fontSize: 13, color: colors.text, padding: 0 },
    list: { paddingHorizontal: 20, paddingVertical: 8 },
    row: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        paddingVertical: 12, paddingHorizontal: 12, borderRadius: radius.lg,
        marginVertical: 2, borderWidth: 1, borderColor: 'transparent',
    },
    rowSelected: { backgroundColor: colors.tabActiveBg, borderColor: 'rgba(0,106,255,0.2)' },
    rowPressed: { opacity: 0.7 },
    rowLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 },
    iconBox: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.canvasAlt, alignItems: 'center', justifyContent: 'center' },
    iconBoxSelected: { backgroundColor: colors.surface },
    accName: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text },
    accNameSelected: { color: colors.blue },
    accMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
    accCode: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint },
    typeBadge: { backgroundColor: colors.canvasAlt, paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.pill },
    typeBadgeText: { fontFamily: fonts.bodyBold, fontSize: 9, color: colors.textMuted, textTransform: 'uppercase' },
    sectionHeader: { fontFamily: fonts.bodyBold, fontSize: 10, color: colors.textFaint, textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 12, marginBottom: 4, paddingHorizontal: 4 },
    empty: { paddingVertical: 40, alignItems: 'center' },
    emptyText: { fontFamily: fonts.body, fontSize: 13, color: colors.textFaint },
});
