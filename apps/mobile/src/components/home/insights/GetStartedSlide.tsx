import { View, Text, Image, Pressable, StyleSheet, type ImageSourcePropType } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { ArrowDownToLine, BookOpen, CalendarPlus, HandCoins, PenLine, PiggyBank, TrendingUp, Trophy, type LucideIcon } from 'lucide-react-native';
import { apiJson, cashbookService, engagementService, investmentService, isRequestorRole, savingsService, type Leaderboard } from 'core';
import { useAuth } from '../../../context/AuthContext';
import { LEADERBOARD_QUERY_KEY } from '../../../engagement/Leaderboard';
import { useToDo } from './ToDoSlide';
import { walkthroughUi } from '../../../lib/walkthroughUi';
import { colors, fonts, navyGradient, type } from '../../../theme/tokens';
import { INVESTMENTS_KEY } from './InvestmentsSlide';

export type StartKey = 'deposit' | 'getpaid' | 'track' | 'save' | 'invest' | 'board' | 'learn' | 'calendar';

/** The illustration for each card. Drop an image in here (require(...)) and it replaces the placeholder icon. */
const ART: Partial<Record<StartKey, ImageSourcePropType>> = {
    save: require('../../../../assets/home/start-save.png'),
    invest: require('../../../../assets/home/start-invest.png'),
    deposit: require('../../../../assets/home/start-deposit.png'),
    track: require('../../../../assets/home/start-track.png'),
    board: require('../../../../assets/home/start-friends.png'),
    learn: require('../../../../assets/home/start-learn.png'),
    calendar: require('../../../../assets/home/start-calendar.png'),
};

/** The colours a "not started yet" card can have. Both stand out from the white cards. */
export type Tone = 'navy' | 'peach';
export const TONES: Record<Tone, { face: string; title: string; why: string; button: string; buttonText: string }> = {
    navy: { face: '#00245A', title: '#FFFFFF', why: 'rgba(226,232,240,0.86)', button: '#FFFFFF', buttonText: '#0A0F1E' },
    peach: { face: '#FFE9D3', title: '#1F1408', why: '#5E4632', button: colors.blue, buttonText: '#FFFFFF' },
};
export const START_TONE: Record<StartKey, Tone> = { deposit: 'navy', getpaid: 'navy', track: 'peach', save: 'navy', invest: 'navy', board: 'peach', learn: 'navy', calendar: 'peach' };

interface StartCard {
    /** The section of the Home card this stands in for, and where its "See more" goes. */
    section: string; route: string | null;
    title: string; why: string; cta: string; href: string | null; Icon: LucideIcon;
}

/** What automatic capture has for the person: transactions waiting to be categorised, or capture still switched off. */
export interface CaptureState { href: string | null; count: number; off: boolean }

/** What to do, why it matters, and the way in. Business accounts word the money cards for a business. */
export function startCard(key: StartKey, isPersonal: boolean, capture?: CaptureState): StartCard {
    switch (key) {
        case 'deposit': return { section: 'Wallet', route: '/wallet', title: isPersonal ? 'Add your first money' : 'Fund your business wallet', why: isPersonal ? 'Wallet money records itself, so your balance stays right without typing.' : 'Pay staff and suppliers from one place, with every kwacha on record.', cta: 'Add money', href: '/wallet/deposit', Icon: ArrowDownToLine };
        case 'getpaid': return { section: 'Get paid', route: '/products', title: 'Get paid by customers', why: 'Share a payment link. They pay by phone or card and the sale records itself.', cta: 'Add a product', href: '/products', Icon: HandCoins };
        case 'track': {
            const base = { section: 'Financial Overview', route: '/reporting', Icon: PenLine };
            // Captured transactions come first: they are already here and only need a category.
            if (capture?.href) {
                const n = capture.count;
                return { ...base, title: 'Categorise what came in', why: n > 0 ? `${n} captured transaction${n === 1 ? ' is' : 's are'} waiting. Say what ${n === 1 ? 'it was' : 'they were'} for to see where money goes.` : 'Captured payments are waiting. Say what they were for to see where money goes.', cta: 'Categorise now', href: capture.href };
            }
            // Nothing waiting and capture off: switching it on saves typing every spend.
            if (capture?.off) return { ...base, title: isPersonal ? 'Track what you spend' : 'Record your expenses', why: 'MoneyWise reads your mobile money messages, so you only pick a category.', cta: 'Turn on capture', href: '/settings/momo-capture' };
            return { section: 'Financial Overview', route: '/reporting', title: isPersonal ? 'Track what you spend' : 'Record your expenses', why: isPersonal ? 'You can’t fix what you can’t see. Log a spend and see where money goes.' : 'Know what the business really spends, so you know what you’re making.', cta: isPersonal ? 'Log a spend' : 'Record an expense', href: '/manual-entry', Icon: PenLine };
        }
        case 'save': return { section: 'Savings', route: '/savings', title: 'Start saving', why: 'Money with a name is harder to spend. Set a goal and watch it fill up.', cta: 'Set a goal', href: '/savings?tab=GOAL', Icon: PiggyBank };
        case 'invest': return { section: 'Investments', route: '/apps/invest', title: isPersonal ? 'Start investing' : 'Invest your spare cash', why: 'Money that sits still loses value. See the funds and start when ready.', cta: 'Explore funds', href: '/apps/invest', Icon: TrendingUp };
        case 'board': return { section: 'Leaderboard', route: '/progress?tab=leaderboard', title: 'Join the leaderboard', why: 'Habits stick in good company. Earn points, add friends and climb.', cta: 'See the board', href: '/progress?tab=leaderboard', Icon: Trophy };
        case 'calendar': return { section: 'Calendar', route: '/schedules', title: 'Never miss a bill', why: isPersonal ? 'Late payments cost you. Add what’s due and get a reminder before it is.' : 'Late payments hurt supplier trust. Add what’s due and get reminded first.', cta: 'Add a bill', href: '/schedules?new=1', Icon: CalendarPlus };
        case 'learn': return { section: 'Learn', route: null, title: 'Learn how to use MoneyWise', why: 'A short tour of the essentials, so you know what each part does for you.', cta: 'Show me how', href: null, Icon: BookOpen };
    }
}

/**
 * The getting-started cards still to do. A card leaves once the thing has really been done.
 * Nothing is offered until its figures have loaded, so a set-up account never sees one flash past.
 */
export function useGetStarted(isPersonal: boolean) {
    const { organizationId, userRole } = useAuth();
    const on = !!organizationId && (isPersonal || !isRequestorRole(userRole));
    const { tasks, captures } = useToDo();
    const toSort = tasks.find((t) => t.key === 'book' || t.key === 'approve-captures');
    const capture: CaptureState = {
        href: typeof toSort?.href === 'string' ? toSort.href : null,
        count: toSort?.key === 'book' ? captures.length : 0,
        off: tasks.some((t) => t.key === 'capture-on'),
    };
    const overview = useQuery({ queryKey: ['cashbook-entries', 'overview', organizationId], queryFn: () => cashbookService.getOverview(), enabled: on });
    const savings = useQuery({ queryKey: ['savings'], queryFn: () => savingsService.list(), enabled: on && isPersonal, retry: false });
    const portfolio = useQuery({ queryKey: [...INVESTMENTS_KEY, organizationId], queryFn: () => investmentService.getPortfolio(), enabled: on, retry: false, staleTime: 60_000 });
    const board = useQuery<Leaderboard>({ queryKey: [...LEADERBOARD_QUERY_KEY, 'everyone'], queryFn: () => engagementService.leaderboard('everyone'), enabled: on && isPersonal, staleTime: 60_000, retry: false });
    const products = useQuery({ queryKey: ['home-products', organizationId], queryFn: () => apiJson('/organizations/products'), enabled: on && !isPersonal, retry: false, staleTime: 60_000 });

    const entries: any[] = overview.data?.entries ?? [];
    const funded = ((overview.data?.wallets ?? []) as any[]).some((w) => Number(w.balance) > 0) || entries.some((e) => Number(e.debit) > 0);
    const spent = entries.some((e) => Number(e.credit) > 0);
    const saved = [...(savings.data?.groups ?? []), ...(savings.data?.goals ?? []), ...(savings.data?.wishlist ?? [])].length > 0;
    const invested = (portfolio.data?.holdings.length ?? 0) > 0;

    const state: Partial<Record<StartKey, boolean>> = {
        deposit: !!overview.data && !funded,
        getpaid: !isPersonal && Array.isArray(products.data) && products.data.length === 0,
        // Captured payments count as spending once they land, so the card also stays while any are still to be categorised.
        track: !!overview.data && (!spent || !!capture.href),
        save: isPersonal && !!savings.data && !saved,
        invest: !!portfolio.data && !invested,
        board: isPersonal && !!board.data && board.data.me.xp === 0,
        learn: !!overview.data,
    };
    const order: StartKey[] = isPersonal ? ['deposit', 'track', 'save', 'invest', 'board', 'learn'] : ['deposit', 'getpaid', 'track', 'invest', 'learn'];
    // Learn alone isn't "getting started": once the real tasks are done it goes too.
    // Something captured and waiting goes to the front.
    if (capture.href) order.sort((a, b) => Number(b === 'track') - Number(a === 'track'));
    const open = on ? order.filter((k) => state[k]) : [];
    const pending = open.some((k) => k !== 'learn') ? open : [];

    return { pending, capture, hasSpending: spent, hasSavings: saved, onBoard: (board.data?.me.xp ?? 0) > 0 };
}

/** One section not started yet: the picture, what to do and why, and the button that goes there. */
export function GetStartedSlide({ card, art, full }: { card: StartKey; art: StartCard; full?: boolean }) {
    const router = useRouter();
    const image = ART[card];
    const go = () => (art.href ? router.push(art.href as any) : walkthroughUi.openList());
    const tone = TONES[full ? START_TONE[card] : 'navy'];
    // `full`: the whole Home card is coloured (it draws the background and title), so this is only what goes inside.
    const Face = (full ? View : LinearGradient) as React.ComponentType<any>;
    return (
        // The same navy gradient as the balance cards on Wallet.
        <Face {...(full ? {} : navyGradient)} style={full ? s.full : s.card}>
            <View style={s.row}>
                {image ? <Image source={image} style={s.sticker} resizeMode="contain" /> : <View style={[s.art, s.placeholder]}><art.Icon size={26} color={tone.title} strokeWidth={1.6} /></View>}
                <View style={s.words}>
                    <Text style={[s.title, { color: tone.title }]} numberOfLines={2}>{art.title}</Text>
                    <Text style={[s.why, { color: tone.why }]} numberOfLines={3}>{art.why}</Text>
                </View>
            </View>
            <Pressable onPress={go} style={({ pressed }) => [s.btn, { backgroundColor: tone.button }, pressed && { opacity: 0.85 }]} accessibilityRole="button" accessibilityLabel={`${art.cta}: ${art.title}`}>
                <Text style={[s.btnText, { color: tone.buttonText }]}>{art.cta}</Text>
            </Pressable>
        </Face>
    );
}

const s = StyleSheet.create({
    card: { flex: 1, minHeight: 156, borderRadius: 12, padding: 16, gap: 14, justifyContent: 'space-between', overflow: 'hidden' },
    full: { flex: 1, gap: 16, justifyContent: 'space-between' },
    row: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 14 },
    art: { width: 58, height: 58 },
    sticker: { width: 72, height: 72, marginHorizontal: -3 },
    placeholder: { borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.28)', alignItems: 'center', justifyContent: 'center' },
    words: { flex: 1, minWidth: 0, gap: 5 },
    title: { fontFamily: fonts.advercaseRegular, fontSize: type.heading, lineHeight: 21 },
    why: { fontFamily: fonts.body, fontSize: type.body, lineHeight: 18 },
    btn: { minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    btnText: { fontFamily: fonts.bodyBold, fontSize: type.body },
});
