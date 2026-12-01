import { useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { Snowflake, Gauge, CreditCard, MoreHorizontal, ChevronRight, Receipt, X } from 'lucide-react-native';
import { VirtualCardFront } from './VirtualCardFront';
import { CardDetailsReveal, type CardOrigin } from './CardDetailsReveal';
import { colors, fonts, radius } from '../../theme/tokens';
import { SheetModal } from '../SheetModal';

/** Flip to true once cards can be issued: the payment history then appears under the wallet. */
const CARD_ACTIVATED = false;

const PERKS = [
    { title: 'Pay anywhere online', text: 'Subscriptions, ads, flights and shops that take Visa.' },
    { title: 'You set the limit', text: 'Choose what the card can spend each month.' },
    { title: 'Freeze in a tap', text: 'Stop a card instantly, unfreeze when you are ready.' },
    { title: 'Keeps your wallet safe', text: 'Shops never see your wallet or real card details.' },
];

/** The Virtual Card tab on Wallet: the card in its wallet, a way in to the setup, and what you get. */
export function VirtualCardTab() {
    const router = useRouter();
    const [moreOpen, setMoreOpen] = useState(false);
    const [detailsOpen, setDetailsOpen] = useState(false);
    const [origin, setOrigin] = useState<CardOrigin | null>(null);
    const cardRef = useRef<View>(null);
    // The card on the page is the one that lifts and spins: note where it sits, then hide it while its twin is in the air.
    const showDetails = () => {
        if (!cardRef.current) { setDetailsOpen(true); return; }
        cardRef.current.measureInWindow((x, y, width, height) => { setOrigin(width > 0 ? { x, y, width, height } : null); setDetailsOpen(true); });
    };
    const setup = () => router.push('/wallet/virtual-card' as any);

    return (
        <View style={s.root}>
            <View ref={cardRef} collapsable={false} style={{ opacity: detailsOpen ? 0 : 1 }}><VirtualCardFront /></View>

            <Text style={s.soonText}>Coming soon. Set yours up now and you will be first in line.</Text>

            <Pressable style={({ pressed }) => [s.cta, pressed && { opacity: 0.85 }]} onPress={setup} accessibilityRole="button">
                <CreditCard size={18} color="#FFFFFF" />
                <Text style={s.ctaText}>Get your virtual card</Text>
            </Pressable>

            <View style={s.actions}>
                <Pressable style={({ pressed }) => [s.action, pressed && { opacity: 0.8 }]} onPress={showDetails} accessibilityRole="button" accessibilityLabel="Show card details">
                    <CreditCard size={18} color={colors.text} /><Text style={[s.actionText, { color: colors.text }]}>Card details</Text>
                </Pressable>
                <Pressable style={({ pressed }) => [s.action, pressed && { opacity: 0.8 }]} onPress={() => setMoreOpen(true)} accessibilityRole="button" accessibilityLabel="More card options">
                    <MoreHorizontal size={18} color={colors.text} /><Text style={[s.actionText, { color: colors.text }]}>More</Text>
                </Pressable>
            </View>

            {CARD_ACTIVATED ? (
                <View style={s.panel}>
                    <Text style={s.panelTitle}>Payment history</Text>
                    <View style={s.empty}>
                        <View style={s.emptyIcon}><Receipt size={20} color={colors.textFaint} /></View>
                        <Text style={s.emptyTitle}>No payments yet</Text>
                        <Text style={s.emptyText}>Every payment you make with the card will show here, with the shop and the date.</Text>
                    </View>
                </View>
            ) : null}

            <View style={s.panel}>
                <Text style={s.panelTitle}>What you get</Text>
                {PERKS.map((p) => (
                    <View key={p.title} style={s.perk}>
                        <Text style={s.perkTitle}>{p.title}</Text>
                        <Text style={s.perkText}>{p.text}</Text>
                    </View>
                ))}
            </View>

            <CardDetailsReveal visible={detailsOpen} origin={origin} onClose={() => setDetailsOpen(false)} />

            <SheetModal visible={moreOpen} onRequestClose={() => setMoreOpen(false)}>
                <Pressable style={s.backdrop} onPress={() => setMoreOpen(false)}>
                    <Pressable style={s.sheet} onPress={() => undefined}>
                        <View style={s.sheetHead}>
                            <Text style={s.sheetTitle}>More</Text>
                            <Pressable onPress={() => setMoreOpen(false)} hitSlop={10} accessibilityLabel="Close"><X size={20} color={colors.textMuted} /></Pressable>
                        </View>
                        <Pressable style={s.sheetRow} onPress={() => { setMoreOpen(false); setup(); }}>
                            <View style={s.sheetIcon}><Gauge size={18} color={colors.blue} /></View>
                            <View style={{ flex: 1 }}><Text style={s.sheetRowTitle}>Card limits</Text><Text style={s.sheetRowText}>Choose what the card can spend each month.</Text></View>
                            <ChevronRight size={18} color={colors.textFaint} />
                        </Pressable>
                        <View style={[s.sheetRow, { opacity: 0.55 }]}>
                            <View style={s.sheetIcon}><Snowflake size={18} color={colors.blue} /></View>
                            <View style={{ flex: 1 }}><Text style={s.sheetRowTitle}>Freeze card</Text><Text style={s.sheetRowText}>Available once your card is active.</Text></View>
                        </View>
                    </Pressable>
                </Pressable>
            </SheetModal>
        </View>
    );
}

const s = StyleSheet.create({
    // Same side margins as the tab control above, so everything lines up edge to edge with it.
    root: { gap: 16, marginHorizontal: 20, marginTop: 6 },
    soonText: { fontFamily: fonts.body, fontSize: 12.5, color: colors.textMuted, textAlign: 'center', lineHeight: 18 },
    cta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: colors.blue, borderRadius: radius.pill, paddingVertical: 15 },
    ctaText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#FFFFFF' },
    actions: { flexDirection: 'row', gap: 10 },
    action: { flex: 1, height: 50, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: colors.surface, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border },
    actionText: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.textMuted },
    panel: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: 18, gap: 14, borderWidth: 1, borderColor: colors.border },
    panelTitle: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text },
    empty: { alignItems: 'center', gap: 6, paddingVertical: 14 },
    emptyIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#F1F3F4', alignItems: 'center', justifyContent: 'center' },
    emptyTitle: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    emptyText: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted, textAlign: 'center', lineHeight: 17, maxWidth: 260 },
    perk: { gap: 2 },
    perkTitle: { fontFamily: fonts.bodyBold, fontSize: 13.5, color: colors.text },
    perkText: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted, lineHeight: 17, marginTop: 2 },
    backdrop: { flex: 1, justifyContent: 'flex-end' },
    sheet: { backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 34, gap: 6 },
    sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
    sheetTitle: { fontFamily: fonts.bodyBold, fontSize: 17, color: colors.text },
    sheetRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
    sheetIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#EAF1FF', alignItems: 'center', justifyContent: 'center' },
    sheetRowTitle: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    sheetRowText: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted, marginTop: 2, lineHeight: 16 },
});
