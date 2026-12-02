import { useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator, Switch } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react-native';
import { coupleService, engagementService, savingsService } from 'core';
import type { PersonProfile } from 'core';
import { SheetModal } from '../components/SheetModal';
import { useAuth } from '../context/AuthContext';
import { colors, fonts } from '../theme/tokens';
import { CARD_SIZE, CARD_THEMES, CardArt, themeInTone, type ReplayTone } from './CardArt';
import { CardPicker, PREVIEW } from './CardPicker';
import { DUO_STYLES, GOAL_STYLES, GoalArt, type Face } from './GoalArt';
import { asDataUri } from './cardExport';
import { useLetter } from './LetterTools';
import { onShareCard, type ShareAsk } from './shareCard';

/** Mounted once at the root: shows the share cards whenever somebody calls openShareCard(). */
export function ShareCardHost() {
    const [ask, setAsk] = useState<ShareAsk | null>(null);
    useEffect(() => onShareCard(setAsk), []);
    const close = () => setAsk(null);
    return (
        <SheetModal visible={!!ask} onRequestClose={close}>
            {ask ? (
                <View style={s.sheet}>
                    <View style={s.head}>
                        <Text style={s.title}>{ask.subject?.type === 'goal' ? 'Share this goal' : ask.subject?.type === 'duo' ? 'Share your goals' : 'Share your card'}</Text>
                        <Pressable onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close"><X size={20} color={colors.textMuted} /></Pressable>
                    </View>
                    {ask.subject?.type === 'goal' ? <GoalCards id={ask.subject.id} />
                        : ask.subject?.type === 'duo' ? <DuoCards id={ask.subject.id} />
                            : <MyCards ask={ask} />}
                </View>
            ) : null}
        </SheetModal>
    );
}

const isPhoto = (url?: string | null): url is string => !!url && /^https?:/.test(url);

/** Pictures are fetched first so they are part of the saved image, not holes in it. Null until all of them have been tried. */
function usePictures(urls: (string | null | undefined)[]) {
    const wanted = Array.from(new Set(urls.filter(isPhoto)));
    const key = wanted.join('|');
    const [got, setGot] = useState<{ key: string; map: Map<string, string | null> } | null>(null);
    useEffect(() => {
        let gone = false;
        void Promise.all(wanted.map(async (u) => [u, await asDataUri(u)] as const)).then((list) => { if (!gone) setGot({ key, map: new Map(list) }); });
        return () => { gone = true; };
    }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
    if (got?.key !== key) return null;
    return (url?: string | null) => (url ? got.map.get(url) ?? null : null);
}

const faceOf = (name: string, url: string | null | undefined, picture: (u?: string | null) => string | null): Face => ({ name, picture: picture(url), preset: url?.startsWith('preset:') ? url : null });

const Waiting = ({ failed, retry }: { failed?: boolean; retry?: () => void }) => (failed
    ? <Pressable onPress={retry}><Text style={s.note}>Couldn’t load this card. Tap to try again.</Text></Pressable>
    : <ActivityIndicator color={colors.blue} style={{ marginVertical: 60 }} />);

function useMe() {
    const id = useAuth().session?.user?.id;
    return useQuery<PersonProfile>({ queryKey: ['person', id], queryFn: () => engagementService.person(String(id)), enabled: !!id, retry: false });
}

function MyCards({ ask }: { ask: ShareAsk }) {
    const q = useMe();
    const p = q.data?.stats ? q.data : null;
    const picture = usePictures([p?.avatarUrl]);
    const [tone, setTone] = useState<ReplayTone>('sunset');
    const letter = useLetter(q.data?.name.split(' ')[0] ?? '');
    if (!p || !picture) return <Waiting failed={q.isError} retry={() => { void q.refetch(); }} />;
    const streak = p.stats!.streak;
    const headline = ask.headline ?? (streak > 0 ? 'My money streak' : 'My money habit');
    const message = ask.message ?? (streak > 0 ? `I’m on a ${streak}-day money streak on MoneyWise 🔥 Come and start yours.` : 'I’m building a money habit on MoneyWise. Come and join me.');
    const mine = picture(p.avatarUrl);
    return (
        <CardPicker message={message} fine="Shows your name, picture, league and how often you look after your money. No amounts. Anyone with the link can see it."
            items={CARD_THEMES.map((t) => ({ id: t.id, name: t.name, paper: t.id === 'print', draw: (ref) => <CardArt ref={ref} layout="story" theme={themeInTone(t, tone)} person={p} picture={mine} headline={headline} letter={letter.choice} width={PREVIEW} /> }))}
            below={(current) => (current.id === 'letter' ? letter.tools : current.id !== 'replay' ? <Text style={s.styleName}>{current.name}</Text> : <>
                {(['sunset', 'neutral'] as ReplayTone[]).map((v) => (
                    <Pressable key={v} onPress={() => setTone(v)} style={[s.tone, tone === v && s.toneOn]} accessibilityRole="button" accessibilityState={{ selected: tone === v }}>
                        <View style={[s.swatch, { backgroundColor: v === 'sunset' ? '#C73BB4' : '#8F8779' }]} />
                        <Text style={s.toneText}>{v === 'sunset' ? 'Pink & purple' : 'Neutral'}</Text>
                    </Pressable>
                ))}
            </>)}
            link={(current, ref) => current.id === 'letter' ? null : <CardArt ref={ref} layout="wide" theme={themeInTone(CARD_THEMES.find((t) => t.id === current.id)!, tone)} person={p} picture={mine} headline={headline} width={CARD_SIZE.wide.width / 2} />} />
    );
}

function GoalCards({ id }: { id: string }) {
    const goal = useQuery({ queryKey: ['savings', id], queryFn: () => savingsService.get(id) });
    const me = useMe();
    const item = goal.data;
    const group = item?.kind === 'GROUP';
    const members = item?.memberSummary ?? [];
    const people = group && members.length ? members.map((m) => ({ name: m.name, url: m.avatarUrl })) : [{ name: me.data?.name ?? 'Me', url: me.data?.avatarUrl }];
    const picture = usePictures([item?.imageUrl, ...people.map((p) => p.url)]);
    const [amounts, setAmounts] = useState(false);
    const letter = useLetter(group ? 'us' : 'future me');
    if (!item || me.isPending || !picture) return <Waiting failed={goal.isError} retry={() => { void goal.refetch(); }} />;
    const data = { name: item.name, image: picture(item.imageUrl), saved: item.balance, target: item.targetAmount, group, people: people.map((p) => faceOf(p.name, p.url, picture)) };
    return (
        <CardPicker message={`${group ? 'We’re' : 'I’m'} saving for ${item.name} on MoneyWise.`}
            fine={group ? 'Shows the names and pictures of the people in this group. Check they’re happy before you share it.' : 'Shows your name, picture and how far you are. Amounts only if you switch them on.'}
            items={GOAL_STYLES.map((t) => ({ id: t.id, name: t.name, paper: t.paper, draw: (ref) => <GoalArt ref={ref} kind="goal" style={t.id} data={data} amounts={amounts} letter={letter.choice} width={PREVIEW} /> }))}
            below={(current) => (
                <>
                    {current.id === 'letter' && letter.tools}
                    <Text style={s.styleName}>Show amounts</Text>
                    <Switch value={amounts} onValueChange={setAmounts} trackColor={{ false: '#E4E4E7', true: colors.blue }} ios_backgroundColor="#E4E4E7" accessibilityLabel="Show amounts on the card" />
                </>
            )} />
    );
}

function DuoCards({ id }: { id: string }) {
    const detail = useQuery({ queryKey: ['couple', id], queryFn: () => coupleService.get(id), retry: false });
    const friends = useQuery({ queryKey: ['couple', 'friends'], queryFn: () => engagementService.friends(), retry: false });
    const savings = useQuery({ queryKey: ['savings'], queryFn: () => savingsService.list() });
    const me = useMe();
    const them = friends.data?.friends.find((f) => f.connectionId === id);
    const letter = useLetter(them?.name.split(' ')[0] ?? '');
    const picture = usePictures([me.data?.avatarUrl, them?.avatarUrl]);
    const d = detail.data;
    if (detail.isError || friends.isError || me.isError) return <Waiting failed retry={() => { void detail.refetch(); void friends.refetch(); void me.refetch(); }} />;
    if (!d || !friends.data || !me.data || savings.isPending || !picture) return <Waiting />;
    if (!them) return <Text style={s.note}>Cards appear once they’ve joined.</Text>;
    // Only goals that are already between you: your own that you chose to show them, and group savings you're both in.
    const shown = new Set(d.myItems.filter((i) => i.level !== 'HIDDEN' && i.key.startsWith('S:')).map((i) => i.key.slice(2)));
    const all = [...(savings.data?.groups ?? []), ...(savings.data?.goals ?? []), ...(savings.data?.wishlist ?? [])];
    const goals = all.filter((g) => shown.has(g.id) || g.members.some((m) => m.userId === them.userId))
        .map((g) => ({ name: g.name, pct: g.targetAmount ? Math.min(100, Math.round((g.progress ?? 0) * 100)) : null }));
    const couple = d.kind === 'COUPLE';
    const data = {
        couple, goals,
        me: { ...faceOf(me.data.name, me.data.avatarUrl, picture), streak: me.data.stats?.streak ?? 0 },
        them: { ...faceOf(them.name, them.avatarUrl, picture), streak: them.streak },
    };
    return (
        <CardPicker message={`${couple ? 'Couple' : 'Friendship'} goals on MoneyWise.`}
            fine={`Shows ${them.name.split(' ')[0]}’s name, picture and streak, and goals between you. No amounts. Check they’re happy before you share it.`}
            items={DUO_STYLES.map((t) => ({ id: t.id, name: t.name, draw: (ref) => <GoalArt ref={ref} kind="duo" style={t.id} data={data} letter={letter.choice} width={PREVIEW} /> }))}
            below={(current) => (current.id === 'letter' ? letter.tools : <Text style={s.styleName}>{current.name}</Text>)} />
    );
}

const s = StyleSheet.create({
    sheet: { backgroundColor: colors.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, paddingBottom: 30, gap: 12 },
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    title: { fontFamily: fonts.bodyBold, fontSize: 18, color: '#000000' },
    note: { fontFamily: fonts.bodyMedium, fontSize: 12.5, color: colors.blue, textAlign: 'center', paddingVertical: 20 },
    styleName: { fontFamily: fonts.bodyBold, fontSize: 12.5, color: colors.textMuted },
    tone: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 12, height: 32, borderRadius: 999, borderWidth: 1, borderColor: colors.borderStrong },
    toneOn: { borderColor: '#151515', borderWidth: 1.5 },
    swatch: { width: 14, height: 14, borderRadius: 7 },
    toneText: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#151515' },
});
