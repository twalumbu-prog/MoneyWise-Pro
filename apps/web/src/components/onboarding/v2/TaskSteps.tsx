import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Check, Copy, ExternalLink, Loader2, Plus, Sparkles, Undo2 } from 'lucide-react';
import {
    ONBOARDING_TASKS, taskReason, accountService, cashbookService, invoiceService, onboardingService, paymentLinkService,
    payrollService, productService, requisitionService,
    type Account, type BusinessAnswers, type BusinessFindings, type OnboardingTaskKey, type Product, type TaskResult,
} from 'core';
import { StepFooter } from '../ui';
import { AnimatedCheckbox } from './AnimatedCheckbox';
import { trackChecklistItemCompleted, trackTaskCompleted, trackTaskExtra, trackTaskStarted } from '../../../lib/onboardingAnalytics';

/**
 * Guided first tasks (packages/core businessTasks.ts): one short, real task with the reason it matters to this
 * business, then the result shown where it now lives in the app, then an optional "one more". Under a minute, two or
 * three fields, pre-filled from what we know. Nothing here moves money.
 */

const card = 'rounded-[20px] border border-[#ECEDF1] bg-white';
const pill = 'inline-flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium transition-colors disabled:opacity-50';
const pillGrey = `${pill} bg-[#F0F1F5] text-gray-900 hover:bg-[#E6E8EE]`;
const pillBlack = `${pill} bg-black text-white hover:bg-gray-800`;
const input = 'block w-full rounded-[14px] border border-[#ECEDF1] px-4 py-3 text-[15px] text-gray-900 placeholder-gray-300 focus:border-black focus:outline-none';
const kw = (n: number) => `K${Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const today = () => new Date().toISOString().slice(0, 10);
const inDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const money = (v: string) => v.replace(/[^0-9.]/g, '');
const errMsg = (e: any, fallback: string) => {
    const m: string = e?.message || '';
    // requisitionService throws the JSON body as the message.
    try { const j = JSON.parse(m); return j?.error || j?.message || fallback; } catch { return m || fallback; }
};

/** One thing a task made, with how to take it back. */
interface Done { line: string; undo?: () => Promise<void>; moneyIn?: number; moneyOut?: number; link?: { url: string; share?: string } }

export interface TaskStepProps {
    task: OnboardingTaskKey;
    answers: BusinessAnswers;
    businessName: string;
    userName: string;
    businessPhone: string;
    onSave: (result: TaskResult | null) => void;
    onBack?: () => void;
    saving: boolean;
}

export const TaskStep: React.FC<TaskStepProps> = (props) => {
    const { answers, onSave, onBack, saving } = props;
    // A books task can only check what was found; with nothing found (yet), it becomes "record one sale".
    const [task, setTask] = useState<OnboardingTaskKey>(props.task);
    const def = ONBOARDING_TASKS[task];
    const [done, setDone] = useState<Done[]>([]);
    const [adding, setAdding] = useState(true);
    const [undoing, setUndoing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const startedAt = useRef(Date.now());

    // "Started" = the first time they touch the form (shown is tracked by the page when the step opens).
    const started = useRef<string | null>(null);
    const markStarted = () => { if (started.current !== task) { started.current = task; startedAt.current = Date.now(); trackTaskStarted(task); } };

    const finished = (d: Done) => {
        setDone((xs) => {
            const next = [...xs, d];
            if (next.length === 1) {
                trackTaskCompleted(task, Date.now() - startedAt.current);
                if (def.checklist) trackChecklistItemCompleted(def.checklist);
            } else trackTaskExtra(task, next.length);
            return next;
        });
        setAdding(false);
        setError(null);
    };

    const undoLast = async () => {
        const last = done[done.length - 1];
        if (!last?.undo) return;
        setUndoing(true); setError(null);
        try { await last.undo(); setDone((xs) => xs.slice(0, -1)); if (done.length === 1) setAdding(true); }
        catch (e: any) { setError(errMsg(e, 'Could not undo that.')); }
        setUndoing(false);
    };

    const result = (): TaskResult | null => done.length ? {
        task, count: done.length, items: done.map((d) => d.line),
        moneyIn: done.reduce((n, d) => n + (d.moneyIn ?? 0), 0), moneyOut: done.reduce((n, d) => n + (d.moneyOut ?? 0), 0),
    } : null;

    const formProps = { ...props, onDone: finished, onError: setError, round: done.length };

    return (
        <>
            {/* 1. Why: tied to what they told us */}
            <div className="flex items-start gap-3 rounded-[20px] bg-[#F4F5F7] p-4">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-black text-white"><Sparkles className="h-3.5 w-3.5" /></span>
                <div>
                    <p className="text-[15px] font-bold text-gray-900">{def.title}</p>
                    <p className="mw-font-dmsans mt-0.5 text-[14px] leading-5 text-gray-600">{taskReason(answers, task)}</p>
                </div>
            </div>

            {/* 3. See it land */}
            <AnimatePresence initial={false}>
                {done.length > 0 && (
                    <motion.div key="landed" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className={`${card} mt-4 p-5`}>
                        <div className="flex items-center gap-3">
                            <AnimatedCheckbox checked round size={26} />
                            <p className="text-[15px] font-bold text-gray-900">{done.length === 1 ? 'Done — here’s where it landed' : `Done — ${done.length} added`}</p>
                        </div>
                        <ul className="mt-3 space-y-2">
                            {done.map((d, i) => (
                                <li key={i} className="rounded-2xl bg-[#F7F8FA] px-4 py-2.5">
                                    <p className="text-[14px] font-medium text-gray-900">{d.line}</p>
                                    {d.link && <LinkActions url={d.link.url} share={d.link.share} />}
                                </li>
                            ))}
                        </ul>
                        <p className="mw-font-dmsans mt-3 text-[13px] leading-5 text-gray-500">{def.payoff}</p>
                        <div className="mt-4 flex flex-wrap gap-2">
                            <a href={def.href} target="_blank" rel="noreferrer" className={pillGrey}>{def.hrefLabel} <ExternalLink className="h-3.5 w-3.5" /></a>
                            {!adding && <button type="button" className={pillGrey} onClick={() => setAdding(true)}><Plus className="h-3.5 w-3.5" /> Add one more</button>}
                            {done[done.length - 1]?.undo && (
                                <button type="button" className={`${pill} text-gray-500 hover:text-gray-900`} disabled={undoing} onClick={undoLast}>
                                    {undoing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Undo2 className="h-3.5 w-3.5" />} Undo
                                </button>
                            )}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* 2. Do: a small form */}
            {adding && (
                <div className={`${card} mt-4 p-5`} onFocusCapture={markStarted} onPointerDownCapture={markStarted}>
                    {task === 'record_sale' && <RecordSale {...formProps} />}
                    {task === 'confirm_categories' && <ConfirmCategories {...formProps} onNothingFound={() => setTask('record_sale')} />}
                    {task === 'mark_personal' && <MarkPersonal {...formProps} onNothingFound={(hasAny) => setTask(hasAny ? 'confirm_categories' : 'record_sale')} />}
                    {task === 'send_invoice' && <SendInvoice {...formProps} />}
                    {task === 'payment_link' && <PaymentLink {...formProps} />}
                    {task === 'approve_request' && <ApproveRequest {...formProps} />}
                    {task === 'add_employee' && <AddEmployee {...formProps} />}
                </div>
            )}

            {error && <p className="mt-3 text-sm font-medium text-red-600">{error}</p>}
            <p className="mw-font-dmsans mt-4 text-[12px] text-gray-400">Real data, not a demo. No money moves, and you can change or remove it later.</p>
            <StepFooter onBack={onBack} loading={saving} continueLabel={done.length ? 'Continue' : 'Skip for now'} onContinue={() => onSave(result())} />
        </>
    );
};

const LinkActions: React.FC<{ url: string; share?: string }> = ({ url, share }) => {
    const [copied, setCopied] = useState(false);
    return (
        <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="min-w-0 max-w-full truncate text-[12px] text-gray-500">{url}</span>
            <button type="button" className="inline-flex items-center gap-1 text-[12px] font-semibold text-gray-900" onClick={() => { void navigator.clipboard?.writeText(url); setCopied(true); }}>
                {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />} {copied ? 'Copied' : 'Copy'}
            </button>
            <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[12px] font-semibold text-gray-900">Open as your customer <ExternalLink className="h-3 w-3" /></a>
            {share && <a href={share} target="_blank" rel="noreferrer" className="text-[12px] font-semibold text-green-700">Send on WhatsApp</a>}
        </div>
    );
};

interface FormProps extends TaskStepProps { onDone: (d: Done) => void; onError: (m: string | null) => void; round: number }

const Field: React.FC<{ label: string; optional?: boolean; children: React.ReactNode; className?: string }> = ({ label, optional, children, className }) => (
    <label className={`block ${className || ''}`}>
        <span className="mb-1.5 block text-sm font-semibold text-gray-800">{label}{optional && <span className="font-normal text-gray-400"> (optional)</span>}</span>
        {children}
    </label>
);

const Submit: React.FC<{ busy: boolean; disabled: boolean; label: string }> = ({ busy, disabled, label }) => (
    <button type="submit" disabled={busy || disabled} className={`${pillBlack} mt-4`}>
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {label}
    </button>
);

/** Payment-link and invoice URLs are served by the web app at /pl/:token. */
const linkUrl = (l: { path?: string | null; token: string; url?: string }) => l.url || `${window.location.origin}${l.path || `/pl/${l.token}`}`;
const waShare = (phone: string | null, text: string) => `https://wa.me/${(phone || '').replace(/\D/g, '').replace(/^0/, '260')}?text=${encodeURIComponent(text)}`;

// ── Books ────────────────────────────────────────────────────────────────────

const METHODS = [
    { k: 'CASH' as const, l: 'Cash' },
    { k: 'AIRTEL_MONEY' as const, l: 'Mobile money' },
    { k: 'BANK' as const, l: 'Bank' },
];

const RecordSale: React.FC<FormProps> = ({ answers, onDone, onError, round }) => {
    const [what, setWhat] = useState('');
    const [amount, setAmount] = useState('');
    const [method, setMethod] = useState<(typeof METHODS)[number]['k']>(
        answers.paymentMethods.includes('cash') || !answers.paymentMethods.includes('mobile_money') ? 'CASH' : 'AIRTEL_MONEY');
    const [busy, setBusy] = useState(false);
    useEffect(() => { setWhat(''); setAmount(''); }, [round]);

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        const price = Number(amount);
        setBusy(true); onError(null);
        try {
            const label = METHODS.find((m) => m.k === method)!.l;
            await cashbookService.recordManualSale({
                items: [{ custom: true, name: what.trim(), quantity: 1, price }], amount: price, paymentDate: today(),
                accountType: method, methodLabel: label, customerName: 'Walk-in customer', customerPhone: '',
            });
            onDone({ line: `Sale · ${what.trim()} · ${kw(price)} · ${label}`, moneyIn: price });
        } catch (err: any) { onError(errMsg(err, 'Could not record that sale.')); }
        setBusy(false);
    };

    return (
        <form onSubmit={submit}>
            <div className="grid gap-3 sm:grid-cols-[1fr_9rem]">
                <Field label="What did you sell?"><input className={input} value={what} onChange={(e) => setWhat(e.target.value)} placeholder="e.g. 2 bags of mealie meal" autoFocus /></Field>
                <Field label="Amount (K)"><input className={input} value={amount} onChange={(e) => setAmount(money(e.target.value))} inputMode="decimal" placeholder="250" /></Field>
            </div>
            <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label="How they paid">
                {METHODS.map((m) => (
                    <button key={m.k} type="button" role="radio" aria-checked={method === m.k} onClick={() => setMethod(m.k)}
                        className={`${pill} ${method === m.k ? 'bg-black text-white' : 'bg-[#F0F1F5] text-gray-900 hover:bg-[#E6E8EE]'}`}>{m.l}</button>
                ))}
            </div>
            <Submit busy={busy} disabled={!what.trim() || !(Number(amount) > 0)} label="Record sale" />
        </form>
    );
};

/** Recent transactions from the connected sources, and the accounts they can be filed under. */
function useFindingsAndAccounts(onNothing: (hasAny: boolean, f: BusinessFindings) => boolean) {
    const [f, setF] = useState<BusinessFindings | null>(null);
    const [accounts, setAccounts] = useState<Account[]>([]);
    useEffect(() => {
        Promise.all([onboardingService.getFindings(), accountService.getAll().catch(() => [] as Account[])])
            .then(([findings, accts]) => { if (!onNothing(findings.transactions.length > 0, findings)) { setF(findings); setAccounts(accts); } })
            .catch(() => onNothing(false, { transactions: [], totalRecorded: 0, providers: [], bills: [], statementFound: false }));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return { f, accounts, setAccounts };
}

const Loading: React.FC<{ label: string }> = ({ label }) => <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> {label}</p>;

const ConfirmCategories: React.FC<FormProps & { onNothingFound: () => void }> = ({ onDone, onError, onNothingFound, round }) => {
    const { f, accounts } = useFindingsAndAccounts((hasAny) => { if (!hasAny) { onNothingFound(); return true; } return false; });
    // Three per round; "one more" moves on to the next three.
    const rows = useMemo(() => (f?.transactions ?? []).slice(round * 3, round * 3 + 3), [f, round]);
    const [picks, setPicks] = useState<Record<string, string>>({});
    const [checked, setChecked] = useState<Record<string, boolean>>({});
    const [busy, setBusy] = useState(false);
    useEffect(() => { setChecked({}); }, [round]);

    if (!f) return <Loading label="Loading what we recorded…" />;
    if (!rows.length) return <p className="text-sm text-gray-500">That’s everything we’ve found so far. New payments show up in your Cash Ledger as they arrive.</p>;

    const options = (dir: 'in' | 'out') => accounts.filter((a) => a.is_active !== false && (dir === 'in' ? ['INCOME', 'EQUITY', 'LIABILITY'] : ['EXPENSE', 'EQUITY', 'ASSET', 'LIABILITY']).includes(a.type))
        .sort((a, b) => Number((dir === 'in' ? a.type !== 'INCOME' : a.type !== 'EXPENSE')) - Number((dir === 'in' ? b.type !== 'INCOME' : b.type !== 'EXPENSE')) || a.name.localeCompare(b.name));
    const allChecked = rows.every((r) => checked[r.id]);

    const save = async () => {
        setBusy(true); onError(null);
        const changed: { id: string; from: string | null; to: string }[] = [];
        try {
            for (const r of rows) {
                const to = picks[r.id];
                if (to && to !== r.accountId) { await cashbookService.setEntryAccount(r.id, to); changed.push({ id: r.id, from: r.accountId ?? null, to }); }
            }
            const nameOf = (id?: string | null) => accounts.find((a) => a.id === id)?.name;
            onDone({
                line: rows.map((r) => `${r.description.slice(0, 28)} → ${nameOf(picks[r.id] ?? r.accountId) ?? r.bookedTo ?? 'Uncategorised'}`).join(' · '),
                undo: changed.length && changed.every((c) => c.from)
                    ? async () => { for (const c of changed) await cashbookService.setEntryAccount(c.id, c.from as string); }
                    : undefined,
            });
        } catch (e: any) { onError(errMsg(e, 'Could not save those categories.')); }
        setBusy(false);
    };

    return (
        <>
            <p className="mb-3 text-[13px] text-gray-500">Tick each one that’s right, or pick the right category.</p>
            <div className="divide-y divide-[#F0F1F5]">
                {rows.map((r) => {
                    const opts = options(r.direction);
                    return (
                        <div key={r.id} className="flex flex-wrap items-center gap-3 py-3">
                            <button type="button" role="checkbox" aria-checked={!!checked[r.id]} aria-label={`${r.description} is right`} onClick={() => setChecked((c) => ({ ...c, [r.id]: !c[r.id] }))}>
                                <AnimatedCheckbox checked={!!checked[r.id]} />
                            </button>
                            <div className="min-w-[9rem] flex-1">
                                <p className="truncate text-[14px] font-medium text-gray-900">{r.description}</p>
                                <p className="mw-font-dmsans text-[12px] text-gray-500">{new Date(r.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} · <span className={r.direction === 'in' ? 'text-green-700' : ''}>{r.direction === 'in' ? '+' : '−'}{kw(r.amount)}</span></p>
                            </div>
                            <select aria-label={`Category for ${r.description}`} value={picks[r.id] ?? r.accountId ?? ''}
                                onChange={(e) => { setPicks((p) => ({ ...p, [r.id]: e.target.value })); setChecked((c) => ({ ...c, [r.id]: true })); }}
                                className="max-w-[13rem] rounded-xl border border-[#ECEDF1] bg-white px-3 py-2 text-sm focus:border-black focus:outline-none">
                                {!r.accountId && <option value="">{r.bookedTo || 'Uncategorised'}</option>}
                                {r.accountId && !opts.some((o) => o.id === r.accountId) && <option value={r.accountId}>{r.bookedTo || 'Current category'}</option>}
                                {opts.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                            </select>
                        </div>
                    );
                })}
            </div>
            <button type="button" disabled={busy || !allChecked} onClick={save} className={`${pillBlack} mt-4`}>
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {allChecked ? 'Save' : `Tick all ${rows.length} to save`}
            </button>
        </>
    );
};

/** The business's Owner's Drawings account (equity): found by name, or made the first time it's needed. */
async function drawingsAccount(accounts: Account[]): Promise<Account> {
    const found = accounts.find((a) => a.type === 'EQUITY' && /drawing/i.test(a.name));
    if (found) return found;
    const codes = new Set(accounts.map((a) => a.code));
    const code = ['3900', '3910', '3920', '3950', '3990'].find((c) => !codes.has(c)) ?? `39${Date.now() % 100}`;
    return accountService.create({ code, name: 'Owner’s Drawings', type: 'EQUITY', description: 'Money the owner took out of the business for personal use.' });
}

const MarkPersonal: React.FC<FormProps & { onNothingFound: (hasAny: boolean) => void }> = ({ onDone, onError, onNothingFound }) => {
    const { f, accounts, setAccounts } = useFindingsAndAccounts((hasAny, found) => {
        if (!found.transactions.some((t) => t.direction === 'out')) { onNothingFound(hasAny); return true; }
        return false;
    });
    const [pick, setPick] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const outs = (f?.transactions ?? []).filter((t) => t.direction === 'out').slice(0, 6);
    if (!f) return <Loading label="Loading your payments…" />;

    const save = async () => {
        const t = outs.find((x) => x.id === pick);
        if (!t) return;
        setBusy(true); onError(null);
        try {
            const acct = await drawingsAccount(accounts);
            if (!accounts.some((a) => a.id === acct.id)) setAccounts((xs) => [...xs, acct]);
            await cashbookService.setEntryAccount(t.id, acct.id);
            onDone({
                line: `${t.description.slice(0, 40)} · ${kw(t.amount)} → Owner’s Drawings`,
                undo: t.accountId ? async () => { await cashbookService.setEntryAccount(t.id, t.accountId as string); } : undefined,
            });
        } catch (e: any) { onError(errMsg(e, 'Could not mark that payment.')); }
        setBusy(false);
    };

    return (
        <>
            <p className="mb-3 text-[13px] text-gray-500">Which of these was for you, not the business?</p>
            <div role="radiogroup" aria-label="Personal payment" className="space-y-2">
                {outs.map((t) => (
                    <button key={t.id} type="button" role="radio" aria-checked={pick === t.id} onClick={() => setPick(t.id)}
                        className={`flex w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-colors ${pick === t.id ? 'border-gray-900' : 'border-[#ECEDF1] hover:border-gray-300'}`}>
                        <AnimatedCheckbox checked={pick === t.id} round size={22} />
                        <span className="min-w-0 flex-1">
                            <span className="block truncate text-[14px] font-medium text-gray-900">{t.description}</span>
                            <span className="mw-font-dmsans block text-[12px] text-gray-500">{new Date(t.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}{t.bookedTo ? ` · now in ${t.bookedTo}` : ''}</span>
                        </span>
                        <span className="text-[14px] font-bold text-gray-900">−{kw(t.amount)}</span>
                    </button>
                ))}
            </div>
            <button type="button" disabled={busy || !pick} onClick={save} className={`${pillBlack} mt-4`}>
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Mark as personal
            </button>
        </>
    );
};

// ── Getting paid ─────────────────────────────────────────────────────────────

const SendInvoice: React.FC<FormProps> = ({ businessName, onDone, onError, round }) => {
    const [customer, setCustomer] = useState('');
    const [phone, setPhone] = useState('');
    const [what, setWhat] = useState('');
    const [amount, setAmount] = useState('');
    const [due, setDue] = useState(inDays(7));
    const [busy, setBusy] = useState(false);
    useEffect(() => { setCustomer(''); setPhone(''); setWhat(''); setAmount(''); }, [round]);

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        const price = Number(amount);
        setBusy(true); onError(null);
        try {
            const inv = await invoiceService.create({
                items: [{ custom: true, name: what.trim(), quantity: 1, price }],
                customer: { name: customer.trim(), phone: phone.trim() || null },
                follow_up_date: due, issue_date: today(), send_email: false, create_pay_link: true,
            });
            const url = inv.pay_link ? linkUrl(inv.pay_link) : null;
            onDone({
                line: `Invoice ${inv.invoice_number} · ${customer.trim()} · ${kw(price)} · due ${new Date(due).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`,
                link: url ? { url, share: waShare(phone || null, `Hi ${customer.trim()}, here is your invoice from ${businessName} for ${kw(price)}. You can pay by mobile money or card: ${url}`) } : undefined,
                undo: async () => { await invoiceService.void(inv.id); },
            });
        } catch (err: any) { onError(errMsg(err, 'Could not create the invoice.')); }
        setBusy(false);
    };

    return (
        <form onSubmit={submit}>
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Customer"><input className={input} value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="Who owes you?" autoFocus /></Field>
                <Field label="Their phone" optional><input className={input} value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" inputMode="tel" placeholder="097 123 4567" /></Field>
                <Field label="What for?"><input className={input} value={what} onChange={(e) => setWhat(e.target.value)} placeholder="e.g. Catering for 20 people" /></Field>
                <div className="grid grid-cols-2 gap-3">
                    <Field label="Amount (K)"><input className={input} value={amount} onChange={(e) => setAmount(money(e.target.value))} inputMode="decimal" placeholder="1500" /></Field>
                    <Field label="Due"><input className={input} type="date" value={due} min={today()} onChange={(e) => setDue(e.target.value)} /></Field>
                </div>
            </div>
            <Submit busy={busy} disabled={!customer.trim() || !what.trim() || !(Number(amount) > 0)} label="Create invoice" />
        </form>
    );
};

const PaymentLink: React.FC<FormProps> = ({ businessName, userName, businessPhone, onDone, onError, round }) => {
    const [products, setProducts] = useState<Product[] | null>(null);
    const [productId, setProductId] = useState<string>('new');
    const [name, setName] = useState('');
    const [amount, setAmount] = useState('');
    const [phone, setPhone] = useState(businessPhone);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        productService.getProducts()
            .then((ps) => {
                const usable = ps.filter((p: any) => p.is_active !== false && Number(p.price) > 0 && (!p.product_type || p.product_type === 'PRODUCT' || p.product_type === 'SERVICE'));
                setProducts(usable);
                if (usable[0]) { setProductId(usable[0].id); setAmount(String(usable[0].price)); }
            })
            .catch(() => setProducts([]));
    }, []);
    useEffect(() => { if (round) { setProductId('new'); setName(''); setAmount(''); } }, [round]);

    const chosen = products?.find((p) => p.id === productId);
    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        const price = Number(amount);
        setBusy(true); onError(null);
        try {
            const product = chosen ?? await productService.createProduct({ name: name.trim(), price, product_type: 'PRODUCT' } as Partial<Product>);
            if (!chosen) setProducts((ps) => [...(ps ?? []), product]);
            const link = await paymentLinkService.createPaymentLink({ product_id: product.id, customer_name: userName || businessName, customer_phone: phone.trim(), amount: price });
            const url = linkUrl(link);
            onDone({
                line: `Payment link · ${product.name} · ${kw(price)}`,
                link: { url, share: waShare(phone, `Pay ${businessName} ${kw(price)} for ${product.name} by mobile money or card: ${url}`) },
                undo: async () => { await paymentLinkService.deactivatePaymentLink(link.id); },
            });
        } catch (err: any) { onError(errMsg(err, 'Could not make the link.')); }
        setBusy(false);
    };

    if (!products) return <Loading label="Loading your products…" />;
    return (
        <form onSubmit={submit}>
            <div className="grid gap-3 sm:grid-cols-2">
                {products.length > 0 && (
                    <Field label="For" className="sm:col-span-2">
                        <select className={input} value={productId} onChange={(e) => { setProductId(e.target.value); const p = products.find((x) => x.id === e.target.value); setAmount(p ? String(p.price) : ''); }}>
                            {products.map((p) => <option key={p.id} value={p.id}>{p.name} · {kw(Number(p.price))}</option>)}
                            <option value="new">Something else…</option>
                        </select>
                    </Field>
                )}
                {!chosen && <Field label="What are you selling?"><input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Chitenge dress" autoFocus /></Field>}
                <Field label="Price (K)"><input className={input} value={amount} onChange={(e) => setAmount(money(e.target.value))} inputMode="decimal" placeholder="350" /></Field>
                <Field label="Send it to yourself first" className="sm:col-span-2">
                    <input className={input} value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" inputMode="tel" placeholder="Your mobile number" />
                    <span className="mw-font-dmsans mt-1 block text-[12px] text-gray-400">So you see exactly what your customers get. Nothing is charged.</span>
                </Field>
            </div>
            <Submit busy={busy} disabled={(!chosen && !name.trim()) || !(Number(amount) > 0) || phone.replace(/\D/g, '').length < 9} label="Make link" />
        </form>
    );
};

// ── Control ──────────────────────────────────────────────────────────────────

const ApproveRequest: React.FC<FormProps> = ({ onDone, onError, round }) => {
    const [what, setWhat] = useState('');
    const [amount, setAmount] = useState('');
    const [pending, setPending] = useState<{ id: string; ref: string | null } | null>(null);
    const [busy, setBusy] = useState(false);
    useEffect(() => { setWhat(''); setAmount(''); setPending(null); }, [round]);

    const create = async (e: React.FormEvent) => {
        e.preventDefault();
        const price = Number(amount);
        setBusy(true); onError(null);
        try {
            const r = await requisitionService.create({
                description: what.trim(), estimated_total: price, department: 'General', type: 'EXPENSE',
                items: [{ description: what.trim(), quantity: 1, unit_price: price, estimated_amount: price }],
            });
            const req = (r as any)?.data ?? r;
            setPending({ id: req.id, ref: req.reference_number ?? null });
        } catch (err: any) { onError(errMsg(err, 'Could not make the request.')); }
        setBusy(false);
    };

    const approve = async () => {
        if (!pending) return;
        setBusy(true); onError(null);
        try {
            await requisitionService.updateStatus(pending.id, 'AUTHORISED');
            const id = pending.id;
            onDone({
                line: `Request${pending.ref ? ` ${pending.ref}` : ''} · ${what.trim()} · ${kw(Number(amount))} · approved by you`,
                undo: async () => { await requisitionService.deleteMany([id]); },
            });
        } catch (err: any) { onError(errMsg(err, 'Could not approve it.')); }
        setBusy(false);
    };

    if (pending) {
        return (
            <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
                <p className="text-[12px] font-semibold uppercase tracking-wide text-gray-400">Waiting for approval</p>
                <div className="mt-2 flex items-center gap-3 rounded-2xl bg-[#F7F8FA] p-4">
                    <div className="min-w-0 flex-1">
                        <p className="text-[15px] font-bold text-gray-900">{what.trim()}</p>
                        <p className="mw-font-dmsans text-[13px] text-gray-500">{kw(Number(amount))}{pending.ref ? ` · ${pending.ref}` : ''}</p>
                    </div>
                    <button type="button" disabled={busy} onClick={approve} className={pillBlack}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Approve</button>
                </div>
                <p className="mw-font-dmsans mt-2 text-[12px] text-gray-400">This is what you’ll see when someone on your team asks. Approving here pays nothing out.</p>
            </motion.div>
        );
    }
    return (
        <form onSubmit={create}>
            <p className="mb-3 text-[13px] text-gray-500">Play the staff member first: ask for something the business really needs.</p>
            <div className="grid gap-3 sm:grid-cols-[1fr_9rem]">
                <Field label="What is it for?"><input className={input} value={what} onChange={(e) => setWhat(e.target.value)} placeholder="e.g. Printer paper and ink" autoFocus /></Field>
                <Field label="Amount (K)"><input className={input} value={amount} onChange={(e) => setAmount(money(e.target.value))} inputMode="decimal" placeholder="300" /></Field>
            </div>
            <Submit busy={busy} disabled={!what.trim() || !(Number(amount) > 0)} label="Send request" />
        </form>
    );
};

const AddEmployee: React.FC<FormProps> = ({ onDone, onError, round }) => {
    const [first, setFirst] = useState('');
    const [last, setLast] = useState('');
    const [position, setPosition] = useState('');
    const [salary, setSalary] = useState('');
    const [busy, setBusy] = useState(false);
    useEffect(() => { setFirst(''); setLast(''); setPosition(''); setSalary(''); }, [round]);

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        setBusy(true); onError(null);
        try {
            const s = await payrollService.createStaffMember({ first_name: first.trim(), last_name: last.trim(), position: position.trim() || undefined, basic_pay: Number(salary), status: 'ACTIVE' });
            onDone({
                line: `${first.trim()} ${last.trim()}${position.trim() ? ` · ${position.trim()}` : ''} · ${kw(Number(salary))} a month`,
                undo: async () => { await payrollService.archiveStaffMember(s.id); },
            });
        } catch (err: any) { onError(errMsg(err, 'Could not add them.')); }
        setBusy(false);
    };

    return (
        <form onSubmit={submit}>
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label="First name"><input className={input} value={first} onChange={(e) => setFirst(e.target.value)} autoFocus /></Field>
                <Field label="Last name"><input className={input} value={last} onChange={(e) => setLast(e.target.value)} /></Field>
                <Field label="Job" optional><input className={input} value={position} onChange={(e) => setPosition(e.target.value)} placeholder="e.g. Shop assistant" /></Field>
                <Field label="Monthly salary (K)"><input className={input} value={salary} onChange={(e) => setSalary(money(e.target.value))} inputMode="decimal" placeholder="4500" /></Field>
            </div>
            <Submit busy={busy} disabled={!first.trim() || !last.trim() || !(Number(salary) > 0)} label="Add employee" />
        </form>
    );
};
