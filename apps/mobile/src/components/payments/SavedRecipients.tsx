import { View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Star } from 'lucide-react-native';
import { recipientsService } from 'core';
import type { SavedRecipient, RecipientInput } from 'core';
import { useAuth } from '../../context/AuthContext';
import { colors, fonts } from '../../theme/tokens';

export const RECIPIENTS_QUERY_KEY = ['recipients'];

/** Favourite and recent recipients for the active workspace. Quietly empty if the list can't be loaded. */
export function useSavedRecipients() {
    const { organizationId } = useAuth();
    return useQuery({
        queryKey: [...RECIPIENTS_QUERY_KEY, organizationId],
        queryFn: () => recipientsService.list(),
        enabled: !!organizationId,
        staleTime: 30_000,
        retry: false,
    });
}

const digits = (v: string) => { const d = v.replace(/\D/g, ''); return d.startsWith('260') ? `0${d.slice(3)}` : d; };
const accountKey = (method: string, account: string) => (method === 'MOBILE' ? digits(account) : account.replace(/\s/g, ''));

/** The same person: same method, account and bank (a mobile number written 260977… or 0977… is the same number). */
export const sameRecipient = (a: Pick<RecipientInput, 'method' | 'account' | 'bankCode'>, b: Pick<RecipientInput, 'method' | 'account' | 'bankCode'>) =>
    a.method === b.method && accountKey(a.method, a.account) === accountKey(b.method, b.account) && (a.bankCode ?? '').toUpperCase() === (b.bankCode ?? '').toUpperCase();

const subtitle = (r: SavedRecipient) =>
    r.method === 'MOBILE' ? `${r.bankCode ? `${r.bankCode[0]}${r.bankCode.slice(1).toLowerCase()} ` : ''}${r.account}`
    : r.method === 'BANK' ? `Bank account ••${r.account.slice(-4)}`
    : r.username ? `@${r.username}` : 'MoneyWise';

const Chip: React.FC<{ r: SavedRecipient; onPick: (r: SavedRecipient) => void; onToggleFavorite: (r: SavedRecipient) => void }> = ({ r, onPick, onToggleFavorite }) => (
    <Pressable style={({ pressed }) => [s.chip, pressed && { opacity: 0.8 }]} onPress={() => onPick(r)} accessibilityRole="button" accessibilityLabel={`Send to ${r.name ?? r.account}`}>
        <View style={s.avatar}><Text style={s.avatarText}>{(r.name ?? r.account).trim().charAt(0).toUpperCase()}</Text></View>
        <View style={{ flexShrink: 1, minWidth: 0 }}>
            <Text style={s.name} numberOfLines={1}>{r.name ?? 'Saved recipient'}</Text>
            <Text style={s.sub} numberOfLines={1}>{subtitle(r)}</Text>
        </View>
        <Pressable onPress={() => onToggleFavorite(r)} hitSlop={8} accessibilityRole="button" accessibilityLabel={r.favorite ? 'Remove from favourites' : 'Add to favourites'}>
            <Star size={18} color={r.favorite ? '#F59E0B' : colors.textFaint} fill={r.favorite ? '#F59E0B' : 'transparent'} />
        </Pressable>
    </Pressable>
);

/**
 * Favourites and recent recipients as tap-to-fill chips, above the payment method. Tapping one fills in the method and the number,
 * bank or MoneyWise account; the star adds or removes a favourite.
 */
export const SavedRecipientsStrip: React.FC<{
    favorites: SavedRecipient[]; recents: SavedRecipient[];
    onPick: (r: SavedRecipient) => void; onToggleFavorite: (r: SavedRecipient) => void;
}> = ({ favorites, recents, onPick, onToggleFavorite }) => {
    if (favorites.length === 0 && recents.length === 0) return null;
    return (
        <View style={s.wrap}>
            {favorites.length > 0 && (
                <View style={s.group}>
                    <Text style={s.heading}>Favourites</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.row} keyboardShouldPersistTaps="handled">
                        {favorites.map((r) => <Chip key={r.id} r={r} onPick={onPick} onToggleFavorite={onToggleFavorite} />)}
                    </ScrollView>
                </View>
            )}
            {recents.length > 0 && (
                <View style={s.group}>
                    <Text style={s.heading}>Recent</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.row} keyboardShouldPersistTaps="handled">
                        {recents.map((r) => <Chip key={r.id} r={r} onPick={onPick} onToggleFavorite={onToggleFavorite} />)}
                    </ScrollView>
                </View>
            )}
        </View>
    );
};

/** The star beside a recipient you've entered: tap to save them to your favourites, tap again to remove. */
export const FavoriteStar: React.FC<{ on: boolean; busy?: boolean; onPress: () => void }> = ({ on, busy, onPress }) => (
    <Pressable onPress={onPress} disabled={busy} hitSlop={8} style={({ pressed }) => [s.star, on && s.starOn, pressed && { opacity: 0.8 }]} accessibilityRole="button" accessibilityLabel={on ? 'Remove from favourites' : 'Add to favourites'}>
        <Star size={18} color={on ? '#F59E0B' : colors.textMuted} fill={on ? '#F59E0B' : 'transparent'} />
    </Pressable>
);

const s = StyleSheet.create({
    wrap: { gap: 14 },
    group: { gap: 8 },
    heading: { fontFamily: fonts.bodyBold, fontSize: 11, color: colors.textFaint, letterSpacing: 0.6, textTransform: 'uppercase' },
    row: { gap: 10, paddingRight: 8 },
    chip: { flexDirection: 'row', alignItems: 'center', gap: 10, maxWidth: 250, backgroundColor: '#FFFFFF', borderRadius: 18, borderWidth: 1, borderColor: '#E5E7EB', paddingVertical: 10, paddingLeft: 10, paddingRight: 12 },
    avatar: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#EAF1FF', alignItems: 'center', justifyContent: 'center' },
    avatarText: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.blue },
    name: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#000000' },
    sub: { fontFamily: fonts.body, fontSize: 11, color: colors.textMuted, marginTop: 1 },
    star: { width: 38, height: 38, borderRadius: 19, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E5E7EB', alignItems: 'center', justifyContent: 'center' },
    starOn: { backgroundColor: '#FFF8E6', borderColor: '#FDE68A' },
});
