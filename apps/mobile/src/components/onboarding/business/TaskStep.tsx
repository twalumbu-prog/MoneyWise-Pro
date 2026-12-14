import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Linking } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Plus, Undo2 } from 'lucide-react-native';
import {
    ONBOARDING_TASKS, taskReason, accountService, cashbookService, invoiceService, onboardingService, paymentLinkService,
    payrollService, productService, requisitionService,
    type Account, type BusinessAnswers, type BusinessFindings, type OnboardingTaskKey, type Product, type TaskResult,
} from 'core';
import { colors, radius } from '../../../theme/tokens';
import { WEB_ORIGIN } from '../../../platform/constants';
import { AnimatedCheckbox } from '../personal/AnimatedCheckbox';
import { CalendarPicker, fromIso, toIso } from '../personal/CalendarPicker';
import { SheetModal } from '../../SheetModal';
import { ClassifyList, classifyItemsFrom } from './ClassifyList';
import { BizShell, Card, Field, Pill, Spinner, kw, money, shortDate, text, type Shell } from './ui';
import { trackChecklistItem, trackTaskCompleted, trackTaskExtra, trackTaskStarted } from './analytics';

/**
 * Guided first tasks (packages/core businessTasks.ts): one short, real task with the reason it matters to this
 * business, then what it made, then an optional "one more". Nothing here moves money.
 */

const today = () => toIso(new Date());
const inDays = (n: number) => toIso(new Date(Date.now() + n * 86400000));
const errMsg = (e: any, fallback: string) => {
    const m: string = e?.message || '';
    // requisitionService throws the JSON body as the message.
    try { const j = JSON.parse(m); return j?.error || j?.message || fallback; } catch { return m || fallback; }
};

/** One thing a task made, with how to take it back. */
interface Done { line: string; undo?: () => Promise<void>; moneyIn?: number; moneyOut?: number; link?: { url: string; share?: string } }

interface Props {
    /** Signed-out dev preview: show what a task makes without calling the server. */
    preview?: boolean;
    shell: Shell;
    task: OnboardingTaskKey;
    answers: BusinessAnswers;
    businessName: string;
    userName: string;
    businessPhone: string;
    onSave: (result: TaskResult | null) => void;
}

interface FormProps extends Props { onDone: (d: Done) => void; onError: (m: string | null) => void; round: number }

/** The open form's main button, shown in the bottom bar beside "Skip for now" once they start filling it in. */
interface BarAction { label: string; busy: boolean; disabled: boolean; run: () => void }
const BarContext = createContext<(a: BarAction | null) => void>(() => undefined);

export function TaskStep(props: Props) {
    const { shell, answers, onSave } = props;
    // A books task can only check what was found; with nothing found, it becomes "record one sale".
    const [task, setTask] = useState<OnboardingTaskKey>(props.task);
    const def = ONBOARDING_TASKS[task];
    const [done, setDone] = useState<Done[]>([]);
    const [adding, setAdding] = useState(true);
    const [undoing, setUndoing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [action, setAction] = useState<BarAction | null>(null);
    const startedAt = useRef(Date.now());
    const started = useRef<string | null>(null);
    const markStarted = () => { if (started.current !== task) { started.current = task; startedAt.current = Date.now(); trackTaskStarted(task); } };

    const finished = (d: Done) => {
        if (done.length === 0) {
            trackTaskCompleted(task, Date.now() - startedAt.current);
            if (def.checklist) trackChecklistItem(def.checklist);
        } else trackTaskExtra(task, done.length + 1);
        setDone((xs) => [...xs, d]);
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

    const form: FormProps = { ...props, onDone: finished, onError: setError, round: done.length };

    const moveOn = done.length ? 'Continue' : 'Skip for now';
    const bar = adding ? action : null;

    return (
        <BizShell
            shell={shell}
            continueLabel={bar ? bar.label : moveOn}
            continueDisabled={bar ? bar.disabled : false}
            busy={!!bar?.busy}
            onContinue={bar ? bar.run : () => onSave(result())}
            secondary={bar ? { label: moveOn, onPress: () => onSave(result()) } : undefined}
        >
            <View style={styles.why}>
                <View style={{ flex: 1 }}>
                    <Text style={text.bold}>{def.title}</Text>
                    <Text style={[text.body, { marginTop: 2 }]}>{taskReason(answers, task)}</Text>
                </View>
            </View>

            {done.length > 0 && (
                <Card style={{ marginTop: 14, gap: 10 }}>
                    <View style={styles.row}>
                        <AnimatedCheckbox checked size={24} />
                        <Text style={[text.bold, { flex: 1 }]}>{done.length === 1 ? 'Done — here’s what you made' : `Done — ${done.length} added`}</Text>
                    </View>
                    {done.map((d, i) => (
                        <View key={i} style={styles.line}>
                            <Text style={text.body}>{d.line}</Text>
                            {d.link && <LinkActions url={d.link.url} share={d.link.share} />}
                        </View>
                    ))}
                    <Text style={text.small}>{def.payoff}</Text>
                    <View style={styles.wrap}>
                        {!adding && <Pill label="Add one more" icon={<Plus size={14} color={colors.text} />} onPress={() => setAdding(true)} />}
                        {done[done.length - 1]?.undo && <Pill tone="plain" label="Undo" busy={undoing} icon={<Undo2 size={14} color={colors.text} />} onPress={() => void undoLast()} />}
                    </View>
                </Card>
            )}

            <BarContext.Provider value={setAction}>
            {adding && (
                <Card style={{ marginTop: 14 }}>
                    <View onTouchStart={markStarted} style={{ gap: 12 }}>
                        {task === 'record_sale' && <RecordSale {...form} />}
                        {task === 'confirm_categories' && <ConfirmCategories {...form} onNothingFound={() => setTask('record_sale')} />}
                        {task === 'mark_personal' && <MarkPersonal {...form} onNothingFound={(hasAny) => setTask(hasAny ? 'confirm_categories' : 'record_sale')} />}
                        {task === 'send_invoice' && <SendInvoice {...form} />}
                        {task === 'payment_link' && <PaymentLink {...form} />}
                        {task === 'approve_request' && <ApproveRequest {...form} />}
                        {task === 'add_employee' && <AddEmployee {...form} />}
                    </View>
                </Card>
            )}
            </BarContext.Provider>
            {error && <Text style={[text.error, { marginTop: 12 }]}>{error}</Text>}
            <Text style={[text.small, { marginTop: 14 }]}>Real data, not a demo. No money moves, and you can change or remove it later.</Text>
        </BizShell>
    );
}

function LinkActions({ url, share }: { url: string; share?: string }) {
    const [copied, setCopied] = useState(false);
    return (
        <View style={{ gap: 8, marginTop: 8 }}>
            <Text style={text.small} numberOfLines={1}>{url}</Text>
            <View style={styles.wrap}>
                <Pill label={copied ? 'Copied' : 'Copy'} onPress={() => { void Clipboard.setStringAsync(url); setCopied(true); }} />
                <Pill label="Open" onPress={() => void Linking.openURL(url)} />
                {share && <Pill label="WhatsApp" onPress={() => void Linking.openURL(share)} />}
            </View>
        </View>
    );
}

/** Hands a form's main button to the bottom bar while `started`; renders nothing in the form itself. */
function Submit({ label, busy, disabled, started, onPress }: { label: string; busy: boolean; disabled?: boolean; started: boolean; onPress: () => void }) {
    const setAction = useContext(BarContext);
    const press = useRef(onPress);
    press.current = onPress;
    useEffect(() => {
        setAction(started ? { label, busy, disabled: !!disabled, run: () => press.current() } : null);
        return () => setAction(null);
    }, [setAction, started, label, busy, disabled]);
    return null;
}

const linkUrl = (l: { path?: string | null; token: string; url?: string }) => l.url || `${WEB_ORIGIN}${l.path || `/pl/${l.token}`}`;
const waShare = (phone: string | null, message: string) => `https://wa.me/${(phone || '').replace(/\D/g, '').replace(/^0/, '260')}?text=${encodeURIComponent(message)}`;

// ── Books ────────────────────────────────────────────────────────────────────

const METHODS = [{ k: 'CASH' as const, l: 'Cash' }, { k: 'AIRTEL_MONEY' as const, l: 'Mobile money' }, { k: 'BANK' as const, l: 'Bank' }];

function RecordSale({ preview, answers, onDone, onError, round }: FormProps) {
    const [what, setWhat] = useState('');
    const [amount, setAmount] = useState('');
    const [method, setMethod] = useState<(typeof METHODS)[number]['k']>(
        answers.paymentMethods.includes('cash') || !answers.paymentMethods.includes('mobile_money') ? 'CASH' : 'AIRTEL_MONEY');
    const [busy, setBusy] = useState(false);
    useEffect(() => { setWhat(''); setAmount(''); }, [round]);

    const submit = async () => {
        const price = Number(amount);
        if (preview) return onDone({ line: `Sale · ${what.trim()} · ${kw(price)}`, moneyIn: price });
        setBusy(true); onError(null);
        try {
            const label = METHODS.find((m) => m.k === method)!.l;
            await cashbookService.recordManualSale({
                items: [{ custom: true, name: what.trim(), quantity: 1, price }], amount: price, paymentDate: today(),
                accountType: method, methodLabel: label, customerName: 'Walk-in customer', customerPhone: '',
            });
            onDone({ line: `Sale · ${what.trim()} · ${kw(price)} · ${label}`, moneyIn: price });
        } catch (e: any) { onError(errMsg(e, 'Could not record that sale.')); }
        setBusy(false);
    };

    return (
        <>
            <Field label="What did you sell?" value={what} onChangeText={setWhat} placeholder="e.g. 2 bags of mealie meal" />
            <Field label="Amount (K)" value={amount} onChangeText={(v) => setAmount(money(v))} keyboardType="decimal-pad" placeholder="250" />
            <View style={styles.wrap}>
                {METHODS.map((m) => <Pill key={m.k} label={m.l} selected={method === m.k} onPress={() => setMethod(m.k)} />)}
            </View>
            <Submit started={!!(what || amount)} label="Record sale" busy={busy} disabled={!what.trim() || !(Number(amount) > 0)} onPress={() => void submit()} />
        </>
    );
}

/** Recent transactions from the connected sources, and the accounts they can be filed under. */
function useFindingsAndAccounts(onNothing: (hasAny: boolean, f: BusinessFindings) => boolean) {
    const [f, setF] = useState<BusinessFindings | null>(null);
    const [accounts, setAccounts] = useState<Account[]>([]);
    useEffect(() => {
        Promise.all([onboardingService.getFindings(), accountService.getAll().catch(() => [] as Account[])])
            .then(([found, accts]) => { if (!onNothing(found.transactions.length > 0 || (found.captured?.length ?? 0) > 0, found)) { setF(found); setAccounts(accts); } })
            .catch(() => onNothing(false, { transactions: [], totalRecorded: 0, providers: [], bills: [], statementFound: false }));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return { f, accounts, setAccounts };
}

function ConfirmCategories({ onDone, onError, onNothingFound, round }: FormProps & { onNothingFound: () => void }) {
    const { f } = useFindingsAndAccounts((hasAny) => { if (!hasAny) { onNothingFound(); return true; } return false; });
    const rows = useMemo(() => (f ? classifyItemsFrom(f) : []).slice(round * 3, round * 3 + 3), [f, round]);

    if (!f) return <Spinner label="Loading what we found…" />;
    if (!rows.length) return <Text style={text.small}>That’s everything we’ve found so far. New payments show up in your books as they arrive.</Text>;
    return (
        <ClassifyList
            key={round}
            items={rows}
            onError={onError}
            onSaved={(saved) => {
                // A recorded transaction can go back to the category it had; a learned category stays learned.
                const was = (id: string) => f.transactions.find((t) => `e:${t.id}` === id)?.accountId ?? null;
                const entries = saved.filter((x) => x.item.kind === 'entry');
                onDone({
                    line: saved.map((x) => `${x.item.title.slice(0, 28)} → ${x.accountName || 'Categorised'}`).join(' · '),
                    undo: entries.length && entries.length === saved.length && entries.every((x) => was(x.item.id))
                        ? async () => { for (const x of entries) await cashbookService.setEntryAccount(x.item.id.slice(2), was(x.item.id) as string); }
                        : undefined,
                });
            }}
        />
    );
}

/** The business's Owner's Drawings account (equity): found by name, or made the first time it's needed. */
async function drawingsAccount(accounts: Account[]): Promise<Account> {
    const found = accounts.find((a) => a.type === 'EQUITY' && /drawing/i.test(a.name));
    if (found) return found;
    const codes = new Set(accounts.map((a) => a.code));
    const code = ['3900', '3910', '3920', '3950', '3990'].find((c) => !codes.has(c)) ?? `39${Date.now() % 100}`;
    return accountService.create({ code, name: 'Owner’s Drawings', type: 'EQUITY', description: 'Money the owner took out of the business for personal use.' });
}

function MarkPersonal({ onDone, onError, onNothingFound }: FormProps & { onNothingFound: (hasAny: boolean) => void }) {
    const { f, accounts, setAccounts } = useFindingsAndAccounts((hasAny, found) => {
        if (!found.transactions.some((t) => t.direction === 'out')) { onNothingFound(hasAny); return true; }
        return false;
    });
    const [pick, setPick] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const outs = (f?.transactions ?? []).filter((t) => t.direction === 'out').slice(0, 6);
    if (!f) return <Spinner label="Loading your payments…" />;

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
            <Text style={text.small}>Which of these was for you, not the business?</Text>
            {outs.map((t) => (
                <Pressable key={t.id} onPress={() => setPick(t.id)} style={[styles.option, pick === t.id && { borderColor: '#000000' }]} accessibilityRole="radio" accessibilityState={{ checked: pick === t.id }}>
                    <AnimatedCheckbox checked={pick === t.id} />
                    <View style={{ flex: 1 }}>
                        <Text style={text.body} numberOfLines={1}>{t.description}</Text>
                        <Text style={text.small} numberOfLines={1}>{shortDate(t.date)}{t.bookedTo ? ` · now in ${t.bookedTo}` : ''}</Text>
                    </View>
                    <Text style={text.bold}>−{kw(t.amount)}</Text>
                </Pressable>
            ))}
            <Submit started={!!pick} label="Mark as personal" busy={busy} disabled={!pick} onPress={() => void save()} />
        </>
    );
}

// ── Getting paid ─────────────────────────────────────────────────────────────

function SendInvoice({ preview, businessName, onDone, onError, round }: FormProps) {
    const [customer, setCustomer] = useState('');
    const [phone, setPhone] = useState('');
    const [what, setWhat] = useState('');
    const [amount, setAmount] = useState('');
    const [due, setDue] = useState(inDays(7));
    const [picking, setPicking] = useState(false);
    const [busy, setBusy] = useState(false);
    useEffect(() => { setCustomer(''); setPhone(''); setWhat(''); setAmount(''); }, [round]);

    const submit = async () => {
        const price = Number(amount);
        if (preview) return onDone({ line: `Invoice INV-0001 · ${customer.trim()} · ${kw(price)}` });
        setBusy(true); onError(null);
        try {
            const inv: any = await invoiceService.create({
                items: [{ custom: true, name: what.trim(), quantity: 1, price }],
                customer: { name: customer.trim(), phone: phone.trim() || null },
                follow_up_date: due, issue_date: today(), send_email: false, create_pay_link: true,
            });
            const url = inv.pay_link ? linkUrl(inv.pay_link) : null;
            onDone({
                line: `Invoice ${inv.invoice_number} · ${customer.trim()} · ${kw(price)} · due ${shortDate(fromIso(due).toISOString())}`,
                link: url ? { url, share: waShare(phone || null, `Hi ${customer.trim()}, here is your invoice from ${businessName} for ${kw(price)}. You can pay by mobile money or card: ${url}`) } : undefined,
                undo: async () => { await invoiceService.void(inv.id); },
            });
        } catch (e: any) { onError(errMsg(e, 'Could not create the invoice.')); }
        setBusy(false);
    };

    return (
        <>
            <Field label="Customer" value={customer} onChangeText={setCustomer} placeholder="Who owes you?" autoCapitalize="words" />
            <Field label="Their phone" optional value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="097 123 4567" />
            <Field label="What for?" value={what} onChangeText={setWhat} placeholder="e.g. Catering for 20 people" />
            <Field label="Amount (K)" value={amount} onChangeText={(v) => setAmount(money(v))} keyboardType="decimal-pad" placeholder="1500" />
            <View style={styles.row}>
                <Text style={[text.body, { flex: 1 }]}>Due</Text>
                <Pill label={shortDate(fromIso(due).toISOString())} onPress={() => setPicking(true)} />
            </View>
            <Submit started={!!(customer || phone || what || amount)} label="Create invoice" busy={busy} disabled={!customer.trim() || !what.trim() || !(Number(amount) > 0)} onPress={() => void submit()} />
            <SheetModal visible={picking} onRequestClose={() => setPicking(false)}>
                <View style={styles.sheet}><CalendarPicker value={due} onChange={(d) => { setDue(d); setPicking(false); }} /></View>
            </SheetModal>
        </>
    );
}

function PaymentLink({ preview, businessName, userName, businessPhone, onDone, onError, round }: FormProps) {
    const [products, setProducts] = useState<Product[] | null>(null);
    const [productId, setProductId] = useState('new');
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
    const submit = async () => {
        const price = Number(amount);
        if (preview) return onDone({ line: `Payment link · ${name.trim()} · ${kw(price)}`, link: { url: `${WEB_ORIGIN}/pl/sample`, share: waShare(phone, 'Sample payment link') } });
        setBusy(true); onError(null);
        try {
            const product = chosen ?? await productService.createProduct({ name: name.trim(), price, product_type: 'PRODUCT' } as Partial<Product>);
            if (!chosen) setProducts((ps) => [...(ps ?? []), product]);
            const link: any = await paymentLinkService.createPaymentLink({ product_id: product.id, customer_name: userName || businessName, customer_phone: phone.trim(), amount: price });
            const url = linkUrl(link);
            onDone({
                line: `Payment link · ${product.name} · ${kw(price)}`,
                link: { url, share: waShare(phone, `Pay ${businessName} ${kw(price)} for ${product.name} by mobile money or card: ${url}`) },
                undo: async () => { await paymentLinkService.deactivatePaymentLink(link.id); },
            });
        } catch (e: any) { onError(errMsg(e, 'Could not make the link.')); }
        setBusy(false);
    };

    if (!products) return <Spinner label="Loading your products…" />;
    return (
        <>
            {products.length > 0 && (
                <View style={styles.wrap}>
                    {products.slice(0, 8).map((p) => <Pill key={p.id} label={`${p.name} · ${kw(Number(p.price))}`} selected={productId === p.id} onPress={() => { setProductId(p.id); setAmount(String(p.price)); }} />)}
                    <Pill label="Something else" selected={!chosen} onPress={() => { setProductId('new'); setAmount(''); }} />
                </View>
            )}
            {!chosen && <Field label="What are you selling?" value={name} onChangeText={setName} placeholder="e.g. Chitenge dress" />}
            <Field label="Price (K)" value={amount} onChangeText={(v) => setAmount(money(v))} keyboardType="decimal-pad" placeholder="350" />
            <Field label="Send it to yourself first" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="Your mobile number" />
            <Text style={text.small}>So you see exactly what your customers get. Nothing is charged.</Text>
            <Submit started={!!(name || amount)} label="Make link" busy={busy} disabled={(!chosen && !name.trim()) || !(Number(amount) > 0) || phone.replace(/\D/g, '').length < 9} onPress={() => void submit()} />
        </>
    );
}

// ── Control ──────────────────────────────────────────────────────────────────

function ApproveRequest({ preview, onDone, onError, round }: FormProps) {
    const [what, setWhat] = useState('');
    const [amount, setAmount] = useState('');
    const [pending, setPending] = useState<{ id: string; ref: string | null } | null>(null);
    const [busy, setBusy] = useState(false);
    useEffect(() => { setWhat(''); setAmount(''); setPending(null); }, [round]);

    const create = async () => {
        const price = Number(amount);
        if (preview) return setPending({ id: 'preview', ref: null });
        setBusy(true); onError(null);
        try {
            const r: any = await requisitionService.create({
                description: what.trim(), estimated_total: price, department: 'General', type: 'EXPENSE',
                items: [{ description: what.trim(), quantity: 1, unit_price: price, estimated_amount: price }],
            });
            const req = r?.data ?? r;
            setPending({ id: req.id, ref: req.reference_number ?? null });
        } catch (e: any) { onError(errMsg(e, 'Could not make the request.')); }
        setBusy(false);
    };

    const approve = async () => {
        if (!pending) return;
        if (preview) return onDone({ line: `Request · ${what.trim()} · ${kw(Number(amount))} · approved by you` });
        setBusy(true); onError(null);
        try {
            await requisitionService.updateStatus(pending.id, 'AUTHORISED');
            const id = pending.id;
            onDone({
                line: `Request${pending.ref ? ` ${pending.ref}` : ''} · ${what.trim()} · ${kw(Number(amount))} · approved by you`,
                undo: async () => { await requisitionService.deleteMany([id]); },
            });
        } catch (e: any) { onError(errMsg(e, 'Could not approve it.')); }
        setBusy(false);
    };

    if (pending) {
        return (
            <>
                <Text style={text.small}>Waiting for approval</Text>
                <Text style={text.bold}>{what.trim()} · {kw(Number(amount))}{pending.ref ? ` · ${pending.ref}` : ''}</Text>
                <Submit started label="Approve" busy={busy} onPress={() => void approve()} />
                <Text style={text.small}>This is what you’ll see when someone on your team asks. Approving here pays nothing out.</Text>
            </>
        );
    }
    return (
        <>
            <Text style={text.small}>Play the staff member first: ask for something the business really needs.</Text>
            <Field label="What is it for?" value={what} onChangeText={setWhat} placeholder="e.g. Printer paper and ink" />
            <Field label="Amount (K)" value={amount} onChangeText={(v) => setAmount(money(v))} keyboardType="decimal-pad" placeholder="300" />
            <Submit started={!!(what || amount)} label="Send request" busy={busy} disabled={!what.trim() || !(Number(amount) > 0)} onPress={() => void create()} />
        </>
    );
}

function AddEmployee({ preview, onDone, onError, round }: FormProps) {
    const [first, setFirst] = useState('');
    const [last, setLast] = useState('');
    const [position, setPosition] = useState('');
    const [salary, setSalary] = useState('');
    const [busy, setBusy] = useState(false);
    useEffect(() => { setFirst(''); setLast(''); setPosition(''); setSalary(''); }, [round]);

    const submit = async () => {
        if (preview) return onDone({ line: `${first.trim()} ${last.trim()} · ${kw(Number(salary))} a month` });
        setBusy(true); onError(null);
        try {
            const s: any = await payrollService.createStaffMember({ first_name: first.trim(), last_name: last.trim(), position: position.trim() || undefined, basic_pay: Number(salary), status: 'ACTIVE' });
            onDone({
                line: `${first.trim()} ${last.trim()}${position.trim() ? ` · ${position.trim()}` : ''} · ${kw(Number(salary))} a month`,
                undo: async () => { await payrollService.archiveStaffMember(s.id); },
            });
        } catch (e: any) { onError(errMsg(e, 'Could not add them.')); }
        setBusy(false);
    };

    return (
        <>
            <Field label="First name" value={first} onChangeText={setFirst} autoCapitalize="words" />
            <Field label="Last name" value={last} onChangeText={setLast} autoCapitalize="words" />
            <Field label="Job" optional value={position} onChangeText={setPosition} placeholder="e.g. Shop assistant" />
            <Field label="Monthly salary (K)" value={salary} onChangeText={(v) => setSalary(money(v))} keyboardType="decimal-pad" placeholder="4500" />
            <Submit started={!!(first || last || position || salary)} label="Add employee" busy={busy} disabled={!first.trim() || !last.trim() || !(Number(salary) > 0)} onPress={() => void submit()} />
        </>
    );
}

const styles = StyleSheet.create({
    why: { flexDirection: 'row', gap: 12, backgroundColor: colors.canvas, borderRadius: 20, padding: 16 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    line: { backgroundColor: colors.canvas, borderRadius: radius.md, padding: 12 },
    option: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong },
    sheet: { backgroundColor: colors.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: 20, paddingBottom: 40 },
});
