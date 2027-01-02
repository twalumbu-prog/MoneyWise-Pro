import { StyleSheet, Text, View } from 'react-native';
import { Smartphone } from 'lucide-react-native';
import { BankAvatar } from '../BankAvatar';
import { MoneywiseMark } from '../icons/MoneywiseMark';
import { ProviderMark } from './ProviderMark';
import { fonts } from '../../theme/tokens';

export interface AccountKind { method: 'MOBILE' | 'BANK' | 'MONEYWISE'; bankCode?: string | null; bankName?: string | null }

/** "MTN" is initials; Airtel and Zamtel are names. */
const networkName = (code: string) => (code === 'MTN' ? 'MTN' : `${code[0]}${code.slice(1).toLowerCase()}`);

/** Each kind of account in its own colour. */
const look = ({ method, bankCode, bankName }: AccountKind): { label: string; bg: string; ink: string } => {
    if (method === 'MONEYWISE') return { label: 'MoneyWise', bg: '#EAF1FF', ink: '#0B57D0' };
    if (method === 'BANK') return { label: bankName || 'Bank', bg: '#EDEBFB', ink: '#4B3FA7' };
    const code = (bankCode ?? '').toUpperCase();
    if (code === 'AIRTEL') return { label: 'Airtel Money', bg: '#FDECEC', ink: '#B4161B' };
    if (code === 'MTN') return { label: 'MTN MoMo', bg: '#FFF4C2', ink: '#7A5A00' };
    if (code === 'ZAMTEL') return { label: 'Zamtel Money', bg: '#E4F5EA', ink: '#146C37' };
    return { label: code ? networkName(code) : 'Mobile money', bg: '#F1F3F6', ink: '#475467' };
};

export const accountKindLabel = (kind: AccountKind) => look(kind).label;

/** The provider's mark and name in one coloured pill: the same wherever an account is shown. `plain` drops the fill (lists). */
export function AccountTag({ plain, ...kind }: AccountKind & { plain?: boolean }) {
    const { label, bg, ink } = look(kind);
    const code = (kind.bankCode ?? '').toUpperCase();
    return (
        <View style={[s.tag, plain ? s.plain : { backgroundColor: bg }]}>
            {kind.method === 'MONEYWISE' ? <MoneywiseMark color={ink} height={10} />
                : kind.method === 'BANK' ? <BankAvatar name={label} size={16} />
                    : <ProviderMark provider={code} size={code === 'MTN' ? 18 : 13} fallback={Smartphone} />}
            <Text style={[s.text, { color: ink }]} numberOfLines={1}>{label}</Text>
        </View>
    );
}

const s = StyleSheet.create({
    tag: { flexDirection: 'row', alignItems: 'center', gap: 5, maxWidth: 180, minHeight: 22, paddingLeft: 6, paddingRight: 9, borderRadius: 999 },
    plain: { paddingLeft: 0, paddingRight: 0 },
    text: { flexShrink: 1, fontFamily: fonts.bodyMedium, fontSize: 11 },
});
