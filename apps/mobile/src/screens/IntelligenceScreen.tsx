import { useCallback, useEffect, useRef, useState } from 'react';
import {
    View, Text, FlatList, StyleSheet, Pressable, Alert, Keyboard, Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';
import { useNavigation, useFocusEffect, useRouter } from 'expo-router';
import { takeAssistantPrompt } from '../lib/assistantHandoff';
import { BarChart3, PenSquare, ChevronLeft, Plus } from 'lucide-react-native';
import { useQuery } from '@tanstack/react-query';
import { agentClient, requireCapability } from 'core';
import type { AgentEvent, Widget } from 'core';
import { MessageBubble, type ChatMessage } from '../components/assistant/MessageBubble';
import { ApprovalCard } from '../components/assistant/ApprovalCard';
import { Composer, type ComposerAttachment } from '../components/assistant/Composer';
import { AutomationsTab } from '../components/automations/AutomationsTab';
import { uploadToBucket } from '../lib/uploads';
import { useAuth } from '../context/AuthContext';
import { colors, fonts } from '../theme/tokens';
import { useKept } from '../hooks/useKept';
import { useTabBarSpace } from '../components/navigation/GlassTabBar';
import { GlassButton } from '../components/GlassButton';

const uid = () => Math.random().toString(36).slice(2);
const NEW_AUTOMATION_PROMPT =
    'I want to set up a new automation. Ask me what should trigger it and what it should do, one question at a time.';
const ATTACHMENT_EXTENSIONS = /\.(csv|xlsx|xls)$/i;
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024; // matches the bank-statements bucket's own limit

type TabId = 'assistant' | 'insights' | 'automations';
const TABS: { id: TabId; label: string }[] = [
    { id: 'assistant', label: 'Assistant' },
    { id: 'insights', label: 'Data Insights' },
    { id: 'automations', label: 'Automations' },
];

const NO_MESSAGES: ChatMessage[] = [];
/** The answer being written, so Stop still works after leaving the page and coming back. */
let running: AbortController | null = null;

interface PendingApproval {
    threadId: string;
    callId: string;
    toolName: string;
    proposal: { summary: string; preview: { label: string; value: string }[]; warning?: string };
    status: 'pending' | 'approving' | 'approved' | 'declined';
}

/**
 * Business Intelligence — mirrors apps/web/src/pages/Intelligence.tsx: the
 * page title, the three-tab pill row, the Automations list, and Data Insights as the
 * same placeholder web shows (the assistant can build a chart on request
 * instead — same line web uses).
 */
export function IntelligenceScreen({ standalone }: { /** Opened as a page over the tabs, so it has a way back and no bar under it. */ standalone?: boolean }) {
    const tabBarSpace = useTabBarSpace(false);
    const barSpace = standalone ? 0 : tabBarSpace;
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const navigation = useNavigation();
    const { organizationId, userRole, session } = useAuth();
    // The conversation is kept while the app is open, so leaving and coming back (or asking again from another page) carries on with it.
    const who = `${session?.user?.id ?? ''}:${organizationId ?? ''}`;
    const [tab, setTab] = useState<TabId>('assistant');

    const [messages, setMessages] = useKept<ChatMessage[]>(`chat-messages:${who}`, NO_MESSAGES);
    const [threadId, setThreadId] = useKept<string | null>(`chat-thread:${who}`, null);
    const [pending, setPending] = useKept<PendingApproval | null>(`chat-pending:${who}`, null);
    const [input, setInput] = useState('');
    const [busy, setBusy] = useKept(`chat-busy:${who}`, false);
    const [attachment, setAttachment] = useState<ComposerAttachment | null>(null);
    const [attaching, setAttaching] = useState(false);
    const listRef = useRef<FlatList<ChatMessage>>(null);
    const kbHeight = useKeyboardHeight();

    const { data: modelData } = useQuery({
        queryKey: ['agent-models'],
        queryFn: () => agentClient.models(),
        staleTime: Infinity, // the catalogue doesn't change within a session
    });
    const models = modelData?.models ?? [];
    const [selectedModel, setSelectedModel] = useState('');
    useEffect(() => {
        if (!selectedModel && modelData?.default) setSelectedModel(modelData.default);
    }, [modelData, selectedModel]);

    // Web keeps the shared tab row visible until a conversation has actually
    // started, then swaps it for AssistantChat's own back button. Same rule here.
    const inChat = tab === 'assistant' && messages.length > 0;

    // The equivalent of web's chat view taking over the whole page: once a
    // conversation starts, the bottom tab bar is real screen space the chat
    // needs back, so it's hidden at the parent Tabs navigator rather than
    // just visually — this is the same navigator every other tab shares.
    useEffect(() => {
        // navigation here is this screen's own entry in the Tabs navigator
        // (bi.tsx is a direct Tabs.Screen), so setOptions targets the tab
        // bar's style while this screen is focused -- no getParent() needed;
        // that would reach the root Stack instead, which has no tab bar.
        navigation.setOptions({
            tabBarStyle: inChat ? { display: 'none' } : undefined,
        });
        return () => { navigation.setOptions({ tabBarStyle: undefined }); };
    }, [inChat, navigation]);

    const patch = (id: string, fn: (m: ChatMessage) => ChatMessage) =>
        setMessages((prev) => prev.map((m) => (m.id === id ? fn(m) : m)));

    const applyEvent = useCallback((assistantId: string, event: AgentEvent) => {
        switch (event.type) {
            case 'thread':
                setThreadId(event.threadId);
                break;
            case 'status':
                patch(assistantId, (m) => ({ ...m, activity: event.phase }));
                break;
            case 'text':
                patch(assistantId, (m) => ({ ...m, content: m.content + event.delta, streaming: true }));
                break;
            case 'widget':
                patch(assistantId, (m) => ({ ...m, widgets: [...m.widgets, event.widget as Widget] }));
                break;
            case 'approval_request':
                setPending({
                    threadId: threadId ?? '',
                    callId: event.callId,
                    toolName: event.toolName,
                    proposal: event.proposal,
                    status: 'pending',
                });
                break;
            case 'done':
                patch(assistantId, (m) => ({ ...m, streaming: false }));
                setBusy(false);
                break;
            case 'error':
                patch(assistantId, (m) => ({
                    ...m,
                    streaming: false,
                    content: m.content || `Something went wrong: ${event.message}`,
                }));
                setBusy(false);
                break;
        }
        listRef.current?.scrollToEnd({ animated: true });
    }, [threadId]);

    const send = useCallback((override?: string) => {
        const trimmed = (override ?? input).trim();
        if ((!trimmed && !attachment) || busy) return;

        const outgoing = attachment;
        const assistantId = uid();
        if (override === undefined) setInput('');
        setAttachment(null);
        setBusy(true);
        const displayContent = outgoing
            ? [trimmed, `📎 ${outgoing.filename}`].filter(Boolean).join('\n\n')
            : trimmed;
        setMessages((prev) => [
            ...prev,
            { id: uid(), role: 'user', content: displayContent, widgets: [] },
            { id: assistantId, role: 'assistant', content: '', widgets: [], streaming: true, activity: 'thinking' },
        ]);

        const controller = new AbortController();
        running = controller;
        agentClient.chat(
            {
                message: trimmed || `I've attached ${outgoing?.filename}.`,
                threadId,
                model: selectedModel,
                attachment: outgoing,
            },
            (event) => applyEvent(assistantId, event),
            controller.signal,
        );
    }, [input, attachment, busy, threadId, selectedModel, applyEvent]);

    // "New automation" hands off to the Assistant with an opening message. Waits for
    // the model list so the message goes out with a real model selected.
    const [seed, setSeed] = useState<string | null>(null);
    useEffect(() => {
        if (!seed || tab !== 'assistant' || !selectedModel || busy) return;
        setSeed(null);
        send(seed);
    }, [seed, tab, selectedModel, busy, send]);

    const startNewAutomation = useCallback(() => {
        setTab('assistant');
        setSeed(NEW_AUTOMATION_PROMPT);
    }, []);

    const pickAttachment = useCallback(async () => {
        if (!organizationId) return;
        try {
            const [file] = await requireCapability('files').pick({
                kind: 'document',
                accept: ['text/csv', 'text/comma-separated-values', 'public.comma-separated-values-text',
                         'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
            });
            if (!file) return;
            if (!ATTACHMENT_EXTENSIONS.test(file.name)) {
                Alert.alert('Unsupported file', 'Please attach a CSV or Excel (.xlsx/.xls) bank statement export.');
                return;
            }
            if (file.size != null && file.size > MAX_ATTACHMENT_BYTES) {
                Alert.alert('File too large', 'That file is larger than 20MB. Export a shorter date range and try again.');
                return;
            }
            setAttaching(true);
            const safeName = file.name.replace(/[^a-zA-Z0-9_.-]/g, '_');
            const path = `${organizationId}/${Date.now()}-${safeName}`;
            await uploadToBucket('bank-statements', path, file);
            setAttachment({ path, filename: file.name });
        } catch (e: any) {
            Alert.alert('Could not attach that file', e?.message ?? 'Please try again.');
        } finally {
            setAttaching(false);
        }
    }, [organizationId]);

    // A question typed on Home arrives here: show the Assistant tab and send it once.
    useFocusEffect(useCallback(() => {
        const q = takeAssistantPrompt();
        if (q) { setTab('assistant'); send(q); }
    }, [send]));

    const stop = () => {
        running?.abort();
        setBusy(false);
    };

    const decide = (approved: boolean) => {
        if (!pending) return;
        setPending({ ...pending, status: 'approving' });
        const assistantId = uid();
        setMessages((prev) => [
            ...prev,
            { id: assistantId, role: 'assistant', content: '', widgets: [], streaming: true, activity: 'working' },
        ]);
        agentClient.approve(
            { threadId: pending.threadId, callId: pending.callId, approved, model: selectedModel },
            (event) => {
                applyEvent(assistantId, event);
                if (event.type === 'done') {
                    setPending((p) => (p ? { ...p, status: approved ? 'approved' : 'declined' } : p));
                }
            },
        );
    };

    const newChat = () => {
        setMessages([]);
        setThreadId(null);
        setPending(null);
        setInput('');
        setAttachment(null);
    };

    return (
        // The tab bar hides while the keyboard is up, so the screen reaches the bottom edge: lift the whole
        // layout by exactly the keyboard's height and the composer (with Send) rides right on top of it.
        <View style={[styles.root, { paddingBottom: kbHeight ? kbHeight + (Platform.OS === 'android' ? insets.bottom : 0) : barSpace }]}>
            {inChat ? (
                <View style={[styles.chatHeader, { paddingTop: insets.top + 12 }]}>
                    <GlassButton onPress={standalone ? router.back : newChat} label={standalone ? 'Back' : 'Back to Intelligence'}>
                        <ChevronLeft size={22} color={colors.text} />
                    </GlassButton>
                    <Text style={styles.chatHeaderTitle} numberOfLines={1}>Assistant</Text>
                    <GlassButton onPress={newChat} label="New conversation">
                        <PenSquare size={18} color={colors.text} />
                    </GlassButton>
                </View>
            ) : (
                <>
                    <View style={[styles.header, { paddingTop: insets.top + 12, minHeight: insets.top + 12 + 36 + 12 }]}>
                        {standalone && (
                            <GlassButton onPress={router.back} label="Back" style={styles.back}>
                                <ChevronLeft size={22} color={colors.text} />
                            </GlassButton>
                        )}
                        <Text style={[styles.title, { flex: 1 }]}>Intelligence</Text>
                        {tab === 'automations' && userRole === 'ADMIN' && (
                            <Pressable
                                style={styles.addBtn}
                                onPress={startNewAutomation}
                                accessibilityLabel="New automation"
                            >
                                <Plus size={26} color={colors.blue} strokeWidth={2.25} />
                            </Pressable>
                        )}
                    </View>
                    <View style={styles.tabRow}>
                        {TABS.map((t) => (
                            <Pressable
                                key={t.id}
                                onPress={() => setTab(t.id)}
                                style={[styles.tabPill, tab === t.id && styles.tabPillActive]}
                            >
                                <Text style={[styles.tabPillText, tab === t.id && styles.tabPillTextActive]}>
                                    {t.label}
                                </Text>
                            </Pressable>
                        ))}
                    </View>
                </>
            )}

            {tab === 'assistant' && (
                <>
                    {messages.length === 0 ? (
                        // A plain view never takes the keyboard away by itself: tapping the empty area does.
                        <Pressable style={styles.hero} onPress={Keyboard.dismiss} accessible={false}>
                            <Text style={styles.heroTitle}>How can I help you today?</Text>
                            <Text style={styles.heroBody}>
                                Spending trends, category breakdowns, a chart for the board meeting — ask in plain language.
                            </Text>
                        </Pressable>
                    ) : (
                        <FlatList
                            ref={listRef}
                            data={messages}
                            keyExtractor={(m) => m.id}
                            contentContainerStyle={styles.list}
                            keyboardShouldPersistTaps="handled"
                            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
                            renderItem={({ item }) => <MessageBubble message={item} onChoose={(reply) => send(reply)} />}
                            onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
                        />
                    )}

                    {pending && (
                        <View style={styles.approvalWrap}>
                            <ApprovalCard
                                toolName={pending.toolName}
                                proposal={pending.proposal}
                                status={pending.status}
                                onDecide={decide}
                            />
                        </View>
                    )}

                    <Composer
                        value={input} onChange={setInput} onSend={() => send()} onStop={stop} busy={busy}
                        models={models} selectedModel={selectedModel} onSelectModel={setSelectedModel}
                        attachment={attachment} attaching={attaching}
                        onAttach={pickAttachment} onRemoveAttachment={() => setAttachment(null)}
                    />
                    <View style={{ height: kbHeight > 0 ? 8 : insets.bottom + 12 }} />
                </>
            )}

            {tab === 'insights' && (
                <Placeholder
                    icon={<BarChart3 size={30} color={colors.blue} />}
                    tint={colors.tabActiveBg}
                    title="Financial Insights"
                    body="A visual dashboard of trends and forecasting is on the way. In the meantime, ask the Assistant for any chart you need — it can build them on request."
                />
            )}

            {tab === 'automations' && (
                <AutomationsTab
                    onCreate={startNewAutomation}
                />
            )}
        </View>
    );
}

const Placeholder: React.FC<{ icon: React.ReactNode; tint: string; title: string; body: string }> = ({ icon, tint, title, body }) => (
    <View style={styles.placeholderRoot}>
        <View style={[styles.placeholderIcon, { backgroundColor: tint }]}>{icon}</View>
        <Text style={styles.placeholderTitle}>{title}</Text>
        <Text style={styles.placeholderBody}>{body}</Text>
    </View>
);

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.surface },
    header: { paddingHorizontal: 20, paddingBottom: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    addBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
    back: { marginRight: 10, justifyContent: 'center' },
    title: { fontFamily: fonts.advercase, fontSize: 30, color: '#000000' },
    tabRow: {
        flexDirection: 'row', marginHorizontal: 16, marginBottom: 6, padding: 4,
        backgroundColor: colors.canvasAlt, borderRadius: 16, borderWidth: 1, borderColor: 'rgba(0,0,0,0.04)',
    },
    tabPill: { flex: 1, paddingVertical: 10, borderRadius: 12, alignItems: 'center' },
    tabPillActive: { backgroundColor: colors.surface, shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 4, elevation: 1 },
    tabPillText: { fontFamily: fonts.bodyBold, fontSize: 11, color: colors.textFaint },
    tabPillTextActive: { color: colors.navy },
    chatHeader: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        paddingHorizontal: 16, paddingBottom: 12,
    },
    chatHeaderTitle: { flex: 1, textAlign: 'center', fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text },
    hero: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 48, gap: 12 },
    heroTitle: { fontFamily: fonts.bodyBold, fontSize: 17, color: colors.text, textAlign: 'center' },
    heroBody: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, textAlign: 'center', lineHeight: 19 },
    list: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 },
    approvalWrap: { paddingHorizontal: 16 },
    placeholderRoot: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, gap: 6 },
    placeholderIcon: { width: 80, height: 80, borderRadius: 24, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
    placeholderTitle: { fontFamily: fonts.display, fontSize: 21, color: colors.navy, marginBottom: 4 },
    placeholderBody: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, textAlign: 'center', lineHeight: 19, maxWidth: 320 },
});
