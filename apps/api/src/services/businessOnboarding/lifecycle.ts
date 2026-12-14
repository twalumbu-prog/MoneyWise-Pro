import { supabase } from '../../lib/supabase';
import { getFrontendUrl } from '../../utils/frontendUrl';
import { getPeriodSummary, addDays, iso, startOfWeek } from '../highlights.service';
import { esc, plural, kwacha, personalLayout, statRow, para } from '../emailPersonal';
import { whatsappService, toChatId } from '../whatsapp.service';
import { automationScore, checklistFacts, milestones } from './activation';
import { parseBusinessSteps } from './steps';
import type { Ctx, Nudge } from '../nudgeEmail.service';

/**
 * Business lifecycle messages, days 0–30 after sign-up (plan: "Re-engagement"). Each is triggered by something that did or
 * didn't happen, never a fixed blast. They run inside the nudge-email job, so they share its rules: one email per person
 * per run, never the same key twice (push_alert_log), a two-day gap after any other nudge, and the footer opt-out.
 *
 *   wizard_abandoned   onboarding started, not finished, quiet for an hour+ → deep link back to the step
 *   no_source          day 1+, nothing connected → Gmail or WhatsApp in one tap
 *   source_booked      day 1+, a source is connected and transactions came in → review them
 *   store_not_shared   day 2+, store has products but nobody shared the link
 *   activation_help    day 7, not activated → offer a setup call (WhatsApp too, when BUSINESS_LIFECYCLE_WHATSAPP=1)
 *   team_invite        day 14, team of more than one and nobody invited
 *   month_report       day 30 → first monthly report, "share with your accountant"
 *   weekly             Monday: in, out, profit, uncategorised, automation score; subject from their top pain point
 *
 * Only for businesses on the BUSINESS_V2 onboarding, and only to admins.
 */

const DAY = 86_400_000;
const FRONTEND = () => getFrontendUrl();
const lusaka = (now: Date) => new Date(now.getTime() + 2 * 3600_000);

interface BizCtx { steps: Record<string, any>; status: string | null; updatedAt: string | null; ageDays: number }

async function bizCtx(c: Ctx): Promise<BizCtx | null> {
    if (c.personal || !c.isAdmin) return null;
    const { data } = await supabase.from('onboarding_progress').select('flow, steps, status, updated_at').eq('organization_id', c.orgId).maybeSingle();
    if ((data as any)?.flow !== 'BUSINESS_V2') return null;
    return {
        steps: parseBusinessSteps((data as any).steps) as Record<string, any>,
        status: (data as any).status ?? null, updatedAt: (data as any).updated_at ?? null,
        ageDays: (c.now.getTime() - new Date(c.createdAt).getTime()) / DAY,
    };
}

const layout = (c: Ctx, o: { preheader: string; heading: string; body: string; cta?: { label: string; url: string } }) =>
    personalLayout({ ...o, firstName: c.person.firstName, bodyHtml: o.body, reason: `You're getting this because you set up ${c.orgName} on MoneyWise.`, unsubscribeFor: c.userId });
const hi = (c: Ctx, rest: string) => (c.person.firstName ? `${c.person.firstName}, ${rest}` : rest.charAt(0).toUpperCase() + rest.slice(1));

/** The day 0–30 lifecycle message that fits best right now, or null. */
export async function businessLifecycleNudge(c: Ctx): Promise<Nudge | null> {
    const b = await bizCtx(c);
    if (!b || b.ageDays > 35) return null;

    // Day 0: started, then stopped.
    if (b.status !== 'COMPLETED') {
        const quietHours = b.updatedAt ? (c.now.getTime() - new Date(b.updatedAt).getTime()) / 3600_000 : 0;
        if (quietHours < 1) return null;
        const done = Object.keys(b.steps).length;
        return {
            kind: 'activation', key: 'em:biz:wizard_abandoned',
            subject: hi(c, 'you’re a few steps from books that keep themselves'),
            html: layout(c, {
                preheader: `${plural(done, 'step')} done. Pick up where you left off.`,
                heading: 'Pick up where you left off',
                body: para(`You’ve done ${plural(done, 'step')} of setting up <strong>${esc(c.orgName)}</strong>. Connect one money source and MoneyWise starts recording your transactions for you.`),
                cta: { label: 'Continue setting up', url: `${FRONTEND()}/onboarding` },
            }),
        };
    }

    const [facts, ms] = await Promise.all([checklistFacts(c.orgId), milestones(c.orgId)]);
    const activated = ms.has('activation_reached');

    if (b.ageDays >= 1 && !facts.connect_source) {
        return {
            kind: 'activation', key: 'em:biz:no_source',
            subject: hi(c, 'connect Gmail or WhatsApp and stop typing transactions'),
            html: layout(c, {
                preheader: 'One tap, and payment alerts and order chats are recorded for you.',
                heading: 'Let your money record itself',
                body: para('Bank alerts and statements arrive in Gmail. Orders and payment confirmations arrive on WhatsApp. Connect either, and MoneyWise records and categorises each one with AI — no typing.'),
                cta: { label: 'Connect a source', url: `${FRONTEND()}/settings?tab=integrations` },
            }),
        };
    }

    if (b.ageDays >= 1 && facts.connect_source) {
        const since = new Date(c.now.getTime() - DAY).toISOString().slice(0, 10);
        const { count } = await supabase.from('cashbook_entries').select('id', { count: 'exact', head: true })
            .eq('organization_id', c.orgId).gte('date', since).not('external_reference', 'is', null).not('external_reference', 'like', 'MANUAL-%');
        if ((count ?? 0) > 0) {
            return {
                kind: 'activation', key: 'em:biz:source_booked',
                subject: hi(c, `we recorded ${plural(count ?? 0, 'transaction')} for you yesterday`),
                html: layout(c, {
                    preheader: 'Take a look and fix any category — the AI learns from you.',
                    heading: `${plural(count ?? 0, 'transaction')} recorded, no typing`,
                    body: para('Here’s MoneyWise doing your books. Check the categories — every fix teaches the AI how your business works.'),
                    cta: { label: 'Review them', url: `${FRONTEND()}/cashbook` },
                }),
            };
        }
    }

    if (b.ageDays >= 2 && b.steps.products?.state === 'done' && !facts.share_link) {
        return {
            kind: 'activation', key: 'em:biz:store_not_shared',
            subject: hi(c, 'your store is ready — put it in your WhatsApp status'),
            html: layout(c, {
                preheader: 'Customers pay you there, and it’s recorded automatically.',
                heading: 'Your store is live. Share it.',
                body: para('Post the link in your WhatsApp status and Instagram bio. Every payment lands in your wallet and is recorded for you.'),
                cta: { label: 'Share my store', url: `${FRONTEND()}/products` },
            }),
        };
    }

    if (b.ageDays >= 7 && b.ageDays < 10 && !activated) {
        await offerSetupCallOnWhatsApp(c);
        return {
            kind: 'activation', key: 'em:biz:activation_help',
            subject: hi(c, 'want us to set MoneyWise up with you?'),
            html: layout(c, {
                preheader: '15 minutes with our team, and your books start running themselves.',
                heading: 'Let’s set it up together',
                body: para('Book a free 15-minute call. We’ll connect your sources, bring in your records and show you the reports — so you see the value this week.'),
                cta: { label: 'Book a setup call', url: `${FRONTEND()}/support` },
            }),
        };
    }

    const teamSize = b.steps.team_size?.data?.teamSize;
    if (b.ageDays >= 14 && b.ageDays < 21 && teamSize && teamSize !== 'solo' && !facts.invite_team) {
        return {
            kind: 'activation', key: 'em:biz:team_invite',
            subject: hi(c, 'let your staff request money, and you approve'),
            html: layout(c, {
                preheader: 'Receipts come in automatically, and nothing gets paid without you.',
                heading: 'Bring your team in',
                body: para('Staff request money from their phones, you approve, and receipts are matched to each payment automatically.'),
                cta: { label: 'Invite your team', url: `${FRONTEND()}/settings?tab=users` },
            }),
        };
    }

    if (b.ageDays >= 30) {
        const end = lusaka(c.now).toISOString().slice(0, 10);
        const start = iso(addDays(new Date(`${end}T00:00:00Z`), -30));
        const s = await getPeriodSummary(c.orgId, start, end).catch(() => null);
        if (!s || (s.revenue === 0 && s.spending === 0)) return null;
        return {
            kind: 'activation', key: 'em:biz:month_report',
            subject: hi(c, 'your first month on MoneyWise'),
            html: layout(c, {
                preheader: `In ${kwacha(s.revenue)}, out ${kwacha(s.spending)}.`,
                heading: 'Your first month, in numbers',
                body: statRow([
                    { label: 'Money in', value: kwacha(s.revenue), tone: 'good' },
                    { label: 'Money out', value: kwacha(s.spending), tone: 'plain' },
                    { label: 'Profit', value: kwacha(s.profit), tone: s.profit >= 0 ? 'good' : 'bad' },
                ]) + para('Your profit and loss and cash flow reports are ready. Share them with your accountant in one click.'),
                cta: { label: 'Open my reports', url: `${FRONTEND()}/reporting` },
            }),
        };
    }
    return null;
}

/** Day 7 concierge offer on WhatsApp, when switched on. Best effort; the email goes either way. */
async function offerSetupCallOnWhatsApp(c: Ctx): Promise<void> {
    if (process.env.BUSINESS_LIFECYCLE_WHATSAPP !== '1') return;
    const { data } = await supabase.from('organizations').select('phone').eq('id', c.orgId).maybeSingle();
    const chat = toChatId((data as any)?.phone);
    if (!chat) return;
    const name = c.person.firstName ? ` ${c.person.firstName}` : '';
    await whatsappService.sendMessage(chat, `Hi${name}, it's the MoneyWise team. Want a free 15-minute call to finish setting up ${c.orgName}? Reply YES and we'll call you.`).catch(() => false);
}

/** Monday: last week in one email — in, out, profit, what still needs a category, and the automation score. */
export async function businessWeeklyNudge(c: Ctx): Promise<Nudge | null> {
    if (lusaka(c.now).getUTCDay() !== 1) return null;
    const b = await bizCtx(c);
    if (!b || b.status !== 'COMPLETED') return null;
    const thisMonday = startOfWeek(lusaka(c.now));
    const start = iso(addDays(thisMonday, -7));
    const end = iso(addDays(thisMonday, -1));
    const [s, score, uncategorised] = await Promise.all([
        getPeriodSummary(c.orgId, start, end).catch(() => null),
        automationScore(c.orgId, 7),
        supabase.from('cashbook_entries').select('id', { count: 'exact', head: true }).eq('organization_id', c.orgId).eq('status', 'UNACCOUNTED').gte('date', start).lte('date', end),
    ]);
    if (!s || (s.revenue === 0 && s.spending === 0)) return null;
    const a = (k: string) => (b.steps[k]?.data || {}) as Record<string, any>;
    const pain = Array.isArray(a('pain_points').painPoints) ? a('pain_points').painPoints[0] : null;
    const subject = pain === 'unknown_profit' ? 'Your profit this week' : pain === 'chasing_payments' ? 'Who paid you this week'
        : pain === 'cash_flow' ? 'Your cash this week' : pain === 'staff_spending' ? 'What went out this week' : 'Your money this week';
    const todo = uncategorised.count ?? 0;
    return {
        kind: 'activation', key: `em:biz:weekly:${start}`,
        subject: hi(c, subject.charAt(0).toLowerCase() + subject.slice(1)),
        html: layout(c, {
            preheader: `Profit ${kwacha(s.profit)}${score.score !== null ? ` · ${score.score}% recorded automatically` : ''}`,
            heading: subject,
            body: statRow([
                { label: 'Money in', value: kwacha(s.revenue), tone: 'good' },
                { label: 'Money out', value: kwacha(s.spending), tone: 'plain' },
                { label: 'Profit', value: kwacha(s.profit), tone: s.profit >= 0 ? 'good' : 'bad' },
            ])
                + (score.score !== null ? para(`<strong>${score.score}%</strong> of last week’s transactions were recorded without typing.${score.score < 100 ? ' Connect another source to get closer to 100%.' : ''}`) : '')
                + (todo ? para(`${plural(todo, 'transaction')} still need a category.`) : ''),
            cta: todo ? { label: 'Categorise them', url: `${FRONTEND()}/cashbook` } : { label: 'Open my reports', url: `${FRONTEND()}/reporting` },
        }),
    };
}
