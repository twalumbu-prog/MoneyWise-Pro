import { View, Text, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Lock, Wifi } from 'lucide-react-native';
import { useAuth } from '../../context/AuthContext';
import { MoneywiseMark } from '../icons/MoneywiseMark';
import { VisaLogo } from './PayLogos';
import { fonts } from '../../theme/tokens';

/**
 * The front of the MoneyWise virtual card, in black and white: logo and balance on the top line, chip and contactless mark,
 * the (masked) number, the holder's name, expiry and the Visa logo. "Not activated" sits on the card until cards open.
 * `fill` makes it take the size of whatever holds it (the spinning card); otherwise it has standard card proportions.
 */
export function VirtualCardFront({ fill = false, balance = 'K0.00', activated = false }: { fill?: boolean; balance?: string; activated?: boolean }) {
    const { userName } = useAuth();
    const holder = (userName || 'CARDHOLDER').toUpperCase();
    return (
        <LinearGradient colors={['#26272B', '#000000']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.card, fill ? { flex: 1 } : { aspectRatio: 1.586 }]}>
            <View style={s.gloss} />
            <View style={s.row}>
                <MoneywiseMark color="#FFFFFF" height={18} />
                <Text style={s.balance}>{balance}</Text>
            </View>

            <View style={s.row}>
                <View style={s.chipRow}>
                    <LinearGradient colors={['#E6E6E6', '#9A9A9A']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.chip}>
                        <View style={s.chipH} /><View style={s.chipV} />
                    </LinearGradient>
                    <Wifi size={20} color="rgba(255,255,255,0.8)" style={{ transform: [{ rotate: '90deg' }] }} />
                </View>
                {!activated && (
                    <View style={s.tag}><Lock size={10} color="#FFFFFF" /><Text style={s.tagText}>Not activated</Text></View>
                )}
            </View>

            <Text style={s.number}>••••  ••••  ••••  ••••</Text>

            <View style={s.bottom}>
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={s.label}>CARDHOLDER</Text>
                    <Text style={s.value} numberOfLines={1}>{holder}</Text>
                </View>
                <View style={{ marginRight: 16 }}>
                    <Text style={s.label}>EXPIRES</Text>
                    <Text style={s.value}>••/••</Text>
                </View>
                <VisaLogo width={52} />
            </View>
        </LinearGradient>
    );
}

const s = StyleSheet.create({
    card: { borderRadius: 20, padding: 18, justifyContent: 'space-between', overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth * 2, borderColor: 'rgba(255,255,255,0.18)' },
    gloss: { position: 'absolute', width: 260, height: 260, borderRadius: 130, backgroundColor: 'rgba(255,255,255,0.06)', right: -100, top: -130 },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    balance: { fontFamily: fonts.bodyBold, fontSize: 18, color: '#FFFFFF', letterSpacing: -0.2 },
    chipRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    chip: { width: 40, height: 30, borderRadius: 6, overflow: 'hidden', justifyContent: 'center', alignItems: 'center' },
    chipH: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
    chipV: { position: 'absolute', top: 0, bottom: 0, width: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
    tag: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 },
    tagText: { fontFamily: fonts.bodyBold, fontSize: 10, color: '#FFFFFF' },
    number: { fontFamily: fonts.bodyBold, fontSize: 18, color: '#FFFFFF', letterSpacing: 1.5 },
    bottom: { flexDirection: 'row', alignItems: 'flex-end' },
    label: { fontFamily: fonts.bodyMedium, fontSize: 8, color: 'rgba(255,255,255,0.6)', letterSpacing: 0.8 },
    value: { fontFamily: fonts.bodyBold, fontSize: 12.5, color: '#FFFFFF', letterSpacing: 0.6, marginTop: 2 },
});
