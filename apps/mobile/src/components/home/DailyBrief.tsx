import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CalendarClock, ChevronRight, Flame, GraduationCap, Inbox, ListChecks, Target, UserPlus } from 'lucide-react-native';
import { cashbookService, engagementService, formatKwacha, scheduleService, type CashbookEntry, type ChallengePath, type ScheduledItem } from 'core';
import { SheetModal } from '../SheetModal';
import { useAuth } from '../../context/AuthContext';
import { useStreak } from '../../engagement/StreakChip';
import { PATH_QUERY_KEY } from '../../engagement/PathView';
import { useFriendRequests } from '../../engagement/FriendRequests';
import { useAttentionCount } from '../../hooks/useBadgeSync';
import { useToDo } from './insights/ToDoSlide';
import { useTour } from '../../lib/tour';
import { learn, localDay as today } from '../../lib/learn';
import { tipFor } from '../../lib/lessons';
import { useLearn } from '../../hooks/useLearn';
import { usePersonalOnboarding } from '../../hooks/usePersonalOnboarding';
import { isUnclassified } from '../../hooks/useUnclassified';
import { cacheStoreSync } from '../../platform/storage';
import { colors, fonts, radius } from '../../theme/tokens';

/** Long enough for Home to draw and its figures to arrive. */
const DELAY_MS = 1800;
/** Bills this close are worth mentioning. */
const SOON_DAYS = 3;

const daysTo = (due: string) => Math.round((Date.parse(`${due}T00:00:00`) - Date.parse(`${today()}T00:00:00`)) / 86_400_000);
const dueText = (n: number) => (n < 0 ? `Was due ${-n} day${n === -1 ? '' : 's'} ago` : n === 0 ? 'Due today' : n === 1 ? 'Due tomorrow' : `Due in ${n} days`);
const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };

interface Line { key: string; icon: ReactNode; title: string; sub: string; href: any; end?: string }

/**
 * The first thing on opening the app, once a day: a white card with your streak and what's waiting (bills coming up, things to
 * tidy, friend requests, unread updates, your next challenge). Calm on purpose: it states things, it doesn't hurry anyone.
 */
export function DailyBrief({ name }: { name: string }) {
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { organizationId, session } = useAuth();
    const streak = useStreak().data;
    const tour = useTour();
    const attention = useAttentionCount();
    const requests = useFriendRequests().data?.incoming ?? [];
    const { tasks } = useToDo();
    const { ctx, lessons, saved, facts, isNew, isDone, start } = useLearn();
    const onboarding = usePersonalOnboarding().state;
    const overview = useQuery({ queryKey: ['cashbook-entries', 'overview', organizationId], queryFn: () => cashbookService.getOverview(), enabled: !!organizationId });
    // One thing to learn. Someone who has been here a while is only told about what they've clearly never used.
    const tip = !facts || !overview.data ? null : tipFor({
        sorted: ((overview.data.entries ?? []) as CashbookEntry[]).filter((e) => e.account_id && !isUnclassified(e)).length,
        intents: onboarding?.profile.intents ?? [], done: isDone, seen: (id) => saved.tips.includes(id),
        open: (id) => { const l = lessons.find((x) => x.id === id); return !!l && (isNew || !!l.done) && (id !== 'sort' || ctx.captures > 0); },
    });
    const [shown, setShown] = useState<typeof tip>(null);
    const bills = useQuery({ queryKey: ['schedules', organizationId, 'ALL'], queryFn: () => scheduleService.getAll('ALL'), enabled: !!organizationId });
    const path = useQuery<ChallengePath>({ queryKey: PATH_QUERY_KEY, queryFn: () => engagementService.path(), staleTime: 30_000, retry: false });
    const [open, setOpen] = useState(false);
    // Home on screen and settled. The wait starts again each time Home comes back: opening this pop-up while another
    // screen is still sliding away can leave an invisible layer on iOS that swallows every tap.
    const [settled, setSettled] = useState(false);
    useFocusEffect(useCallback(() => {
        const t = setTimeout(() => setSettled(true), DELAY_MS);
        return () => { clearTimeout(t); setSettled(false); };
    }, []));

    const key = `daily-brief:${session?.user?.id ?? ''}`;
    // Not for someone brand new (the setup guide has them), not during a guided tour, and not on top of an unshown challenge win.
    const ready = settled && !!session && !!streak && !tour.lesson && !!facts && (isNew ? !!saved.since && saved.since < today() : streak.totalDays > 0) && !path.isPending && !path.data?.unseen.length && !bills.isLoading;
    useEffect(() => {
        if (!ready || cacheStoreSync.getItem(key) === today()) return;
        cacheStoreSync.setItem(key, today());
        setShown(tip);
        if (tip) learn.tipShown(tip.id);
        setOpen(true);
    }, [ready, key]);

    const close = () => setOpen(false);
    const go = (href: any) => { close(); if (typeof href === 'function') href(); else router.push(href); };

    const due = (Array.isArray(bills.data) ? bills.data : [])
        .filter((b: ScheduledItem) => b.status === 'ACTIVE' && daysTo(b.next_due_date) <= SOON_DAYS)
        .sort((a, b) => a.next_due_date.localeCompare(b.next_due_date));
    const step = path.data?.quarters.find((q) => q.quarter === path.data!.current)?.steps.find((s) => s.status === 'CURRENT');
    const lines: Line[] = [
        ...due.slice(0, 3).map((b) => ({ key: b.id, icon: <CalendarClock size={18} color="#B45309" />, title: b.title, sub: dueText(daysTo(b.next_due_date)), end: formatKwacha(Number(b.amount)), href: '/schedules' })),
        ...tasks.slice(0, 2).map((t) => ({ key: t.key, icon: <ListChecks size={18} color={colors.blue} />, title: t.title, sub: t.sub, href: t.href })),
        ...(requests.length ? [{ key: 'friends', icon: <UserPlus size={18} color={colors.blue} />, title: `${requests.length} friend request${requests.length === 1 ? '' : 's'}`, sub: requests.map((r) => r.name).slice(0, 2).join(', '), href: '/couple' }] : []),
        ...(attention > 0 ? [{ key: 'inbox', icon: <Inbox size={18} color={colors.blue} />, title: `${attention} update${attention === 1 ? '' : 's'} in your Inbox`, sub: 'New since you last looked', href: '/inbox' }] : []),
        // The pop-up has to be gone before the lesson moves to another page.
        ...(shown ? [{ key: 'tip', icon: <GraduationCap size={18} color={colors.blue} />, title: shown.title, sub: shown.body, href: () => setTimeout(() => start(shown.id), 500) }] : []),
        ...(step ? [{ key: 'step', icon: <Target size={18} color="#16A34A" />, title: step.title, sub: `Your next challenge · ${step.have} of ${step.need}`, href: '/savings?tab=challenges' }] : []),
    ];
    const first = name.split(' ')[0];

    return (
        <SheetModal visible={open} onRequestClose={close}>
            <View style={[s.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
                <View style={s.handle} />
                <View>
                    <Text style={s.date}>{new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</Text>
                    <Text style={s.hello}>{greeting()}{first && first !== 'You' ? `, ${first}` : ''}</Text>
                </View>
                <View style={s.streak}>
                    <Flame size={30} color="#F97316" fill={streak?.doneToday ? '#F97316' : 'transparent'} />
                    <View style={{ flex: 1 }}>
                        <Text style={s.streakTitle}>{streak?.current ? `${streak.current} day streak` : 'A fresh start'}</Text>
                        <Text style={s.sub}>{streak?.doneToday ? 'Today is already counted.' : 'One small thing counts for today.'}</Text>
                    </View>
                </View>
                <ScrollView style={{ maxHeight: 330 }} contentContainerStyle={{ gap: 4 }} showsVerticalScrollIndicator={false}>
                    {lines.length === 0 && <Text style={s.calm}>Nothing is waiting on you. Enjoy your day.</Text>}
                    {lines.map((l) => (
                        <Pressable key={l.key} onPress={() => go(l.href)} style={({ pressed }) => [s.line, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={`${l.title}. ${l.sub}`}>
                            <View style={s.icon}>{l.icon}</View>
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text style={s.title} numberOfLines={1}>{l.title}</Text>
                                <Text style={s.sub} numberOfLines={l.key === 'tip' ? 2 : 1}>{l.sub}</Text>
                            </View>
                            {!!l.end && <Text style={s.end}>{l.end}</Text>}
                            <ChevronRight size={16} color={colors.textFaint} />
                        </Pressable>
                    ))}
                </ScrollView>
                <Pressable style={s.done} onPress={close} accessibilityRole="button"><Text style={s.doneText}>Got it</Text></Pressable>
            </View>
        </SheetModal>
    );
}

const s = StyleSheet.create({
    sheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 30, borderTopRightRadius: 30, paddingHorizontal: 20, paddingTop: 10, gap: 14 },
    handle: { width: 44, height: 5, borderRadius: 3, backgroundColor: '#E5E7EB', alignSelf: 'center' },
    date: { fontFamily: fonts.bodyBold, fontSize: 11.5, color: colors.textFaint, textTransform: 'uppercase', letterSpacing: 0.8 },
    hello: { fontFamily: fonts.advercase, fontSize: 28, color: '#000000', marginTop: 2 },
    streak: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#FFF6EC', borderRadius: 20, padding: 14 },
    streakTitle: { fontFamily: fonts.bodyBold, fontSize: 17, color: '#000000' },
    line: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
    icon: { width: 38, height: 38, borderRadius: 13, backgroundColor: '#F4F6FA', alignItems: 'center', justifyContent: 'center' },
    title: { fontFamily: fonts.bodyBold, fontSize: 13.5, color: '#000000' },
    sub: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted, marginTop: 1 },
    end: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#000000' },
    calm: { fontFamily: fonts.body, fontSize: 13.5, color: colors.textMuted, textAlign: 'center', paddingVertical: 14 },
    done: { minHeight: 52, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    doneText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#FFFFFF' },
});
