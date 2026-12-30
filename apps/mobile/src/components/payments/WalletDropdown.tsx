import { useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Check, ChevronsUpDown, Plus } from 'lucide-react-native';
import { formatKwacha } from 'core';
import { GlassView } from 'expo-glass-effect';
import { hapticImpact, hapticTick } from '../../lib/haptics';
import { hasLiquidGlass } from '../../theme/platform';
import { colors, fonts } from '../../theme/tokens';

export interface WalletOption { id: string; name: string; balance?: number | string | null }

const money = (v: unknown): string | null => (v === null || v === undefined || Number.isNaN(Number(v)) ? null : formatKwacha(Number(v)));

/** "From Main Wallet · K8,240.50" with up and down arrows; tapping drops the list of wallets underneath. */
export function WalletDropdown({ wallets, selectedId, balance, onSelect, align = 'center', onAddWallet }: {
    wallets: WalletOption[];
    selectedId: string | null;
    /** The freshest balance of the selected wallet, when it has been re-read. */
    balance?: number | null;
    onSelect: (id: string) => void;
    align?: 'center' | 'stretch';
    /** Adds an "Add a new wallet" row at the foot of the list; left out for people who can't create one. */
    onAddWallet?: () => void;
}) {
    const chip = useRef<View>(null);
    const window = useWindowDimensions();
    const [anchor, setAnchor] = useState<{ top: number; maxHeight: number } | null>(null);
    const selected = wallets.find((w) => w.id === selectedId);
    if (!selected) return null;
    const glass = hasLiquidGlass();
    const Face: React.ElementType = glass ? GlassView : View;
    const shown = money(balance ?? selected.balance);
    // With one wallet there is still something to open when another can be added.
    const many = wallets.length > 1 || !!onAddWallet;

    const open = () => {
        chip.current?.measureInWindow((_x, y, _w, h) => {
            const rowsHeight = Math.min((wallets.length + (onAddWallet ? 1 : 0)) * 60 + 12, 320);
            const below = window.height - (y + h) - 32;
            // Drop down where there is room, otherwise open upwards.
            setAnchor(below >= Math.min(rowsHeight, 180)
                ? { top: y + h + 8, maxHeight: Math.min(rowsHeight, below) }
                : { top: Math.max(48, y - rowsHeight - 8), maxHeight: rowsHeight });
        });
    };

    return (
        <View ref={chip} collapsable={false} style={align === 'stretch' ? { alignSelf: 'stretch' } : { alignSelf: 'center', maxWidth: '100%' }}>
            <Pressable
                onPress={many ? () => { hapticImpact('Light'); open(); } : undefined}
                style={({ pressed }) => pressed && many && !glass && { opacity: 0.7 }}
                accessibilityRole="button"
                accessibilityLabel={`From ${selected.name}${shown ? `, ${shown} available` : ''}${many ? '. Change wallet' : ''}`}
            >
                <Face {...(glass ? { glassEffectStyle: 'regular' as const, isInteractive: true, colorScheme: 'light' as const } : {})} style={[styles.chip, align === 'stretch' && styles.chipStretch, !glass && styles.chipPlain]}>
                    <Text style={[styles.chipText, align === 'stretch' && { flex: 1 }]} numberOfLines={1}>
                        From <Text style={styles.chipName}>{selected.name}</Text>{shown ? ` · ${shown}` : ''}
                    </Text>
                    {many && <ChevronsUpDown size={18} color={colors.blue} />}
                </Face>
            </Pressable>
            <Modal visible={!!anchor} transparent animationType="fade" onRequestClose={() => setAnchor(null)} statusBarTranslucent>
                <Pressable style={styles.backdrop} onPress={() => setAnchor(null)} accessibilityLabel="Close wallet list">
                    {anchor && (
                        <View style={[styles.menu, { top: anchor.top, maxHeight: anchor.maxHeight }]}>
                            <ScrollView bounces={false}>
                                {wallets.map((w) => {
                                    const on = w.id === selectedId;
                                    const b = money(on ? balance ?? w.balance : w.balance);
                                    return (
                                        <Pressable key={w.id} onPress={() => { hapticTick(); setAnchor(null); onSelect(w.id); }} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.canvasAlt }]} accessibilityRole="button" accessibilityState={{ selected: on }}>
                                            <View style={{ flex: 1 }}>
                                                <Text style={styles.name} numberOfLines={1}>{w.name}</Text>
                                                {!!b && <Text style={styles.sub}>{b} available</Text>}
                                            </View>
                                            {on && <Check size={18} color={colors.blue} />}
                                        </Pressable>
                                    );
                                })}
                                {onAddWallet && (
                                    <Pressable onPress={() => { hapticTick(); setAnchor(null); onAddWallet(); }} style={({ pressed }) => [styles.row, styles.addRow, pressed && { backgroundColor: colors.canvasAlt }]} accessibilityRole="button">
                                        <Plus size={18} color={colors.blue} />
                                        <Text style={styles.addText}>Add a new wallet</Text>
                                    </Pressable>
                                )}
                            </ScrollView>
                        </View>
                    )}
                </Pressable>
            </Modal>
        </View>
    );
}

const styles = StyleSheet.create({
    chip: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 16, borderRadius: 999 },
    chipPlain: { borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surface },
    chipStretch: { borderRadius: 16, minHeight: 52 },
    chipText: { flexShrink: 1, fontFamily: fonts.body, fontSize: 13, color: colors.textMuted },
    chipName: { fontFamily: fonts.bodyBold, color: colors.text },
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.12)' },
    menu: {
        position: 'absolute', left: 24, right: 24, backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.borderStrong, paddingVertical: 6, overflow: 'hidden',
        shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 8,
    },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 16 },
    name: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    addRow: { borderTopWidth: 1, borderTopColor: colors.borderStrong, gap: 8 },
    addText: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.blue },
    sub: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted, marginTop: 2 },
});
