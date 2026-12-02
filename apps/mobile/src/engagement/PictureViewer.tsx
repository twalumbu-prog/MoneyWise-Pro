import { Modal, View, Text, Pressable, Image, StyleSheet, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { X } from 'lucide-react-native';
import { UserAvatar } from '../components/UserAvatar';
import { fonts } from '../theme/tokens';

/** A person's picture, large, on black. A photo is shown whole; a character or initials are drawn big. Tap anywhere to close. */
export function PictureViewer({ visible, url, name, onClose }: { visible: boolean; url: string | null; name: string; onClose: () => void }) {
    const { width, height } = useWindowDimensions();
    const insets = useSafeAreaInsets();
    const photo = !!url && /^(https?:|file:)/.test(url);
    return (
        <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
            <Pressable style={s.back} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close picture">
                {photo
                    ? <Image source={{ uri: url! }} style={{ width, height: height * 0.7 }} resizeMode="contain" accessibilityLabel={`${name}’s picture`} />
                    : <UserAvatar url={url} name={name} size={Math.min(width, height) - 80} />}
                <Text style={s.name}>{name}</Text>
                <View style={[s.close, { top: insets.top + 12 }]}><X size={20} color="#FFFFFF" /></View>
            </Pressable>
        </Modal>
    );
}

const s = StyleSheet.create({
    back: { flex: 1, backgroundColor: 'rgba(0,0,0,0.94)', alignItems: 'center', justifyContent: 'center', gap: 18 },
    name: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#FFFFFF' },
    close: { position: 'absolute', right: 16, width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
});
