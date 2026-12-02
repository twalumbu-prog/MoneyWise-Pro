import { forwardRef } from 'react';
import { Platform } from 'react-native';
import Svg, { Circle, ClipPath, Defs, G, Image as SvgImage, LinearGradient, Path, RadialGradient, Rect, Stop, Text as SvgText } from 'react-native-svg';
import type { PersonProfile } from 'core';
import { AVATAR_PRESETS } from '../components/UserAvatar';
import { LEAGUE_METALS, METALS } from './Medal';
import { myLetter, todaysLetter, type LetterChoice } from './letters';

/**
 * The picture a person shares: their photo, their league badge and how often they look after their money. Drawn in SVG so it can
 * be saved as a PNG on the phone itself. How often, never how much.
 *
 * Seven styles to swipe between:
 *   poster   the year at a glance: the photo in an arch between rising coin stacks, ranked habits and awards on a white card
 *   replay   soft washes of colour (pink and purple, or neutral), very large figures, a short stack of rows
 *   recap    a collage: the photo and a mixed-type title in the middle, a drawing for each figure around it
 *   wallet   a wallet with your MoneyWise card sliding out of it
 *   letter   a letter to you, with your photo as the stamp and your league as the seal
 *   print    a wall poster made for paper (A4): your month as a calendar of days you showed up
 *   note     ours: a MoneyWise "streak note", the photo as its portrait (plainly not money)
 * and two shapes: `story` for a WhatsApp status or Instagram story, `wide` for the preview of a shared link.
 */
/** The link's picture is saved smaller than it is drawn: chat apps skip previews for heavy images. */
export const LINK_EXPORT = { width: 800, height: 420 };
export const CARD_SIZE = { story: { width: 1080, height: 1920 }, wide: { width: 1200, height: 630 }, a4: { width: 1240, height: 1754 } };

export type ReplayTone = 'sunset' | 'neutral';
export interface CardTheme { id: 'poster' | 'replay' | 'recap' | 'wallet' | 'letter' | 'note' | 'print'; name: string; bg: string; ink: string; muted: string; accent: string; up: string; tone?: ReplayTone }
export const CARD_THEMES: CardTheme[] = [
    { id: 'poster', name: 'Poster', bg: '#0B1F4D', ink: '#FFFFFF', muted: '#AFC0EA', accent: '#FFC83D', up: '#7CFFB2' },
    { id: 'replay', name: 'Replay', bg: '#170A26', ink: '#FFFFFF', muted: '#E4D8F2', accent: '#FFD25E', up: '#7CFFB2' },
    { id: 'recap', name: 'Recap', bg: '#10241D', ink: '#FFFFFF', muted: '#A9C4B8', accent: '#FF8A3D', up: '#C8FF4D' },
    { id: 'wallet', name: 'Wallet', bg: '#E9E2D3', ink: '#FFFFFF', muted: '#D6C3AE', accent: '#F4C766', up: '#7CFFB2' },
    { id: 'letter', name: 'Letter', bg: '#D9CDB4', ink: '#33261A', muted: '#7C6A55', accent: '#B23A2B', up: '#16803C' },
    { id: 'note', name: 'Streak note', bg: '#0E3B2E', ink: '#12382C', muted: '#587A6C', accent: '#B8860B', up: '#16803C' },
    { id: 'print', name: 'Print poster', bg: '#F6F2EA', ink: '#1C1B19', muted: '#8B857A', accent: '#E4572E', up: '#16803C' },
];
/** Replay comes in two colourings. */
const REPLAY_TONES: Record<ReplayTone, { bg: string; washes: [string, string, string]; muted: string; accent: string }> = {
    sunset: { bg: '#170A26', washes: ['#FF2D78', '#6A38FF', '#FF7A00'], muted: '#E4D8F2', accent: '#FFD25E' },
    neutral: { bg: '#161614', washes: ['#9C968A', '#4E5A66', '#B59E7E'], muted: '#D9D5CC', accent: '#F0DDB8' },
};
export const themeInTone = (t: CardTheme, tone: ReplayTone): CardTheme => (t.id === 'replay' ? { ...t, tone, bg: REPLAY_TONES[tone].bg, muted: REPLAY_TONES[tone].muted, accent: REPLAY_TONES[tone].accent } : t);

export const FONT = Platform.select({ ios: 'Helvetica', android: 'sans-serif', default: 'Helvetica, Arial, sans-serif' });
export const SERIF = Platform.select({ ios: 'Georgia', android: 'serif', default: 'Georgia, Times New Roman, serif' });
const MONO = Platform.select({ ios: 'Courier', android: 'monospace', default: 'Courier New, monospace' });
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('') || '?';
export const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const count = (n: number) => (n >= 10000 ? `${Math.round(n / 1000)}k` : n.toLocaleString('en-US'));
/** The largest size (up to `max`) at which heavy capitals of this length fit in `width`. */
export const fit = (text: string, max: number, width: number) => Math.min(max, Math.floor(width / (Math.max(1, text.length) * 0.68)));

export const T = ({ children, size, fill, x, y, anchor = 'start', weight = '900', spacing = 0, opacity }: { children: string; size: number; fill: string; x: number; y: number; anchor?: 'start' | 'middle' | 'end'; weight?: '900' | '700' | '400'; spacing?: number; opacity?: number }) => (
    <SvgText x={x} y={y} fontSize={size} fontWeight={weight} fontFamily={FONT} fill={fill} textAnchor={anchor} letterSpacing={spacing} fillOpacity={opacity}>{children}</SvgText>
);

/** A two-tone flame with a curl to it. Drawn in a 100 × 120 box. */
export const Flame = ({ x, y, scale }: { x: number; y: number; scale: number }) => (
    <G transform={`translate(${x} ${y}) scale(${scale})`}>
        <Path d="M54 0 C50 22 66 30 76 44 C90 61 94 74 91 86 C86 107 69 120 48 120 C24 120 7 103 8 80 C9 64 17 52 28 42 C28 53 32 61 40 64 C35 40 40 17 54 0 Z" fill="#FF5A0A" />
        <Path d="M52 56 C52 70 72 77 72 95 C72 108 62 116 50 116 C37 116 28 108 28 96 C28 86 33 80 39 74 C39 82 42 87 47 88 C43 77 45 66 52 56 Z" fill="#FFC531" />
        <Path d="M50 90 C55 97 61 99 60 106 C59 112 55 115 50 115 C44 115 40 111 40 106 C40 99 47 97 50 90 Z" fill="#FFF3C4" />
    </G>
);

type Shape = 'rounded' | 'arch' | 'oval';
const outline = (shape: Shape, x: number, y: number, w: number, h: number) => {
    if (shape === 'oval') return `M${x + w / 2} ${y} A${w / 2} ${h / 2} 0 1 1 ${x + w / 2 - 0.01} ${y} Z`;
    const r = shape === 'arch' ? w / 2 : w * 0.07, b = shape === 'arch' ? 36 : r;
    return `M${x} ${y + r} A${r} ${r} 0 0 1 ${x + r} ${y} L${x + w - r} ${y} A${r} ${r} 0 0 1 ${x + w} ${y + r} L${x + w} ${y + h - b} A${b} ${b} 0 0 1 ${x + w - b} ${y + h} L${x + b} ${y + h} A${b} ${b} 0 0 1 ${x} ${y + h - b} Z`;
};

/** The person's photo, their chosen character, or (only if they have neither) their initials, cut to a shape. */
export function Portrait({ x, y, size, height, picture, preset, name, id, shape = 'rounded' }: { x: number; y: number; size: number; height?: number; picture: string | null; preset: string | null; name: string; id: string; shape?: Shape }) {
    const h = height ?? size;
    const big = Math.max(size, h);
    const face = preset ? AVATAR_PRESETS.find((p) => p.id === preset) ?? null : null;
    const d = outline(shape, x, y, size, h);
    return (
        <G>
            <Defs><ClipPath id={id}><Path d={d} /></ClipPath></Defs>
            <Path d={d} fill={face?.bg ?? '#E8EEFB'} />
            {picture ? (
                <SvgImage x={x} y={y} width={size} height={h} href={{ uri: picture }} preserveAspectRatio="xMidYMid slice" clipPath={`url(#${id})`} />
            ) : face ? (
                <G transform={`translate(${x + (size - big * 0.9) / 2} ${y + (h - big * 0.9) / 2}) scale(${(big * 0.9) / 100})`}>
                    <Path d="M22 46 A28 28 0 0 1 78 46" stroke={face.fg} strokeWidth="9" strokeLinecap="round" fill="none" />
                    {face.shape === 'cool' ? <Rect x="31" y="50" width="38" height="10" rx="5" fill={face.fg} /> : (
                        <><Circle cx="40" cy="55" r="5" fill={face.fg} />{face.shape === 'wink' ? <Path d="M55 55 h10" stroke={face.fg} strokeWidth="4" strokeLinecap="round" /> : <Circle cx="60" cy="55" r="5" fill={face.fg} />}</>
                    )}
                    {face.shape === 'calm' ? <Path d="M42 70 h16" stroke={face.fg} strokeWidth="4" strokeLinecap="round" /> : <Path d="M40 68 Q50 77 60 68" stroke={face.fg} strokeWidth="4" strokeLinecap="round" fill="none" />}
                </G>
            ) : (
                <T x={x + size / 2} y={y + h * 0.62} size={Math.min(size, h) * 0.34} fill="#0B57D0" anchor="middle">{initials(name)}</T>
            )}
        </G>
    );
}

const SHIELD = 'M50 3 L90 16 L90 50 C90 74 73 89 50 97 C27 89 10 74 10 50 L10 16 Z';
/** The league badge as a sticker: the same shield and metal as in the app, with a white edge and the league's name. */
function LeagueBadge({ x, y, size, index, name, id }: { x: number; y: number; size: number; index: number; name: string; id: string }) {
    const m = METALS[LEAGUE_METALS[index] ?? 'BRONZE'];
    const k = size / 100;
    return (
        <G transform={`translate(${x} ${y}) rotate(8 ${size / 2} ${size / 2}) scale(${k})`}>
            <Defs><LinearGradient id={id} x1="0" y1="0" x2="1" y2="1"><Stop offset="0" stopColor={m.light} /><Stop offset="1" stopColor={m.dark} /></LinearGradient></Defs>
            <Path d={SHIELD} fill="#FFFFFF" stroke="#FFFFFF" strokeWidth={11} strokeLinejoin="round" />
            <Path d={SHIELD} fill={m.rim} />
            <Path d={SHIELD} transform="translate(6 6) scale(0.88)" fill={`url(#${id})`} />
            <Path d="M50 24 L56 38 L71 39 L59.500 49 L63 64 L50 56 L37 64 L40.500 49 L29 39 L44 38 Z" fill="#FFFFFF" />
            <T x={50} y={79} size={fit(name.toUpperCase(), 13, 62)} fill="#FFFFFF" anchor="middle">{name.toUpperCase()}</T>
        </G>
    );
}

const growth = (now?: number, before?: number) => (before && now && now > before ? Math.round(((now - before) / before) * 100) : null);

interface Data { person: PersonProfile; picture: string | null; preset: string | null; title: string; theme: CardTheme; uid: string; year: string; letter: LetterChoice }

const Footer = ({ c, y = 1880 }: { c: CardTheme; y?: number }) => (
    <G>
        <Flame x={72} y={y - 62} scale={0.62} />
        <T x={1008} y={y - 12} size={30} fill={c.ink} anchor="end" spacing={1}>MONEYWISE.BLUEOPUS.CLOUD</T>
    </G>
);

/** The habits, most done first: what a "top songs" list is for music. */
const habitsOf = (p: PersonProfile) => [
    { name: 'Tracking', n: p.highlights?.tracked ?? 0 },
    { name: 'Saving', n: p.highlights?.saves ?? 0 },
    { name: 'Showing up', n: p.highlights?.days30 ?? 0 },
    { name: 'Winning awards', n: p.awards.length },
].sort((a, b) => b.n - a.n);

/** One coin lying flat: its milled edge, and the face seen at a slant. */
const FlatCoin = ({ x, y, w }: { x: number; y: number; w: number }) => {
    const rx = w / 2, ry = w * 0.17, thick = 22, cx = x + rx;
    return (
        <G>
            <Path d={`M${x} ${y} v${thick} a${rx} ${ry} 0 0 0 ${w} 0 v${-thick} Z`} fill="#C98A12" />
            <Path d={Array.from({ length: 9 }, (_, i) => { const px = x + (w * (i + 1)) / 10; const dip = ry * Math.sqrt(Math.max(0, 1 - ((px - cx) / rx) ** 2)); return `M${px} ${y + dip + 3} v${thick - 6}`; }).join(' ')} stroke="#8F5F06" strokeWidth={3} fill="none" />
            <Path d={`M${x} ${y} a${rx} ${ry} 0 1 0 ${w} 0 a${rx} ${ry} 0 1 0 ${-w} 0 Z`} fill="#FFD454" stroke="#8F5F06" strokeWidth={2.5} />
            <Path d={`M${x + w * 0.17} ${y} a${rx * 0.66} ${ry * 0.62} 0 1 0 ${w * 0.66} 0 a${rx * 0.66} ${ry * 0.62} 0 1 0 ${-w * 0.66} 0 Z`} fill="#F6C23A" stroke="#FFE89A" strokeWidth={2.5} />
        </G>
    );
};
/** A stack of coins, `n` high, standing on `base`. Each sits a touch off the one below, as real piles do. */
const Coins = ({ x, base, n }: { x: number; base: number; n: number }) => (
    <G>{Array.from({ length: n }, (_, i) => <FlatCoin key={i} x={x + ((i * 7) % 11) - 5} y={base - 40 - i * 27} w={92} />)}</G>
);
/** A coin standing up, face on: rim, ring of beads and a K. */
const FaceCoin = ({ cx, cy, r, tilt }: { cx: number; cy: number; r: number; tilt: number }) => (
    <G transform={`rotate(${tilt} ${cx} ${cy})`}>
        <Circle cx={cx + 7} cy={cy + 5} r={r} fill="#A8700A" />
        <Circle cx={cx} cy={cy} r={r} fill="#FFD454" stroke="#8F5F06" strokeWidth={3} />
        <Circle cx={cx} cy={cy} r={r * 0.82} fill="#F6C23A" stroke="#FFE89A" strokeWidth={4} />
        <Circle cx={cx} cy={cy} r={r * 0.66} fill="none" stroke="#B57C0C" strokeWidth={4} strokeDasharray="2 10" strokeLinecap="round" />
        <T x={cx} y={cy + r * 0.27} size={r * 0.76} fill="#8F5F06" anchor="middle">K</T>
    </G>
);

function Poster({ person, picture, preset, title, theme: c, uid, year }: Data) {
    const st = person.stats!;
    const h = person.highlights;
    const awards = person.awards.slice(0, 3);
    const habits = habitsOf(person).slice(0, 3);
    const navy = '#0B1F4D', grey = '#6B7490';
    const ranked = (x: number, label: string, rows: string[], empty: string) => (
        <G>
            <T x={x} y={1215} size={26} fill={grey} weight="700" spacing={2}>{label}</T>
            {(rows.length ? rows : [empty]).map((row, i) => (
                <G key={row}>
                    <Circle cx={x + 24} cy={1278 + i * 74} r={24} fill={c.accent} />
                    <T x={x + 24} y={1289 + i * 74} size={30} fill={navy} anchor="middle">{`${i + 1}`}</T>
                    <T x={x + 64} y={1291 + i * 74} size={34} fill={navy} weight="700">{clip(row, 18)}</T>
                </G>
            ))}
        </G>
    );
    const figures = [['Day streak', `${st.streak}`], ['Best streak', `${st.best}`], ['Active /30', `${h?.days30 ?? 0}`], ['Tracked', count(h?.tracked ?? 0)]];
    return (
        <G>
            <Defs><LinearGradient id={`bg-${uid}`} x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor="#1C4FBF" /><Stop offset="1" stopColor={c.bg} /></LinearGradient></Defs>
            <Rect x={0} y={0} width={1080} height={1920} fill={`url(#bg-${uid})`} />
            <T x={72} y={110} size={34} fill={c.ink} spacing={6}>MONEYWISE</T>
            <Rect x={850} y={64} width={158} height={64} rx={32} fill={c.accent} />
            <T x={929} y={108} size={34} fill={navy} anchor="middle">{year}</T>
            <Coins x={22} base={940} n={6} /><Coins x={112} base={940} n={11} />
            <Coins x={874} base={940} n={14} /><Coins x={966} base={940} n={19} />
            <FaceCoin cx={118} cy={500} r={76} tilt={-14} />
            <FaceCoin cx={948} cy={290} r={62} tilt={16} />
            <FaceCoin cx={190} cy={895} r={52} tilt={10} />
            <Path d={outline('arch', 222, 150, 636, 790)} fill="none" stroke={c.accent} strokeWidth={30} />
            <Portrait x={222} y={150} size={636} height={790} shape="arch" picture={picture} preset={preset} name={person.name} id={`face-${uid}`} />
            <LeagueBadge x={760} y={830} size={200} index={st.league.index} name={st.league.name} id={`badge-${uid}`} />
            <T x={540} y={1040} size={fit(person.name, 60, 940)} fill={c.ink} anchor="middle">{clip(person.name, 30)}</T>
            <T x={540} y={1092} size={fit(title, 32, 940)} fill={c.accent} anchor="middle" weight="700">{title}</T>
            <Rect x={48} y={1140} width={984} height={660} rx={48} fill="#FFFFFF" />
            {ranked(88, 'TOP HABITS', habits.map((x) => x.name), '')}
            {ranked(570, 'LATEST AWARDS', awards.map((a) => a.name), 'First one soon')}
            <Rect x={88} y={1500} width={904} height={3} fill="#E6E9F2" />
            {figures.map(([label, value], i) => (
                <G key={label}>
                    <T x={88 + (i % 2) * 482} y={1560 + Math.floor(i / 2) * 130} size={28} fill={grey} weight="700">{label}</T>
                    <T x={88 + (i % 2) * 482} y={1635 + Math.floor(i / 2) * 130} size={76} fill={navy}>{value}</T>
                </G>
            ))}
            <Footer c={c} y={1885} />
        </G>
    );
}

/** A soft wash of one colour that fades to nothing: no edges. */
const Wash = ({ id, cx, cy, r, color }: { id: string; cx: number; cy: number; r: number; color: string }) => (
    <G>
        <Defs><RadialGradient id={id} cx="50%" cy="50%" r="50%"><Stop offset="0" stopColor={color} stopOpacity={0.95} /><Stop offset="0.55" stopColor={color} stopOpacity={0.45} /><Stop offset="1" stopColor={color} stopOpacity={0} /></RadialGradient></Defs>
        <Rect x={cx - r} y={cy - r} width={r * 2} height={r * 2} fill={`url(#${id})`} />
    </G>
);
const Washes = ({ uid, w, h, tone = 'sunset' }: { uid: string; w: number; h: number; tone?: ReplayTone }) => {
    const [a, b, c] = REPLAY_TONES[tone].washes;
    return (
        <G>
            <Wash id={`w1-${uid}`} cx={w * 0.08} cy={h * 0.08} r={Math.max(w, h) * 0.48} color={a} />
            <Wash id={`w2-${uid}`} cx={w * 0.98} cy={h * 0.36} r={Math.max(w, h) * 0.46} color={b} />
            <Wash id={`w3-${uid}`} cx={w * 0.12} cy={h * 0.96} r={Math.max(w, h) * 0.5} color={c} />
        </G>
    );
};

function Replay({ person, picture, preset, title, theme: c, uid, year }: Data) {
    const st = person.stats!;
    const h = person.highlights;
    const up = growth(h?.days30, h?.daysBefore);
    const rows = [
        { label: 'Active days this month', value: `${h?.days30 ?? 0}`, extra: up !== null ? `▲ ${up}%` : '' },
        { label: 'Transactions tracked', value: count(h?.tracked ?? 0), extra: '' },
        { label: 'Times saved', value: count(h?.saves ?? 0), extra: '' },
    ];
    return (
        <G>
            <Washes uid={uid} w={1080} h={1920} tone={c.tone} />
            <T x={72} y={150} size={104} fill={c.ink} spacing={-3}>Money</T>
            <T x={72} y={270} size={140} fill={c.ink} spacing={-5}>Replay</T>
            <T x={1008} y={150} size={44} fill={c.accent} anchor="end">{year}</T>
            <T x={72} y={335} size={fit(title, 38, 930)} fill={c.muted} weight="700">{title}</T>
            <Portrait x={230} y={385} size={620} picture={picture} preset={preset} name={person.name} id={`face-${uid}`} />
            <LeagueBadge x={740} y={870} size={200} index={st.league.index} name={st.league.name} id={`badge-${uid}`} />
            <T x={72} y={1100} size={fit(person.name, 58, 650)} fill={c.ink}>{clip(person.name, 26)}</T>
            <T x={72} y={1150} size={32} fill={c.muted} weight="400">{`${st.league.name} League · ${person.awards.length} awards`}</T>
            <T x={60} y={1440} size={310} fill={c.ink} spacing={-14}>{String(st.streak)}</T>
            <T x={92 + String(st.streak).length * 202} y={1320} size={62} fill={c.ink}>day</T>
            <T x={92 + String(st.streak).length * 202} y={1390} size={62} fill={c.accent}>streak</T>
            <T x={92 + String(st.streak).length * 202} y={1440} size={30} fill={c.muted} weight="700">{`best ${st.best}`}</T>
            {rows.map((row, i) => (
                <G key={row.label}>
                    <Rect x={56} y={1485 + i * 106} width={968} height={92} rx={28} fill="#FFFFFF" fillOpacity={0.15} />
                    <T x={92} y={1543 + i * 106} size={34} fill={c.ink} weight="700">{row.label}</T>
                    {!!row.extra && <T x={800} y={1543 + i * 106} size={28} fill={c.up} anchor="end">{row.extra}</T>}
                    <T x={988} y={1548 + i * 106} size={48} fill={c.ink} anchor="end">{row.value}</T>
                </G>
            ))}
            <Footer c={c} y={1890} />
        </G>
    );
}

/** Line drawings, each in a 100 × 100 box. */
const DOODLES = {
    pig: 'M18 52 C18 34 34 26 52 26 C66 26 76 31 80 40 L90 42 L90 58 L80 60 C77 66 74 69 70 71 L70 83 L60 83 L58 74 C52 75 46 75 40 74 L38 83 L28 83 L28 69 C22 65 18 59 18 52 Z M18 50 C9 49 8 39 15 38 M42 34 C48 31 56 31 62 34 M71 45 L73 45 M45 18 A8 8 0 1 0 55 18 A8 8 0 1 0 45 18',
    cup: 'M32 14 L68 14 L66 40 C64 54 56 60 50 60 C44 60 36 54 34 40 Z M32 20 C17 18 18 41 37 42 M68 20 C83 18 82 41 63 42 M50 60 L50 74 M42 74 L58 74 L63 87 L37 87 Z M50 25 L53 33 L61 33 L55 38 L57 46 L50 41 L43 46 L45 38 L39 33 L47 33 Z',
    fire: 'M54 6 C49 25 74 36 77 61 C79 80 66 93 50 93 C33 93 21 80 23 63 C24 52 30 46 37 41 C36 52 40 56 47 57 C40 37 43 19 54 6 Z M51 60 C56 69 64 72 62 82 C59 90 42 90 39 82 C38 73 47 71 51 60',
    slip: 'M28 10 L72 10 L72 90 L64 83 L57 90 L50 83 L43 90 L36 83 L28 90 Z M38 28 L62 28 M38 42 L62 42 M38 56 L52 56 M57 66 L63 66',
};
const Doodle = ({ d, x, y, size, color }: { d: string; x: number; y: number; size: number; color: string }) => (
    <G transform={`translate(${x} ${y}) scale(${size / 100})`}>
        <Path d={d} stroke={color} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" fill="none" />
        {/* A second, slightly off pass, so it reads as drawn by hand. */}
        <Path d={d} transform="translate(0.9 -0.7) rotate(0.9 50 50)" stroke={color} strokeWidth={1.1} strokeOpacity={0.65} strokeLinecap="round" fill="none" />
    </G>
);

function Recap({ person, picture, preset, theme: c, uid }: Data) {
    const st = person.stats!;
    const h = person.highlights;
    const thisWeek = h?.week.filter(Boolean).length ?? 0;
    const spot = (d: string, x: number, y: number, label: string, value: string, note: string, tilt: number) => (
        <G transform={`rotate(${tilt} ${x + 200} ${y + 240})`}>
            <Doodle d={d} x={x + 40} y={y} size={320} color={c.accent} />
            <T x={x + 200} y={y + 366} size={30} fill={c.muted} anchor="middle" weight="700" spacing={2}>{label}</T>
            <T x={x + 200} y={y + 436} size={72} fill={c.ink} anchor="middle">{value}</T>
            <T x={x + 200} y={y + 478} size={28} fill={c.muted} anchor="middle" weight="400">{note}</T>
        </G>
    );
    return (
        <G>
            <Defs><LinearGradient id={`bg-${uid}`} x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor="#2E6B55" /><Stop offset="1" stopColor={c.bg} /></LinearGradient></Defs>
            <Rect x={0} y={0} width={1080} height={1920} fill={`url(#bg-${uid})`} />
            {spot(DOODLES.fire, 70, 70, 'STREAK', `${st.streak} days`, `best ${st.best}`, -4)}
            {spot(DOODLES.pig, 610, 100, 'SAVED', `${count(h?.saves ?? 0)} times`, 'and counting', 5)}
            <Portrait x={90} y={660} size={430} picture={picture} preset={preset} name={person.name} id={`face-${uid}`} />
            <LeagueBadge x={420} y={990} size={180} index={st.league.index} name={st.league.name} id={`badge-${uid}`} />
            <T x={640} y={740} size={92} fill={c.accent}>My</T>
            <T x={640} y={850} size={80} fill={c.ink} spacing={-3}>Money</T>
            <SvgText x={640} y={950} fontSize={78} fontWeight="700" fontFamily={MONO} fill={c.accent}>Habit</SvgText>
            <T x={640} y={1050} size={92} fill={c.ink} weight="400">Recap</T>
            <T x={640} y={1110} size={32} fill={c.muted} weight="700">{`${thisWeek} of the last 7 days`}</T>
            <T x={90} y={1215} size={fit(person.name, 52, 520)} fill={c.ink}>{clip(person.name, 24)}</T>
            {spot(DOODLES.slip, 70, 1275, 'TRACKED', count(h?.tracked ?? 0), 'transactions', 4)}
            {spot(DOODLES.cup, 610, 1300, 'AWARDS', `${person.awards.length}`, `${st.league.name} League`, -5)}
            <Footer c={c} y={1895} />
        </G>
    );
}

/** A chip, as on a bank card. */
export const Chip = ({ x, y }: { x: number; y: number }) => (
    <G>
        <Rect x={x} y={y} width={104} height={80} rx={14} fill="#E8C56A" />
        <Path d={`M${x} ${y + 27} H${x + 36} V${y + 53} H${x} M${x + 104} ${y + 27} H${x + 68} V${y + 53} H${x + 104} M${x + 36} ${y + 40} H${x + 68} M${x + 52} ${y} V${y + 27} M${x + 52} ${y + 53} V${y + 80}`} stroke="#9C7A24" strokeWidth={3} fill="none" />
    </G>
);

function Wallet({ person, picture, preset, title, theme: c, uid }: Data) {
    const st = person.stats!;
    const h = person.highlights;
    const behind = (y: number, color: string, label: string, value: string, tilt: number) => (
        <G transform={`rotate(${tilt} 540 ${y + 200})`}>
            <Rect x={150} y={y} width={780} height={460} rx={40} fill={color} />
            <T x={196} y={y + 70} size={32} fill="#FFFFFF" weight="700" spacing={2}>{label}</T>
            <T x={884} y={y + 78} size={54} fill="#FFFFFF" anchor="end">{value}</T>
        </G>
    );
    return (
        <G>
            <T x={72} y={150} size={96} fill="#2A1C12" spacing={-3}>My money</T>
            <T x={72} y={258} size={96} fill="#8A4B2A" spacing={-3}>wallet</T>
            <T x={74} y={320} size={fit(title, 34, 930)} fill="#6B5444" weight="700">{title}</T>
            {behind(358, '#1F6F54', 'BEST STREAK', `${st.best} days`, -2)}
            {behind(478, '#B8532F', 'TIMES SAVED', count(h?.saves ?? 0), 2)}
            {/* Your card, sliding out of the wallet */}
            <Defs><LinearGradient id={`card-${uid}`} x1="0" y1="0" x2="1" y2="1"><Stop offset="0" stopColor="#2457D6" /><Stop offset="1" stopColor="#0A1B4A" /></LinearGradient></Defs>
            <Rect x={90} y={590} width={900} height={600} rx={48} fill={`url(#card-${uid})`} />
            <T x={140} y={672} size={36} fill="#FFFFFF" spacing={5}>MONEYWISE</T>
            <Chip x={140} y={720} />
            <Portrait x={680} y={640} size={260} picture={picture} preset={preset} name={person.name} id={`face-${uid}`} />
            <T x={140} y={940} size={116} fill="#FFFFFF" spacing={-3}>{String(st.streak)}</T>
            <T x={155 + String(st.streak).length * 74} y={898} size={34} fill="#FFFFFF">DAY</T>
            <T x={155 + String(st.streak).length * 74} y={940} size={34} fill="#F4C766">STREAK</T>
            <SvgText x={140} y={1040} fontSize={44} fontWeight="700" fontFamily={MONO} fill="#E8ECF8" letterSpacing={4}>{clip(person.name.toUpperCase(), 24)}</SvgText>
            <LeagueBadge x={860} y={880} size={150} index={st.league.index} name={st.league.name} id={`badge-${uid}`} />
            {/* The wallet's front pocket */}
            <Path d="M40 1120 Q40 1080 82 1080 L390 1080 C430 1080 450 1150 540 1150 C630 1150 650 1080 690 1080 L998 1080 Q1040 1080 1040 1120 L1040 1770 Q1040 1830 980 1830 L100 1830 Q40 1830 40 1770 Z" fill="#6E3F23" />
            <Path d="M74 1114 L392 1114 C428 1118 452 1184 540 1184 C628 1184 652 1118 688 1114 L1006 1114 L1006 1760 Q1006 1796 970 1796 L110 1796 Q74 1796 74 1760 Z" stroke="#D8A982" strokeWidth={4} strokeDasharray="16 12" fill="none" />
            <T x={130} y={1310} size={34} fill={c.muted} weight="700">Active days this month</T>
            <T x={130} y={1420} size={104} fill={c.ink}>{`${h?.days30 ?? 0}`}</T>
            <T x={600} y={1310} size={34} fill={c.muted} weight="700">Transactions tracked</T>
            <T x={600} y={1420} size={104} fill={c.ink}>{count(h?.tracked ?? 0)}</T>
            <T x={130} y={1550} size={34} fill={c.muted} weight="700">League</T>
            <T x={130} y={1630} size={62} fill={c.accent}>{st.league.name}</T>
            <T x={600} y={1550} size={34} fill={c.muted} weight="700">Awards</T>
            <T x={600} y={1630} size={62} fill={c.accent}>{`${person.awards.length}`}</T>
            <T x={540} y={1750} size={28} fill={c.muted} anchor="middle" spacing={2}>MONEYWISE.BLUEOPUS.CLOUD</T>
        </G>
    );
}

/** Words set as a letter: one line each. */
export const Lines = ({ x, y, lines, size = 40, gap = 62, fill }: { x: number; y: number; lines: string[]; size?: number; gap?: number; fill: string }) => (
    <G>{lines.map((line, i) => <SvgText key={i} x={x} y={y + i * gap} fontSize={size} fontFamily={SERIF} fill={fill}>{line}</SvgText>)}</G>
);

/** Writing paper with an airmail edge, a stamp (the photo) and a seal. */
export function LetterPaper({ uid, picture, preset, name, badge, children }: { uid: string; picture: string | null; preset: string | null; name: string; badge?: { index: number; name: string }; children: any }) {
    const stripes = Array.from({ length: 27 }, (_, i) => i);
    const holes = Array.from({ length: 9 }, (_, i) => 700 + i * 36);
    return (
        <G>
            <Rect x={0} y={0} width={1080} height={1920} fill="#D9CDB4" />
            <Rect x={52} y={72} width={976} height={1776} fill="#000000" fillOpacity={0.1} />
            <Rect x={44} y={60} width={992} height={1776} fill="#FBF6EA" />
            {stripes.map((i) => <Path key={i} d={`M${44 + i * 36} 60 h18 l-18 28 h-18 Z M${44 + i * 36} 1808 h18 l-18 28 h-18 Z`} fill={i % 2 ? '#B23A2B' : '#2B4C8C'} />)}
            {Array.from({ length: 19 }, (_, i) => <Rect key={i} x={110} y={566 + i * 62} width={860} height={2} fill="#E5DAC2" />)}
            <G transform="rotate(4 840 300)">
                <Rect x={686} y={138} width={320} height={372} fill="#FFFFFF" />
                {holes.map((x) => <G key={x}><Circle cx={x} cy={138} r={9} fill="#FBF6EA" /><Circle cx={x} cy={510} r={9} fill="#FBF6EA" /></G>)}
                <Portrait x={706} y={158} size={280} height={290} picture={picture} preset={preset} name={name} id={`stamp-${uid}`} />
                <SvgText x={846} y={488} fontSize={26} fontFamily={SERIF} fill="#33261A" textAnchor="middle">MoneyWise Post</SvgText>
            </G>
            {/* Postmark */}
            <Path d="M560 300 q40 -22 80 0 t80 0 M560 330 q40 -22 80 0 t80 0 M560 360 q40 -22 80 0 t80 0" stroke="#33261A" strokeOpacity={0.35} strokeWidth={4} fill="none" />
            {children}
            {badge && <LeagueBadge x={760} y={1500} size={210} index={badge.index} name={badge.name} id={`seal-${uid}`} />}
            <T x={540} y={1884} size={28} fill="#33261A" anchor="middle" spacing={2}>MONEYWISE.BLUEOPUS.CLOUD</T>
        </G>
    );
}

/** A letter's greeting, words and signature, set on the paper. */
export function LetterText({ to, body, sign, closing, y = 620 }: { to: string; body: string[]; sign: string; closing: string; y?: number }) {
    const greeting = `Dear ${clip(to, 16)},`;
    const after = Math.max(1470, y + body.length * 62 + 40);
    return (
        <G>
            <SvgText x={110} y={440} fontSize={fit(greeting, 76, 520)} fontStyle="italic" fontFamily={SERIF} fill="#33261A">{greeting}</SvgText>
            <Lines x={110} y={y} lines={body} fill="#33261A" />
            <SvgText x={110} y={after} fontSize={40} fontFamily={SERIF} fill="#33261A">{closing}</SvgText>
            <SvgText x={110} y={after + 90} fontSize={fit(sign, 62, 640)} fontStyle="italic" fontFamily={SERIF} fill="#2B4C8C">{clip(sign, 30)}</SvgText>
        </G>
    );
}

function Letter({ person, picture, preset, title, uid, letter }: Data) {
    const st = person.stats!;
    const h = person.highlights;
    const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    const words = myLetter({ first: person.name.split(' ')[0], streak: st.streak, best: st.best, days: h?.days30 ?? 0, tracked: count(h?.tracked ?? 0), saves: count(h?.saves ?? 0) }, letter);
    return (
        <LetterPaper uid={uid} picture={picture} preset={preset} name={person.name} badge={st.league}>
            <Lines x={110} y={190} lines={[date]} size={30} fill="#7C6A55" />
            <SvgText x={110} y={520} fontSize={30} fontStyle="italic" fontFamily={SERIF} fill="#B23A2B">{clip(title, 46)}</SvgText>
            <LetterText {...words} closing="Yours," />
        </LetterPaper>
    );
}

/** Made for paper: lots of white, one big line, and the month as days to be proud of. */
function Print({ person, picture, preset, theme: c, uid, year }: Data) {
    const st = person.stats!;
    const h = person.highlights;
    const month = h?.month ?? Array.from({ length: 30 }, () => false);
    return (
        <G>
            <Rect x={40} y={40} width={1160} height={1674} fill="none" stroke={c.ink} strokeWidth={3} />
            <T x={90} y={120} size={28} fill={c.ink} spacing={10}>MONEYWISE</T>
            <T x={1150} y={120} size={28} fill={c.muted} anchor="end" spacing={6}>{year}</T>
            <SvgText x={620} y={270} fontSize={118} fontFamily={SERIF} fill={c.ink} textAnchor="middle">Small steps,</SvgText>
            <SvgText x={620} y={390} fontSize={118} fontStyle="italic" fontFamily={SERIF} fill={c.accent} textAnchor="middle">every day.</SvgText>
            <Path d={outline('arch', 370, 450, 500, 580)} fill="none" stroke={c.accent} strokeWidth={22} />
            <Portrait x={370} y={450} size={500} height={580} shape="arch" picture={picture} preset={preset} name={person.name} id={`face-${uid}`} />
            <LeagueBadge x={790} y={900} size={170} index={st.league.index} name={st.league.name} id={`badge-${uid}`} />
            <SvgText x={620} y={1110} fontSize={fit(person.name, 54, 1000)} fontFamily={SERIF} fill={c.ink} textAnchor="middle">{clip(person.name, 32)}</SvgText>
            <T x={620} y={1160} size={26} fill={c.muted} anchor="middle" weight="700" spacing={4}>{`${st.streak} DAY STREAK  ·  BEST ${st.best}`}</T>
            {month.map((done, i) => {
                const x = 170 + (i % 10) * 100, y = 1250 + Math.floor(i / 10) * 100;
                return <G key={i}><Circle cx={x} cy={y} r={36} fill={done ? c.accent : 'none'} stroke={done ? c.accent : '#CFC8BA'} strokeWidth={3} />{done && <Path d={`M${x - 14} ${y} l10 11 l19 -21`} stroke="#FFFFFF" strokeWidth={7} strokeLinecap="round" strokeLinejoin="round" fill="none" />}</G>;
            })}
            <T x={620} y={1560} size={26} fill={c.muted} anchor="middle" weight="700" spacing={3}>{`${h?.days30 ?? 0} OF THE LAST 30 DAYS`}</T>
            <SvgText x={620} y={1640} fontSize={34} fontStyle="italic" fontFamily={SERIF} fill={c.ink} textAnchor="middle">{`${count(h?.tracked ?? 0)} transactions tracked, ${count(h?.saves ?? 0)} times saved.`}</SvgText>
            <T x={620} y={1690} size={20} fill={c.muted} anchor="middle" spacing={3}>MONEYWISE.BLUEOPUS.CLOUD</T>
        </G>
    );
}

/** Fine wavy lines, as printed on certificates. */
const waves = (x: number, w: number, y: number, rows: number, gap: number, tall: number) =>
    Array.from({ length: rows }, (_, r) => {
        let d = `M${x} ${y + r * gap}`;
        for (let i = 0; i < Math.floor(w / 80); i++) d += ` q20 ${i % 2 ? tall : -tall} 40 0 t40 0`;
        return d;
    }).join(' ');

function Note({ person, picture, preset, title, theme: c, uid, year }: Data) {
    const st = person.stats!;
    const h = person.highlights;
    const paper = '#F4EFDD';
    const serial = `No. MW ${year} · ${String(st.streak).padStart(3, '0')}-${String(h?.tracked ?? 0).padStart(5, '0')}`;
    const rows = [['Best streak', `${st.best} days`], ['Active this month', `${h?.days30 ?? 0} days`], ['Transactions tracked', count(h?.tracked ?? 0)], ['Times saved', count(h?.saves ?? 0)]];
    const corner = (x: number, y: number, anchor: 'start' | 'end') => <T x={x} y={y} size={120} fill={c.ink} anchor={anchor} spacing={-4}>{`${st.streak}`}</T>;
    return (
        <G>
            <Rect x={0} y={0} width={1080} height={1920} fill={c.bg} />
            <Path d={waves(0, 1080, 16, 4, 12, 12)} stroke="#3E7A64" strokeWidth={2} fill="none" />
            <Rect x={44} y={80} width={992} height={1770} rx={34} fill={paper} />
            <Rect x={68} y={104} width={944} height={1722} rx={22} fill="none" stroke={c.ink} strokeWidth={5} />
            <Rect x={82} y={118} width={916} height={1694} rx={16} fill="none" stroke={c.ink} strokeWidth={1.500} />
            <Path d={`${waves(90, 880, 370, 9, 22, 20)} ${waves(90, 880, 1650, 6, 20, 16)}`} stroke={c.ink} strokeWidth={1.4} strokeOpacity={0.22} fill="none" />
            {corner(118, 245, 'start')}{corner(962, 245, 'end')}
            <T x={540} y={190} size={38} fill={c.ink} anchor="middle" spacing={8}>MONEYWISE</T>
            <T x={540} y={245} size={30} fill={c.accent} anchor="middle" weight="700" spacing={10}>STREAK NOTE</T>
            <Path d={outline('oval', 260, 300, 560, 700)} fill="none" stroke={c.ink} strokeWidth={30} />
            <Path d={outline('oval', 260, 300, 560, 700)} fill="none" stroke={c.accent} strokeWidth={14} />
            <Portrait x={260} y={300} size={560} height={700} shape="oval" picture={picture} preset={preset} name={person.name} id={`face-${uid}`} />
            <LeagueBadge x={700} y={850} size={210} index={st.league.index} name={st.league.name} id={`badge-${uid}`} />
            <T x={540} y={1095} size={28} fill={c.muted} anchor="middle" weight="700" spacing={6}>THIS CERTIFIES THAT</T>
            <T x={540} y={1180} size={fit(person.name, 72, 860)} fill={c.ink} anchor="middle">{clip(person.name, 28)}</T>
            <T x={540} y={1245} size={40} fill={c.ink} anchor="middle" weight="400">{`has kept a ${st.streak} day money streak`}</T>
            <T x={540} y={1297} size={fit(title, 28, 860)} fill={c.accent} anchor="middle" weight="700">{title}</T>
            {rows.map(([label, value], i) => (
                <G key={label}>
                    <T x={140} y={1385 + i * 76} size={34} fill={c.ink} weight="400">{label}</T>
                    <Path d={`M${160 + label.length * 18} ${1385 + i * 76} H${915 - value.length * 25}`} stroke={c.muted} strokeWidth={3} strokeDasharray="3 11" fill="none" />
                    <T x={940} y={1385 + i * 76} size={40} fill={c.ink} anchor="end">{value}</T>
                </G>
            ))}
            <Flame x={505} y={1665} scale={0.7} />
            <SvgText x={540} y={1778} fontSize={28} fontFamily={MONO} fill={c.ink} textAnchor="middle">{serial}</SvgText>
            <T x={540} y={1806} size={18} fill={c.muted} anchor="middle" weight="400">Not legal tender. Just good habits.</T>
            <T x={540} y={1895} size={28} fill={paper} anchor="middle" spacing={2}>MONEYWISE.BLUEOPUS.CLOUD</T>
        </G>
    );
}

/** The link's picture: the same style, laid out sideways. */
function Wide({ person, picture, preset, title, theme: c, uid, year }: Data) {
    const st = person.stats!;
    const h = person.highlights;
    const figures = [['BEST STREAK', `${st.best}`], ['ACTIVE /30', `${h?.days30 ?? 0}`], ['TRACKED', count(h?.tracked ?? 0)]];
    return (
        <G>
            {c.id === 'replay' && <Washes uid={uid} w={1200} h={630} tone={c.tone} />}
            {c.id === 'wallet' && <G><Rect x={0} y={0} width={1200} height={630} fill="#6E3F23" /><Rect x={24} y={24} width={1152} height={582} rx={28} fill="none" stroke="#D8A982" strokeWidth={4} strokeDasharray="16 12" /></G>}
            {c.id === 'letter' && <G><Rect x={22} y={22} width={1156} height={586} fill="#FBF6EA" />{Array.from({ length: 32 }, (_, i) => <Path key={i} d={`M${22 + i * 36} 22 h18 l-14 22 h-18 Z`} fill={i % 2 ? '#B23A2B' : '#2B4C8C'} />)}</G>}
            {c.id === 'print' && <Rect x={24} y={24} width={1152} height={582} fill="none" stroke={c.ink} strokeWidth={3} />}
            {c.id === 'note' && <G><Rect x={22} y={22} width={1156} height={586} rx={24} fill="#F4EFDD" /><Rect x={38} y={38} width={1124} height={554} rx={16} fill="none" stroke={c.ink} strokeWidth={4} /><Path d={waves(560, 580, 60, 5, 16, 14)} stroke={c.ink} strokeWidth={1.2} strokeOpacity={0.2} fill="none" /></G>}
            {c.id === 'recap' && <G><Doodle d={DOODLES.pig} x={1040} y={20} size={140} color={c.accent} /><Doodle d={DOODLES.cup} x={900} y={40} size={110} color={c.accent} /></G>}
            {c.id === 'poster' && (
                <G>
                    <Coins x={10} base={604} n={8} />
                    <T x={1160} y={110} size={64} fill={c.accent} anchor="end">{year}</T>
                </G>
            )}
            {c.id === 'poster' && <Path d={outline('arch', 100, 80, 400, 470)} fill="none" stroke={c.accent} strokeWidth={20} />}
            {c.id === 'poster' ? <Portrait x={100} y={80} size={400} height={470} shape="arch" picture={picture} preset={preset} name={person.name} id={`face-${uid}`} />
                : c.id === 'note' ? <Portrait x={110} y={80} size={390} height={470} shape="oval" picture={picture} preset={preset} name={person.name} id={`face-${uid}`} />
                    : <Portrait x={70} y={85} size={460} picture={picture} preset={preset} name={person.name} id={`face-${uid}`} />}
            <LeagueBadge x={440} y={420} size={160} index={st.league.index} name={st.league.name} id={`badge-${uid}`} />
            <T x={640} y={120} size={fit(person.name, 54, c.id === 'poster' ? 340 : 500)} fill={c.ink}>{clip(person.name, 22)}</T>
            <T x={640} y={170} size={fit(title, 28, 520)} fill={c.accent}>{title}</T>
            <T x={630} y={390} size={220} fill={c.ink} spacing={-9}>{String(st.streak)}</T>
            <T x={658 + String(st.streak).length * 142} y={310} size={46} fill={c.ink}>day</T>
            <T x={658 + String(st.streak).length * 142} y={365} size={46} fill={c.accent}>streak</T>
            {figures.map(([label, value], i) => (
                <G key={label}>
                    <T x={640 + i * 180} y={465} size={21} fill={c.muted} weight="700" spacing={1}>{label}</T>
                    <T x={640 + i * 180} y={527} size={58} fill={c.ink}>{value}</T>
                </G>
            ))}
            <T x={c.id === 'note' ? 1130 : 1160} y={c.id === 'note' ? 576 : 600} size={20} fill={c.ink} anchor="end" spacing={2}>MONEYWISE.BLUEOPUS.CLOUD</T>
        </G>
    );
}

interface Props { layout: 'story' | 'wide'; theme: CardTheme; person: PersonProfile; picture: string | null; headline: string; width: number; letter?: LetterChoice }

export const CardArt = forwardRef<any, Props>(function CardArt({ layout, theme, person, picture, headline, width, letter }, ref) {
    const size = CARD_SIZE[layout === 'story' && theme.id === 'print' ? 'a4' : layout];
    const data: Data = {
        person, picture, theme, title: headline, letter: letter ?? { index: todaysLetter() }, uid: `${layout}-${theme.id}-${theme.tone ?? ''}`, year: String(new Date().getFullYear()),
        preset: person.avatarUrl?.startsWith('preset:') ? person.avatarUrl : null,
    };
    const Story = { poster: Poster, replay: Replay, recap: Recap, wallet: Wallet, letter: Letter, note: Note, print: Print }[theme.id];
    return (
        <Svg ref={ref} width={width} height={(width * size.height) / size.width} viewBox={`0 0 ${size.width} ${size.height}`}>
            <Rect x={0} y={0} width={size.width} height={size.height} fill={theme.bg} />
            {layout === 'wide' ? <Wide {...data} /> : <Story {...data} />}
        </Svg>
    );
});
