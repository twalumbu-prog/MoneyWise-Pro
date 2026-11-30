import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, ActivityIndicator, StyleSheet } from 'react-native';
import { Hourglass } from 'lucide-react-native';
import { coupleService } from 'core';
import type { ApprovalKind } from 'core';
import { colors, fonts, radius } from '../theme/tokens';

export interface WaitingState { id: string; partnerName: string; kind: ApprovalKind }

/** True when the server refused because the partner has to approve first. */
export const needsApproval = (e: any): boolean => e?.data?.code === 'APPROVAL_REQUIRED' || e?.status === 403 && /approve/i.test(String(e?.message ?? ''));

const POLL_MS = 3000;

/**
 * Asks the partner to approve something and waits for the answer: sends the request (they get a push and an email), then checks every
 * few seconds. `ask` resolves with the approval id once the partner approves, and rejects if they decline, it runs out (15 minutes), or the
 * person cancels. Hand the id to the action that was refused, which then goes through once.
 */
export function usePartnerApproval() {
    const [waiting, setWaiting] = useState<WaitingState | null>(null);
    const cancelled = useRef(false);
    const alive = useRef(true);
    useEffect(() => () => { alive.current = false; cancelled.current = true; }, []);

    const ask = useCallback(async (body: Parameters<typeof coupleService.requestApproval>[0]): Promise<string> => {
        cancelled.current = false;
        const sent = await coupleService.requestApproval(body);
        if (alive.current) setWaiting({ id: sent.id, partnerName: sent.partnerName, kind: body.kind });
        try {
            for (;;) {
                await new Promise((r) => setTimeout(r, POLL_MS));
                if (cancelled.current || !alive.current) throw new Error('Cancelled');
                const a = await coupleService.approval(sent.id);
                if (a.status === 'APPROVED') return sent.id;
                if (a.status === 'DECLINED') throw new Error(`${sent.partnerName.split(' ')[0]} declined it. Nothing was moved.`);
                if (a.status === 'EXPIRED' || a.status === 'USED') throw new Error('The request ran out of time. Ask again when your partner is ready.');
            }
        } finally {
            if (alive.current) setWaiting(null);
        }
    }, []);

    const cancel = useCallback(() => { cancelled.current = true; }, []);
    return { waiting, ask, cancel };
}

/** The "waiting for your partner" panel shown while a request is open. */
export const ApprovalWaiting: React.FC<{ waiting: WaitingState | null; onCancel: () => void }> = ({ waiting, onCancel }) => {
    if (!waiting) return null;
    const first = waiting.partnerName.split(' ')[0];
    const what = waiting.kind === 'WITHDRAW' ? 'this transfer' : waiting.kind === 'UNPROTECT' ? 'taking the protection off' : 'you leaving';
    return (
        <View style={styles.box}>
            <View style={styles.icon}><Hourglass size={18} color={colors.blue} /></View>
            <View style={{ flex: 1 }}>
                <Text style={styles.title}>Waiting for {first}</Text>
                <Text style={styles.sub}>We sent {first} a notification and an email to approve {what}. It stays open for 15 minutes.</Text>
            </View>
            <ActivityIndicator color={colors.blue} />
            <Pressable onPress={onCancel} hitSlop={8}><Text style={styles.cancel}>Cancel</Text></Pressable>
        </View>
    );
};

const styles = StyleSheet.create({
    box: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.tabActiveBg, borderRadius: radius.md, padding: 14, marginBottom: 12 },
    icon: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
    title: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#000000' },
    sub: { fontFamily: fonts.body, fontSize: 11, color: colors.textMuted, marginTop: 1, lineHeight: 16 },
    cancel: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.textMuted },
});
