/**
 * The words on the letter cards. Several of each, so a shared letter isn't the same one every time: a different one is offered
 * each day, "Another letter" moves on, and people can write their own.
 */
export interface LetterChoice { index: number; /** The person's own words; when set they replace ours. */ own?: { to: string; text: string } | null }
export interface Written { to: string; body: string[]; sign: string }

/** Which letter is offered today. */
export const todaysLetter = (now = new Date()) => Math.floor(now.getTime() / 86_400_000);
const pick = <T,>(list: T[], index: number) => list[((index % list.length) + list.length) % list.length];

/** Breaks a person's own words into lines that fit the page, keeping their paragraphs. */
export function wrap(text: string, width = 42, max = 13): string[] {
    const out: string[] = [];
    for (const paragraph of text.replace(/\r/g, '').split('\n')) {
        if (!paragraph.trim()) { out.push(''); continue; }
        let line = '';
        for (let word of paragraph.trim().split(/\s+/)) {
            while (word.length > width) { if (line) { out.push(line); line = ''; } out.push(word.slice(0, width)); word = word.slice(width); }
            if (!line) line = word;
            else if (line.length + 1 + word.length <= width) line += ` ${word}`;
            else { out.push(line); line = word; }
        }
        if (line) out.push(line);
    }
    return out.length > max ? [...out.slice(0, max - 1), `${out[max - 1].slice(0, width - 1)}…`] : out;
}

const own = (choice: LetterChoice, sign: string): Written | null =>
    (choice.own?.text.trim() ? { to: choice.own.to.trim() || 'you', body: wrap(choice.own.text), sign } : null);

export interface Habits { first: string; streak: number; best: number; days: number; tracked: string; saves: string }

const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
const MINE: ((h: Habits) => string[])[] = [
    (h) => ['I wanted you to see how far you’ve come.', '', `You are on a ${h.streak} day streak, and your`, `best run so far is ${days(h.best)}.`, '', `In the last month you showed up on ${days(h.days)}.`, `You have tracked ${h.tracked} transactions`, `and put money aside ${h.saves} times.`, '', 'None of it was one big moment.', 'It was small things, done again.', '', 'Keep going. I’m proud of you.'],
    (h) => ['Remember when checking your money', 'felt like something to put off?', '', `Now you have tracked ${h.tracked} transactions.`, 'You know where things go.', '', `${days(h.days)} out of the last thirty,`, 'you sat down and looked.', '', 'That is what steady looks like.', 'Not perfect. Just there.', '', 'See you tomorrow.'],
    (h) => ['A short one, because you’re busy.', '', `Streak: ${days(h.streak)}.`, `Times you saved: ${h.saves}.`, `Transactions you tracked: ${h.tracked}.`, '', 'Behind each of those is a moment', 'you chose to pay attention.', '', 'The person you are saving for', 'is you, a little later on.', '', 'They say thank you.'],
    (h) => [`Your longest run is ${days(h.best)}.`, 'You built that one day at a time,', 'and you can build the next one too.', '', 'Some weeks are loud. Money gets spent,', 'plans move, life happens.', '', `You still showed up ${days(h.days)} this month.`, '', 'There is nothing to catch up on.', 'Start from where you are.', '', 'I’m on your side.'],
    (h) => ['I have been keeping count.', '', `${h.saves} times you moved money`, 'towards something that matters to you.', '', `${h.tracked} times you wrote down the truth`, 'about what came in and what went out.', '', `And today you stand at ${days(h.streak)}.`, '', 'Whatever you are working towards,', 'it is closer than it was.', 'Carry on.'],
];

export function myLetter(h: Habits, choice: LetterChoice): Written {
    return own(choice, h.first) ?? { to: h.first, body: pick(MINE, choice.index)(h), sign: 'MoneyWise' };
}

export interface GoalWords { name: string; group: boolean; pct: number | null; money: string[]; signed: string }
export function goalLetter(g: GoalWords, choice: LetterChoice): Written {
    const we = g.group ? 'we' : 'I', We = g.group ? 'We' : 'I', are = g.group ? 'are' : 'am';
    const where = g.pct === null ? `So far ${we} have made a start.` : g.pct >= 100 ? `And ${we} made it.` : `Today ${we} ${are} ${g.pct}% of the way there.`;
    const name = g.name.length > 28 ? `${g.name.slice(0, 27)}…` : g.name;
    const versions = [
        [`This is about ${name}.`, '', `${We} decided it was worth saving for.`, where, ...g.money, '', 'Some weeks it will be a lot,', 'some weeks only a little.', 'Both count.', '', g.pct !== null && g.pct >= 100 ? 'On to the next one.' : 'See you at the finish.'],
        [`Picture the day ${name}`, 'stops being a plan and starts being real.', '', where, ...g.money, '', `Every time ${we} put something aside,`, 'that day moves a little closer.', '', 'No need to rush it.', 'Just keep it in sight.'],
        [`A note for later, about ${name}.`, '', where, ...g.money, '', `If it ever feels slow, remember why ${we}`, 'started. It mattered then.', 'It still does.', '', 'Small and often wins.'],
    ];
    return own(choice, g.signed) ?? { to: g.group ? 'us' : 'future me', body: pick(versions, choice.index), sign: g.signed };
}

export interface DuoWords { couple: boolean; me: string; them: string; mine: number; theirs: number | null; goal: { name: string; pct: number | null } | null }
export function duoLetter(d: DuoWords, choice: LetterChoice): Written {
    const streaks = d.theirs === null ? `I am on ${days(d.mine)}.` : `I am on ${days(d.mine)}, you are on ${d.theirs}.`;
    const goal = d.goal ? ['', `We have our eyes on ${d.goal.name.length > 20 ? `${d.goal.name.slice(0, 19)}…` : d.goal.name}`, d.goal.pct === null ? 'and we have made a start.' : `and we are ${d.goal.pct}% of the way.`] : [];
    const versions = [
        [d.couple ? 'I like that we are doing this together.' : 'Glad to have you keeping me honest.', '', streaks, ...goal, '', 'No pressure and no keeping score.', 'Just two people who show up', 'for each other.'],
        [d.couple ? 'Money talks used to be the hard ones.' : 'Not many friends will talk about money.', d.couple ? 'I think we are getting good at them.' : 'I’m glad you will.', '', streaks, ...goal, '', 'Thank you for being in it with me.'],
        ['Quick reminder, from me to you:', 'you are doing better than you think.', '', streaks, ...goal, '', 'When one of us has an off week,', 'the other one holds the thread.', '', 'That’s the deal.'],
    ];
    return own(choice, d.me) ?? { to: d.them, body: pick(versions, choice.index), sign: d.me };
}
