import { useRef, useState, type ReactNode } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, ActivityIndicator, Dimensions } from 'react-native';
import { Image as ImageIcon, Link2, Printer } from 'lucide-react-native';
import { engagementService } from 'core';
import { colors, fonts, radius } from '../theme/tokens';
import { CARD_SIZE, LINK_EXPORT } from './CardArt';
import { printImage, shareImage, shareLink, toPng } from './cardExport';

const SCREEN = Dimensions.get('window');
export const PREVIEW = Math.round(Math.min(240, SCREEN.width - 130, (SCREEN.height - 420) * (CARD_SIZE.story.width / CARD_SIZE.story.height)));
const GAP = 12;
/** The sheet's own width inside its padding: one card sits in the middle and the next one peeks in. */
const TRACK = Math.min(SCREEN.width, 600) - 40;
const SIDE = Math.max(0, (TRACK - PREVIEW) / 2);

export interface Pickable { id: string; name: string; /** Made for A4 paper: offered for printing. */ paper?: boolean; draw: (ref: (node: any) => void) => ReactNode }

/**
 * Swipe between styles; the one in the middle is the one shared, printed or sent. `link`, when given, draws the sideways picture
 * for a shared link.
 */
export function CardPicker({ items, message, fine, below, link }: {
    items: Pickable[]; message: string; fine: string;
    /** Extra choices for the style on show. */
    below?: (current: Pickable) => ReactNode;
    link?: (current: Pickable, ref: (node: any) => void) => ReactNode | null;
}) {
    const nodes = useRef<any[]>([]);
    const wide = useRef<any>(null);
    const strip = useRef<ScrollView>(null);
    const [pick, setPick] = useState(0);
    const [busy, setBusy] = useState<'image' | 'link' | 'print' | null>(null);
    const [note, setNote] = useState<string | null>(null);
    const index = Math.min(pick, items.length - 1);
    const current = items[index];
    /** The sideways link picture for the style on show; some styles (the letter) are only shared as images. */
    const sideways = link && !current.paper ? link(current, (node) => { wide.current = node; }) : null;
    const choose = (i: number) => { setPick(i); strip.current?.scrollTo({ x: i * (PREVIEW + GAP), animated: true }); };

    const run = async (what: 'image' | 'link' | 'print') => {
        setBusy(what); setNote(null);
        try {
            const size = what === 'link' ? LINK_EXPORT : current.paper ? CARD_SIZE.a4 : CARD_SIZE.story;
            const png = await toPng(what === 'link' ? wide.current : nodes.current[index], size.width, size.height);
            if (what === 'image') await shareImage(png);
            else if (what === 'print') await printImage(png);
            else await shareLink((await engagementService.createShareLink(png)).url, message);
        } catch (e: any) { setNote(e?.message || 'Couldn’t share that.'); }
        finally { setBusy(null); }
    };

    const button = (what: 'image' | 'link' | 'print', Icon: typeof ImageIcon, label: string, main: boolean) => (
        <Pressable style={[main ? s.primary : s.secondary, !!busy && s.off]} disabled={!!busy} onPress={() => { void run(what); }} accessibilityRole="button">
            {busy === what ? <ActivityIndicator color={main ? '#FFFFFF' : colors.blue} /> : <><Icon size={17} color={main ? '#FFFFFF' : colors.blue} /><Text style={main ? s.primaryText : s.secondaryText}>{label}</Text></>}
        </Pressable>
    );

    return (
        <>
            <ScrollView ref={strip} horizontal showsHorizontalScrollIndicator={false} snapToInterval={PREVIEW + GAP} decelerationRate="fast" scrollEventThrottle={32}
                contentContainerStyle={{ gap: GAP, paddingHorizontal: SIDE, alignItems: 'center', minHeight: (PREVIEW * CARD_SIZE.story.height) / CARD_SIZE.story.width + 4 }}
                onScroll={(e) => { const i = Math.max(0, Math.min(items.length - 1, Math.round(e.nativeEvent.contentOffset.x / (PREVIEW + GAP)))); if (i !== pick) setPick(i); }}>
                {items.map((item, i) => (
                    <Pressable key={item.id} onPress={() => choose(i)} style={[s.preview, i !== index && s.aside]} accessibilityRole="button" accessibilityLabel={`${item.name} style`} accessibilityState={{ selected: i === index }}>
                        {item.draw((node) => { nodes.current[i] = node; })}
                    </Pressable>
                ))}
            </ScrollView>
            <View style={s.dots}>{items.map((item, i) => <Pressable key={item.id} onPress={() => choose(i)} hitSlop={8} accessibilityLabel={`${item.name} style`}><View style={[s.dot, i === index && s.dotOn]} /></Pressable>)}</View>
            {/* The row keeps its height on every style, so nothing jumps while swiping. */}
            <View style={s.below}>{below ? below(current) : <Text style={s.styleName}>{current.name}</Text>}</View>
            {/* The link's picture, drawn out of sight */}
            {!!sideways && <View style={s.offstage} pointerEvents="none">{sideways}</View>}
            {!!note && <Text style={s.note}>{note}</Text>}
            {current.paper
                ? <>{button('print', Printer, 'Print or save as PDF', true)}{button('image', ImageIcon, 'Share as an image', false)}</>
                : <>{button('image', ImageIcon, 'Share to status or story', true)}{sideways ? button('link', Link2, 'Send as a link', false) : null}</>}
            <Text style={s.fine}>{fine}</Text>
        </>
    );
}

const s = StyleSheet.create({
    preview: { borderRadius: 18, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(0,0,0,0.12)' },
    aside: { opacity: 0.55 },
    dots: { flexDirection: 'row', justifyContent: 'center', gap: 7 },
    dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.borderStrong },
    dotOn: { width: 18, backgroundColor: '#151515' },
    below: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, minHeight: 34 },
    styleName: { fontFamily: fonts.bodyBold, fontSize: 12.5, color: colors.textMuted },
    offstage: { position: 'absolute', left: -2000, top: 0 },
    note: { fontFamily: fonts.bodyMedium, fontSize: 12.5, color: colors.blue, textAlign: 'center' },
    fine: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint, textAlign: 'center', lineHeight: 15 },
    primary: { flexDirection: 'row', gap: 8, minHeight: 50, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    primaryText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#FFFFFF' },
    secondary: { flexDirection: 'row', gap: 8, minHeight: 48, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
    secondaryText: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.blue },
    off: { opacity: 0.5 },
});
