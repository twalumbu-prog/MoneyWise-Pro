import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Star } from 'lucide-react-native';
import { recipientsService } from 'core';
import type { SavedRecipient, RecipientInput } from 'core';
import { AccountTag, accountKindLabel, type AccountKind } from './AccountTag';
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
    r.method === 'MOBILE' ? r.account
    : r.method === 'BANK' ? `••${r.account.slice(-4)}`
    : r.username ? `@${r.username}` : '';

const Row: React.FC<{ r: SavedRecipient; bankNames: Record<string, string>; onPick: (r: SavedRecipient) => void; onToggleFavorite: (r: SavedRecipient) => void }> = ({ r, bankNames, onPick, onToggleFavorite }) => {
    const kind: AccountKind = { method: r.method as AccountKind['method'], bankCode: r.bankCode, bankName: bankNames[r.bankCode] };
    const sub = subtitle(r);
    return (
        <Pressable style={({ pressed }) => [s.row, pressed && { opacity: 0.6 }]} onPress={() => onPick(r)} accessibilityRole="button" accessibilityLabel={`Send to ${r.name ?? r.account}, ${accountKindLabel(kind)}`}>
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <Text style={s.name} numberOfLines={1}>{r.name ?? 'Saved recipient'}</Text>
                <View style={s.detailRow}>
                    <AccountTag {...kind} plain />
                    {!!sub && <Text style={s.sub} numberOfLines={1}>{sub}</Text>}
                </View>
            </View>
            <Pressable onPress={() => onToggleFavorite(r)} style={s.starHit} accessibilityRole="button" accessibilityLabel={r.favorite ? 'Remove from favourites' : 'Add to favourites'}>
                <Star size={20} color={r.favorite ? '#F59E0B' : colors.textFaint} fill={r.favorite ? '#F59E0B' : 'transparent'} />
            </Pressable>
        </Pressable>
    );
};

/**
 * Favourites, then recent recipients. Tapping one fills in the method and the number, bank or MoneyWise account;
 * the star adds or removes a favourite.
 */
export const SavedRecipientsList: React.FC<{
    favorites: SavedRecipient[]; recents: SavedRecipient[];
    onPick: (r: SavedRecipient) => void; onToggleFavorite: (r: SavedRecipient) => void;
    /** Bank names by id, for the label on a bank account. */
    bankNames?: Record<string, string>;
}> = ({ favorites, recents, onPick, onToggleFavorite, bankNames = {} }) => {
    // A favourite that was also used lately shows once, with the favourites.
    const others = recents.filter((r) => !favorites.some((f) => sameRecipient(f, r)));
    return (
        <View style={s.wrap}>
            <View style={s.section}>
                <Text style={s.heading}>Favourites</Text>
                {favorites.length === 0
                    ? <Text style={s.empty}>Tap the star beside someone to keep them here.</Text>
                    : favorites.map((r) => <Row key={r.id} r={r} bankNames={bankNames} onPick={onPick} onToggleFavorite={onToggleFavorite} />)}
            </View>
            {others.length > 0 && (
                <View style={s.section}>
                    <Text style={s.heading}>Recent</Text>
                    {others.map((r) => <Row key={r.id} r={r} bankNames={bankNames} onPick={onPick} onToggleFavorite={onToggleFavorite} />)}
                </View>
            )}
        </View>
    );
};

/** Under a recipient you've entered: save them to your favourites, or take them off again. */
export const FavoriteLink: React.FC<{ on: boolean; busy?: boolean; onPress: () => void }> = ({ on, busy, onPress }) => (
    <Pressable onPress={onPress} disabled={busy} hitSlop={8} style={({ pressed }) => [s.link, (pressed || busy) && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={on ? 'Remove from favourites' : 'Add to favourites'}>
        <Star size={16} color={on ? '#F59E0B' : colors.blue} fill={on ? '#F59E0B' : 'transparent'} />
        <Text style={s.linkText}>{on ? 'In your favourites' : 'Add to favourites'}</Text>
    </Pressable>
);

const s = StyleSheet.create({
    wrap: { gap: 16 },
    section: { borderTopWidth: 1, borderTopColor: '#E5E7EB', paddingTop: 16 },
    heading: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text, marginBottom: 4 },
    empty: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, paddingVertical: 6 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60 },
    detailRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    name: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    sub: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted },
    starHit: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    link: { flexDirection: 'row', alignItems: 'center', alignSelf: 'center', gap: 6, minHeight: 36 },
    linkText: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.blue },
});
