import { useState } from 'react';
import { View, Text, Pressable, Modal, StyleSheet } from 'react-native';
import { X } from 'lucide-react-native';
import type { MomoCapture } from 'core';
import { colors, fonts, radius } from '../../theme/tokens';
import { MomoReviewForm, type MomoReviewChoice } from './MomoReviewForm';

export { numberFromMessage } from './MomoReviewForm';
export type { MomoReviewChoice } from './MomoReviewForm';

/**
 * The one-off popup for confirming a single captured transaction ("You got a new transaction!"). Working through several
 * in a row is the full-page confirm screen (app/momo-confirm.tsx) instead; both draw the same form (MomoReviewForm).
 */
export function MomoReviewModal({ capture, busy, onClose, onConfirm, infoFirst }: {
    /** Opened from a list row: show the transaction's details first, and only start categorizing on the button. */
    infoFirst?: boolean;
    capture: MomoCapture | null;
    busy: boolean;
    onClose: () => void;
    onConfirm: (choice: MomoReviewChoice) => void;
}) {
    const [started, setStarted] = useState(false);
    if (!capture) return null;
    const info = !!infoFirst && !started;
    const close = () => { setStarted(false); onClose(); };
    return (
        <Modal visible transparent animationType="fade" onRequestClose={close}>
            <View style={styles.backdrop}>
                <View style={styles.cardRow}>
                    <View style={styles.card}>
                        <MomoReviewForm
                            key={`${capture.id}-${info}`}
                            infoOnly={info}
                            onStartCategorize={() => setStarted(true)}
                            layout="card"
                            capture={capture}
                            busy={busy}
                            primaryLabel="Done"
                            onConfirm={(c) => { setStarted(false); onConfirm(c); }}
                            header={(
                                <View style={styles.header}>
                                    <Text style={styles.title}>{infoFirst ? 'Transaction details' : 'You got a new transaction!'}</Text>
                                    <Pressable onPress={close} hitSlop={8} style={styles.closeBtn} accessibilityLabel="Close"><X size={14} color="#505050" /></Pressable>
                                </View>
                            )}
                        />
                    </View>
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center', paddingVertical: 24 },
    cardRow: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 4, maxHeight: '100%' },
    card: { flex: 1, maxWidth: 394, maxHeight: '100%', backgroundColor: colors.surface, borderRadius: radius.lg },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    title: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 16, color: '#000000' },
    closeBtn: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#EDEDED', alignItems: 'center', justifyContent: 'center' },
});
