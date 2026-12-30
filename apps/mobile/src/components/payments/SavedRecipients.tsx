import { View, Text, Pressable, StyleSheet } from 'react-native';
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

/** "MTN" is initials; Airtel and Zamtel are names. */
const networkName = (code: string) => (code.toUpperCase() === 'MTN' ? 'MTN' : `${code[0]}${code.slice(1).toLowerCase()}`);

const subtitle = (r: SavedRecipient) =>
    r.method === 'MOBILE' ? `${r.bankCode ? `${networkName(r.bankCode)} ` : ''}${r.account}`
    : r.method === 'BANK' ? `Bank account ••${r.account.slice(-4)}`
    : r.username ? `@${r.username}` : 'MoneyWise';

const Row: React.FC<{ r: SavedRecipient; onPick: (r: SavedRecipient) => void; onToggleFavorite: (r: SavedRecipient) => void }> = ({ r, onPick, onToggleFavorite }) => (
    <Pressable style={({ pressed }) => [s.row, pressed && { opacity: 0.6 }]} onPress={() => onPick(r)} accessibilityRole="button" accessibilityLabel={`Send to ${r.name ?? r.account}`}>
        <View style={s.avatar}><Text style={s.avatarText}>{(r.name ?? r.account).trim().charAt(0).toUpperCase()}</Text></View>
        <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.name} numberOfLines={1}>{r.name ?? 'Saved recipient'}</Text>
            <Text style={s.sub} numberOfLines={1}>{subtitle(r)}</Text>
        </View>
        <Pressable onPress={() => onToggleFavorite(r)} style={s.starHit} accessibilityRole="button" accessibilityLabel={r.favorite ? 'Remove from favourites' : 'Add to favourites'}>
            <Star size={20} color={r.favorite ? '#F59E0B' : colors.textFaint} fill={r.favorite ? '#F59E0B' : 'transparent'} />
        </Pressable>
    </Pressable>
);

/**
 * Favourites, then recent recipients. Tapping one fills in the method and the number, bank or MoneyWise account;
 * the star adds or removes a favourite.
 */
export const SavedRecipientsList: React.FC<{
    favorites: SavedRecipient[]; recents: SavedRecipient[];
    onPick: (r: SavedRecipient) => void; onToggleFavorite: (r: SavedRecipient) => void;
}> = ({ favorites, recents, onPick, onToggleFavorite }) => {
    // A favourite that was also used lately shows once, with the favourites.
    const others = recents.filter((r) => !favorites.some((f) => sameRecipient(f, r)));
    return (
        <View style={s.wrap}>
            <View style={s.section}>
                <Text style={s.heading}>Favourites</Text>
                {favorites.length === 0
                    ? <Text style={s.empty}>Tap the star beside someone to keep them here.</Text>
                    : favorites.map((r) => <Row key={r.id} r={r} onPick={onPick} onToggleFavorite={onToggleFavorite} />)}
            </View>
            {others.length > 0 && (
                <View style={s.section}>
                    <Text style={s.heading}>Recent</Text>
                    {others.map((r) => <Row key={r.id} r={r} onPick={onPick} onToggleFavorite={onToggleFavorite} />)}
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
    wrap: { gap: 16 },
    section: { borderTopWidth: 1, borderTopColor: '#E5E7EB', paddingTop: 16 },
    heading: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text, marginBottom: 4 },
    empty: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, paddingVertical: 6 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60 },
    avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#EAF1FF', alignItems: 'center', justifyContent: 'center' },
    avatarText: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.blue },
    name: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    sub: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted, marginTop: 2 },
    starHit: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    star: { width: 38, height: 38, borderRadius: 19, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E5E7EB', alignItems: 'center', justifyContent: 'center' },
    starOn: { backgroundColor: '#FFF8E6', borderColor: '#FDE68A' },
});
