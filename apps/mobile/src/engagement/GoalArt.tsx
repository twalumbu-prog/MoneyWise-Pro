import { forwardRef } from 'react';
import Svg, { Circle, Defs, G, LinearGradient, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { formatKwacha } from 'core';
import { CARD_SIZE, Chip, FONT, Flame, LetterPaper, LetterText, Portrait, SERIF, T, clip, fit } from './CardArt';
import { duoLetter, goalLetter, todaysLetter, type LetterChoice } from './letters';

/**
 * Cards for things done together or saved towards: a savings goal, and a couple's or two friends' goals. Amounts are left off unless
 * the person switches them on; progress is shown as a share of the target.
 */
export interface Face { name: string; picture: string | null; preset: string | null }
export interface GoalData { name: string; image: string | null; saved: number; target: number | null; people: Face[]; group: boolean }
export interface DuoData { couple: boolean; me: Face & { streak: number }; them: Face & { streak: number | null }; goals: { name: string; pct: number | null }[] }

export type GoalStyle = 'card' | 'tracker' | 'letter';
export type DuoStyle = 'together' | 'joint' | 'letter';
export const GOAL_STYLES: { id: GoalStyle; name: string; paper?: boolean }[] = [{ id: 'card', name: 'Goal card' }, { id: 'tracker', name: 'Print tracker', paper: true }, { id: 'letter', name: 'Letter' }];
export const DUO_STYLES: { id: DuoStyle; name: string }[] = [{ id: 'together', name: 'Together' }, { id: 'joint', name: 'Joint card' }, { id: 'letter', name: 'Letter' }];

const pctOf = (saved: number, target: number | null) => (target ? Math.max(0, Math.min(100, Math.round((saved / target) * 100))) : null);
const first = (name: string) => name.split(' ')[0];
const URL_LINE = 'MONEYWISE.BLUEOPUS.CLOUD';

const Bar = ({ x, y, w, pct, track, fill, h = 22 }: { x: number; y: number; w: number; pct: number; track: string; fill: string; h?: number }) => (
    <G>
        <Rect x={x} y={y} width={w} height={h} rx={h / 2} fill={track} />
        {pct > 0 && <Rect x={x} y={y} width={Math.max(h, (w * pct) / 100)} height={h} rx={h / 2} fill={fill} />}
    </G>
);

/** Up to five faces, overlapping, centred on `cx`. */
const Row = ({ people, cx, y, size, uid }: { people: Face[]; cx: number; y: number; size: number; uid: string }) => {
    const list = people.slice(0, 5);
    const step = size * 0.74;
    const start = cx - (size + step * (list.length - 1)) / 2;
    return (
        <G>
            {list.map((p, i) => (
                <G key={`${p.name}-${i}`}>
                    <Circle cx={start + i * step + size / 2} cy={y + size / 2} r={size / 2 + 7} fill="#FFFFFF" />
                    <Portrait x={start + i * step} y={y} size={size} shape="oval" picture={p.picture} preset={p.preset} name={p.name} id={`row-${uid}-${i}`} />
                </G>
            ))}
        </G>
    );
};

const PIG = 'M18 52 C18 34 34 26 52 26 C66 26 76 31 80 40 L90 42 L90 58 L80 60 C77 66 74 69 70 71 L70 83 L60 83 L58 74 C52 75 46 75 40 74 L38 83 L28 83 L28 69 C22 65 18 59 18 52 Z M42 34 C48 31 56 31 62 34 M71 45 L73 45 M45 18 A8 8 0 1 0 55 18 A8 8 0 1 0 45 18';
const Pig = ({ x, y, size, ink }: { x: number; y: number; size: number; ink: string }) => (
    <G transform={`translate(${x} ${y}) scale(${size / 100})`}><Path d={PIG} stroke={ink} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" fill="none" /></G>
);

/** A savings goal as a wallet card. */
function GoalCard({ d, amounts, uid }: { d: GoalData; amounts: boolean; uid: string }) {
    const pct = pctOf(d.saved, d.target);
    const money = d.target ? `${formatKwacha(d.saved)} of ${formatKwacha(d.target)}` : formatKwacha(d.saved);
    const names = d.people.map((p) => first(p.name).toUpperCase()).join(' · ');
    return (
        <G>
            <Defs>
                <LinearGradient id={`bg-${uid}`} x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor="#F3EBDD" /><Stop offset="1" stopColor="#E2D3BC" /></LinearGradient>
                <LinearGradient id={`cd-${uid}`} x1="0" y1="0" x2="1" y2="1"><Stop offset="0" stopColor="#17896A" /><Stop offset="1" stopColor="#07382C" /></LinearGradient>
            </Defs>
            <Rect x={0} y={0} width={1080} height={1920} fill={`url(#bg-${uid})`} />
            <T x={540} y={150} size={34} fill="#7A6448" anchor="middle" spacing={8}>{d.group ? 'OUR SAVINGS GOAL' : 'MY SAVINGS GOAL'}</T>
            <T x={540} y={262} size={fit(d.name, 96, 960)} fill="#1E1710" anchor="middle">{clip(d.name, 26)}</T>
            {d.image
                ? <Portrait x={190} y={340} size={700} picture={d.image} preset={null} name={d.name} id={`goal-${uid}`} />
                : <Pig x={250} y={380} size={580} ink="#8A6B3F" />}
            <Rect x={84} y={1110} width={912} height={600} rx={48} fill={`url(#cd-${uid})`} />
            <T x={134} y={1192} size={34} fill="#FFFFFF" spacing={5}>MONEYWISE</T>
            <T x={946} y={1192} size={28} fill="#9FE0CB" anchor="end" spacing={4}>GOAL CARD</T>
            <Chip x={134} y={1236} />
            <T x={946} y={1330} size={pct === null ? 56 : 130} fill="#FFFFFF" anchor="end" spacing={-3}>{pct === null ? 'Saving up' : `${pct}%`}</T>
            <Bar x={134} y={1390} w={812} pct={pct ?? 0} track="rgba(255,255,255,0.2)" fill="#F4C766" h={30} />
            <T x={134} y={1480} size={36} fill="#D8F3EA" weight="700">{amounts ? money : pct === null ? 'Every bit counts' : pct >= 100 ? 'Goal reached' : `${100 - pct}% still to go`}</T>
            <T x={134} y={1550} size={fit(names, 40, 800)} fill="#FFFFFF" weight="700" spacing={3}>{clip(names, 32)}</T>
            <Row people={d.people} cx={540} y={1588} size={96} uid={uid} />
            <Flame x={505} y={1735} scale={0.6} />
            <T x={540} y={1875} size={28} fill="#5C4A33" anchor="middle" spacing={2}>{URL_LINE}</T>
        </G>
    );
}

/** For the fridge: twenty coins to colour in, one for every 5%. A4. */
function Tracker({ d, amounts, uid }: { d: GoalData; amounts: boolean; uid: string }) {
    const pct = pctOf(d.saved, d.target) ?? 0;
    const filled = Math.floor(pct / 5);
    const ink = '#1C1B19', accent = '#17896A';
    return (
        <G>
            <Rect x={0} y={0} width={1240} height={1754} fill="#F8F5EE" />
            <Rect x={40} y={40} width={1160} height={1674} fill="none" stroke={ink} strokeWidth={3} />
            <T x={620} y={125} size={28} fill={ink} anchor="middle" spacing={10}>MONEYWISE</T>
            <SvgText x={620} y={235} fontSize={54} fontStyle="italic" fontFamily={SERIF} fill={accent} textAnchor="middle">{d.group ? 'We are saving for' : 'I am saving for'}</SvgText>
            <SvgText x={620} y={340} fontSize={fit(d.name, 104, 1040)} fontFamily={SERIF} fill={ink} textAnchor="middle">{clip(d.name, 28)}</SvgText>
            {d.image
                ? <Portrait x={370} y={400} size={500} picture={d.image} preset={null} name={d.name} id={`goal-${uid}`} />
                : <Pig x={410} y={430} size={420} ink={ink} />}
            <Row people={d.people} cx={620} y={930} size={110} uid={uid} />
            <T x={620} y={1120} size={30} fill={ink} anchor="middle" spacing={3}>COLOUR IN A COIN FOR EVERY 5%</T>
            {Array.from({ length: 20 }, (_, i) => {
                const x = 190 + (i % 5) * 215, y = 1195 + Math.floor(i / 5) * 105;
                const on = i < filled;
                return (
                    <G key={i}>
                        <Circle cx={x} cy={y} r={43} fill={on ? accent : 'none'} stroke={on ? accent : '#B9B2A2'} strokeWidth={4} />
                        <T x={x} y={y + 10} size={28} fill={on ? '#FFFFFF' : '#8B857A'} anchor="middle">{`${(i + 1) * 5}`}</T>
                    </G>
                );
            })}
            <SvgText x={620} y={1645} fontSize={34} fontStyle="italic" fontFamily={SERIF} fill={ink} textAnchor="middle">{amounts && d.target ? `Target ${formatKwacha(d.target)} · saved ${formatKwacha(d.saved)}` : `${pct}% there today`}</SvgText>
            <T x={620} y={1695} size={20} fill="#8B857A" anchor="middle" spacing={3}>{URL_LINE}</T>
        </G>
    );
}

function GoalLetter({ d, amounts, uid, letter }: { d: GoalData; amounts: boolean; uid: string; letter: LetterChoice }) {
    const me = d.people[0] ?? { name: 'Me', picture: null, preset: null };
    const money = amounts ? ['', d.target ? `${formatKwacha(d.saved)} of ${formatKwacha(d.target)}.` : `${formatKwacha(d.saved)} so far.`] : [];
    const words = goalLetter({ name: d.name, group: d.group, pct: pctOf(d.saved, d.target), money, signed: d.people.map((p) => first(p.name)).join(' & ') }, letter);
    return (
        <LetterPaper uid={uid} picture={me.picture} preset={me.preset} name={me.name}>
            <LetterText {...words} closing="With love," />
            <Row people={d.people} cx={540} y={1640} size={110} uid={uid} />
        </LetterPaper>
    );
}

const GoalRows = ({ goals, y, ink, track, fill }: { goals: DuoData['goals']; y: number; ink: string; track: string; fill: string }) => (
    <G>
        {goals.length === 0 && <T x={540} y={y + 40} size={34} fill={ink} anchor="middle" weight="400">Our first goal starts here</T>}
        {goals.slice(0, 3).map((g, i) => (
            <G key={`${g.name}-${i}`}>
                <T x={110} y={y + i * 104} size={36} fill={ink} weight="700">{clip(g.name, 30)}</T>
                <T x={970} y={y + i * 104} size={36} fill={ink} anchor="end">{g.pct === null ? 'Saving' : `${g.pct}%`}</T>
                <Bar x={110} y={y + 20 + i * 104} w={860} pct={g.pct ?? 0} track={track} fill={fill} />
            </G>
        ))}
    </G>
);

const HEART = 'M50 86 C20 66 8 50 8 33 C8 20 18 10 31 10 C39 10 46 14 50 22 C54 14 61 10 69 10 C82 10 92 20 92 33 C92 50 80 66 50 86 Z';
const SPARK = 'M50 4 C55 32 68 45 96 50 C68 55 55 68 50 96 C45 68 32 55 4 50 C32 45 45 32 50 4 Z';
const both = (d: DuoData) => `${first(d.me.name)} & ${first(d.them.name)}`;

/** Two photos side by side, and what you're both working on. */
function Together({ d, uid }: { d: DuoData; uid: string }) {
    const [top, bottom, accent] = d.couple ? ['#FF6F61', '#5A1846', '#FFD166'] : ['#2F80ED', '#141E5A', '#7CFFB2'];
    const stat = (x: number, value: string, label: string) => (
        <G><T x={x} y={1245} size={104} fill="#FFFFFF" anchor="middle">{value}</T><T x={x} y={1295} size={30} fill="#FFFFFF" anchor="middle" weight="700" opacity={0.85}>{label}</T></G>
    );
    const photo = (who: Face, x: number, y: number, tilt: number, key: string) => (
        <G transform={`rotate(${tilt} ${x + 240} ${y + 290})`}>
            <Rect x={x} y={y} width={480} height={580} rx={28} fill="#FFFFFF" />
            <Portrait x={x + 20} y={y + 20} size={440} height={470} picture={who.picture} preset={who.preset} name={who.name} id={`${key}-${uid}`} />
            <SvgText x={x + 240} y={y + 552} fontSize={fit(first(who.name), 46, 440)} fontFamily={SERIF} fontStyle="italic" fill="#2A1A22" textAnchor="middle">{clip(first(who.name), 16)}</SvgText>
        </G>
    );
    return (
        <G>
            <Defs><LinearGradient id={`bg-${uid}`} x1="0" y1="0" x2="0.4" y2="1"><Stop offset="0" stopColor={top} /><Stop offset="1" stopColor={bottom} /></LinearGradient></Defs>
            <Rect x={0} y={0} width={1080} height={1920} fill={`url(#bg-${uid})`} />
            <SvgText x={540} y={170} fontSize={104} fontStyle="italic" fontFamily={SERIF} fill="#FFFFFF" textAnchor="middle">{d.couple ? 'Couple' : 'Friendship'}</SvgText>
            <T x={540} y={305} size={150} fill={accent} anchor="middle" spacing={-4}>GOALS</T>
            {photo(d.me, 70, 420, -5, 'me')}
            {photo(d.them, 530, 470, 5, 'them')}
            <G transform="translate(465 360) scale(1.5)"><Path d={d.couple ? HEART : SPARK} fill={accent} stroke="#FFFFFF" strokeWidth={5} strokeLinejoin="round" /></G>
            {stat(290, `${d.me.streak}`, `${first(d.me.name)}’s streak`)}
            {stat(790, d.them.streak === null ? '–' : `${d.them.streak}`, `${first(d.them.name)}’s streak`)}
            <Rect x={60} y={1370} width={960} height={420} rx={40} fill="#FFFFFF" fillOpacity={0.14} />
            <GoalRows goals={d.goals} y={1450} ink="#FFFFFF" track="rgba(255,255,255,0.22)" fill={accent} />
            <T x={540} y={1875} size={28} fill="#FFFFFF" anchor="middle" spacing={2}>{URL_LINE}</T>
        </G>
    );
}

/** A card made out to both of you. */
function Joint({ d, uid }: { d: DuoData; uid: string }) {
    const gold = d.couple ? '#F4C766' : '#9FE8FF';
    const names = both(d).toUpperCase();
    return (
        <G>
            <Rect x={0} y={0} width={1080} height={1920} fill="#14110F" />
            <T x={72} y={160} size={92} fill="#FFFFFF" spacing={-3}>{d.couple ? 'Our money,' : 'Squad money,'}</T>
            <T x={72} y={262} size={92} fill={gold} spacing={-3}>{d.couple ? 'together.' : 'sorted.'}</T>
            <G transform="rotate(-6 540 700)">
                <Defs><LinearGradient id={`joint-${uid}`} x1="0" y1="0" x2="1" y2="1"><Stop offset="0" stopColor={d.couple ? '#8E1E4B' : '#12477F'} /><Stop offset="1" stopColor="#1A0E16" /></LinearGradient></Defs>
                <Rect x={80} y={390} width={920} height={600} rx={48} fill={`url(#joint-${uid})`} stroke={gold} strokeWidth={4} />
                <T x={132} y={474} size={36} fill="#FFFFFF" spacing={5}>MONEYWISE</T>
                <T x={948} y={474} size={28} fill={gold} anchor="end" spacing={6}>{d.couple ? 'JOINT GOALS' : 'FRIEND GOALS'}</T>
                <Chip x={132} y={525} />
                <Row people={[d.me, d.them]} cx={750} y={530} size={230} uid={uid} />
                <T x={132} y={865} size={fit(names, 58, 800)} fill="#FFFFFF" spacing={2}>{clip(names, 24)}</T>
                <T x={132} y={935} size={30} fill={gold} weight="700">{`${d.me.streak + (d.them.streak ?? 0)} streak days between us`}</T>
            </G>
            <T x={110} y={1175} size={34} fill="#B8AFA8" spacing={4}>WHAT WE’RE SAVING FOR</T>
            <GoalRows goals={d.goals} y={1270} ink="#FFFFFF" track="rgba(255,255,255,0.18)" fill={gold} />
            <Flame x={475} y={1640} scale={1.1} />
            <T x={540} y={1875} size={28} fill="#FFFFFF" anchor="middle" spacing={2}>{URL_LINE}</T>
        </G>
    );
}

function DuoLetter({ d, uid, letter }: { d: DuoData; uid: string; letter: LetterChoice }) {
    const words = duoLetter({ couple: d.couple, me: first(d.me.name), them: first(d.them.name), mine: d.me.streak, theirs: d.them.streak, goal: d.goals[0] ?? null }, letter);
    return (
        <LetterPaper uid={uid} picture={d.them.picture} preset={d.them.preset} name={d.them.name}>
            <LetterText {...words} closing={d.couple ? 'All my love,' : 'Your friend,'} />
            <Row people={[d.me, d.them]} cx={540} y={1640} size={120} uid={uid} />
        </LetterPaper>
    );
}

type Props = { width: number; letter?: LetterChoice } & ({ kind: 'goal'; style: GoalStyle; data: GoalData; amounts: boolean } | { kind: 'duo'; style: DuoStyle; data: DuoData });

export const GoalArt = forwardRef<any, Props>(function GoalArt(props, ref) {
    const size = props.kind === 'goal' && props.style === 'tracker' ? CARD_SIZE.a4 : CARD_SIZE.story;
    const uid = `${props.kind}-${props.style}`;
    const letter = props.letter ?? { index: todaysLetter() };
    const art = () => {
        if (props.kind === 'goal') {
            if (props.style === 'card') return <GoalCard d={props.data} amounts={props.amounts} uid={uid} />;
            if (props.style === 'tracker') return <Tracker d={props.data} amounts={props.amounts} uid={uid} />;
            return <GoalLetter d={props.data} amounts={props.amounts} uid={uid} letter={letter} />;
        }
        if (props.style === 'together') return <Together d={props.data} uid={uid} />;
        if (props.style === 'joint') return <Joint d={props.data} uid={uid} />;
        return <DuoLetter d={props.data} uid={uid} letter={letter} />;
    };
    return (
        <Svg ref={ref} width={props.width} height={(props.width * size.height) / size.width} viewBox={`0 0 ${size.width} ${size.height}`} fontFamily={FONT}>
            {art()}
        </Svg>
    );
});
