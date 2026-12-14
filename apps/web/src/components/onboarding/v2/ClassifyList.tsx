import React, { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, Sparkles } from 'lucide-react';
import { accountService, cashbookService, onboardingService, type Account, type BusinessFindings, type ClassifyPreviewResult } from 'core';
import { SearchableAccountSelect } from '../../accounting/SearchableAccountSelect';
import { trackClassifyRun, trackCategoriesSaved } from '../../../lib/onboardingAnalytics';

/**
 * Payments, invoices and orders found in a new business's mail, chats and wallet, each in the desktop Wallets page's
 * "Accounting Treatment" card: the payment on top, the account dropdown below. Dropdowns start empty; "Classify with AI"
 * runs the same classifier as the Wallets page and fills them in, and nothing is saved until "Save categories".
 * Saving books a recorded transaction to its account; every saved category (recorded, or read from mail and chats, which
 * aren't transactions yet) also teaches the business's AI memory, so the next payment like it is categorised on its own.
 */

export interface ClassifyItem {
    id: string;
    /** 'entry' = a recorded transaction (its account can be set); 'captured' = read in mail or chats. */
    kind: 'entry' | 'captured';
    title: string;
    date: string;
    source: string;
    counterparty?: string | null;
    amount: number | null;
    direction: 'in' | 'out' | null;
}

export const SOURCE_LOGOS: Record<string, string> = {
    Gmail: '/integration-logos/gmail.svg', Facebook: '/integration-logos/facebook-color.svg',
    Instagram: '/integration-logos/instagram-color.svg', WhatsApp: '/integration-logos/whatsapp-color.svg',
};

const kw = (n: number) => `K${Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

/** Found items as cards: mail and chat finds first, then recorded transactions. */
export function classifyItemsFrom(f: BusinessFindings): ClassifyItem[] {
    return [
        ...(f.captured ?? []).map((c): ClassifyItem => ({
            id: `c:${c.id}`, kind: 'captured', title: c.summary, date: c.date, source: c.source, counterparty: c.counterparty, amount: c.amount, direction: c.direction,
        })),
        ...f.transactions.map((t): ClassifyItem => ({
            id: `e:${t.id}`, kind: 'entry', title: t.description, date: t.date, source: 'Wallet', counterparty: null, amount: t.amount, direction: t.direction,
        })),
    ];
}

/** The source line: date · logo Source · who. */
export const SourceLine: React.FC<{ item: Pick<ClassifyItem, 'date' | 'source' | 'counterparty'> }> = ({ item }) => (
    <p className="mw-font-dmsans flex min-w-0 items-center gap-1 text-[12px] text-gray-500">
        <span className="shrink-0">{new Date(item.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ·</span>
        {SOURCE_LOGOS[item.source] && <img src={SOURCE_LOGOS[item.source]} alt="" className="h-3.5 w-3.5 shrink-0 object-contain" />}
        <span className="shrink-0">{item.source}</span>
        {item.counterparty && <span className="truncate">· {item.counterparty}</span>}
    </p>
);

const INCOME_SIDE = ['INCOME', 'EQUITY', 'LIABILITY'];
const SPEND_SIDE = ['EXPENSE', 'EQUITY', 'ASSET', 'LIABILITY'];

export const ClassifyList: React.FC<{
    items: ClassifyItem[];
    /** Called after a save with what was saved, for the task step's recap and undo. */
    onSaved?: (saved: { item: ClassifyItem; accountId: string; accountName: string; previous: string | null }[]) => void;
    onError?: (message: string | null) => void;
}> = ({ items, onSaved, onError }) => {
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [picks, setPicks] = useState<Record<string, string>>({});
    const [ai, setAi] = useState<Record<string, ClassifyPreviewResult>>({});
    const [classifying, setClassifying] = useState(false);
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState<Record<string, string>>({});

    useEffect(() => { accountService.getAll().then(setAccounts).catch(() => setAccounts([])); }, []);

    const options = useMemo(() => {
        const active = accounts.filter((a) => a.is_active !== false);
        const side = (dir: ClassifyItem['direction']) => (dir ? active.filter((a) => (dir === 'in' ? INCOME_SIDE : SPEND_SIDE).includes(a.type)) : active)
            .sort((a, b) => Number(dir === 'in' ? a.type !== 'INCOME' : a.type !== 'EXPENSE') - Number(dir === 'in' ? b.type !== 'INCOME' : b.type !== 'EXPENSE') || a.name.localeCompare(b.name));
        return { in: side('in'), out: side('out'), any: side(null) };
    }, [accounts]);

    const classify = async () => {
        setClassifying(true); onError?.(null);
        const t0 = Date.now();
        try {
            const results = await onboardingService.classifyPreview(items.map((i) => ({
                id: i.id, description: [i.title, i.counterparty].filter(Boolean).join(' — '), amount: i.amount ?? 0, direction: i.direction,
            })));
            trackClassifyRun({ items: items.length, classified: results.filter((r) => r.accountId).length, ms: Date.now() - t0 });
            const byId = Object.fromEntries(results.map((r) => [r.id, r]));
            setAi(byId);
            // Fill only the dropdowns nobody has chosen yet.
            setPicks((p) => ({ ...Object.fromEntries(results.filter((r) => r.accountId).map((r) => [r.id, r.accountId as string])), ...p }));
            if (!results.some((r) => r.accountId)) onError?.('The AI wasn’t sure about these. Pick the categories yourself; it learns from what you choose.');
        } catch (e: any) { trackClassifyRun({ items: items.length, classified: 0, ms: Date.now() - t0, failed: true }); onError?.(e?.message || 'Could not classify those payments.'); }
        setClassifying(false);
    };

    const pending = items.filter((i) => picks[i.id] && picks[i.id] !== saved[i.id]);
    const save = async () => {
        setSaving(true); onError?.(null);
        try {
            const done: { item: ClassifyItem; accountId: string; accountName: string; previous: string | null }[] = [];
            const learn: { description: string; accountId: string }[] = [];
            for (const it of pending) {
                const accountId = picks[it.id];
                if (it.kind === 'entry') await cashbookService.setEntryAccount(it.id.slice(2), accountId);
                learn.push({ description: [it.title, it.counterparty].filter(Boolean).join(' — '), accountId });
                done.push({ item: it, accountId, accountName: accounts.find((a) => a.id === accountId)?.name ?? '', previous: saved[it.id] ?? null });
            }
            // Every confirmed category teaches the business's AI memory, so the next payment like it is categorised on its own.
            await onboardingService.classifyConfirm(learn);
            trackCategoriesSaved(done.length, done.filter((d) => ai[d.item.id]?.accountId && ai[d.item.id]?.accountId !== d.accountId).length);
            setSaved((s) => ({ ...s, ...Object.fromEntries(done.map((d) => [d.item.id, d.accountId])) }));
            onSaved?.(done);
        } catch (e: any) { onError?.(e?.message || 'Could not save those categories.'); }
        setSaving(false);
    };

    if (!items.length) return null;
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="mw-font-dmsans text-[12.5px] text-gray-500">Pick a category for each, or let the AI do it.</p>
                <button
                    type="button"
                    onClick={classify}
                    disabled={classifying || !accounts.length}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] px-4 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[#0842A0] disabled:opacity-60"
                >
                    {classifying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    {classifying ? 'Classifying…' : 'Classify with AI'}
                </button>
            </div>

            {items.map((it) => {
                const s = ai[it.id];
                const opts = it.direction ? options[it.direction] : options.any;
                return (
                    <div key={it.id} className="flex flex-col gap-2.5 rounded-2xl border border-[rgba(116,119,117,0.14)] bg-white p-3.5 shadow-[0px_2px_6px_0px_rgba(0,0,0,0.06)]">
                        <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                                <p className="truncate text-[14px] font-medium text-gray-900">{it.title}</p>
                                <SourceLine item={it} />
                            </div>
                            {it.amount != null && (
                                <p className={`shrink-0 text-[14px] font-bold ${it.direction === 'in' ? 'text-green-700' : 'text-gray-900'}`}>
                                    {it.direction === 'in' ? '+' : it.direction === 'out' ? '−' : ''}{kw(it.amount)}
                                </p>
                            )}
                        </div>
                        <SearchableAccountSelect
                            value={picks[it.id] ?? ''}
                            options={opts}
                            onChange={(v) => setPicks((p) => ({ ...p, [it.id]: v }))}
                            placeholder={it.direction === 'in' ? 'Select Credit Account…' : it.direction === 'out' ? 'Select Debit Account…' : 'Select Account…'}
                            isSaving={saving && pending.includes(it)}
                        />
                        {saved[it.id] && saved[it.id] === picks[it.id] ? (
                            <p className="mw-font-dmsans flex items-center gap-1 text-[11.5px] font-medium text-green-700"><Check className="h-3 w-3" /> Saved</p>
                        ) : s?.accountId && picks[it.id] === s.accountId ? (
                            <p className="mw-font-dmsans flex items-start gap-1 text-[11.5px] text-[#0B57D0]">
                                <Sparkles className="mt-[2px] h-3 w-3 shrink-0" />
                                <span className="line-clamp-2">Suggested by AI · {Math.round(s.confidence * 100)}%{s.reasoning ? ` — ${s.reasoning}` : ''}</span>
                            </p>
                        ) : s && !s.accountId && !picks[it.id] ? (
                            <p className="mw-font-dmsans text-[11.5px] text-gray-500">{s.reasoning ? `${s.reasoning} ` : 'The AI couldn’t decide this one. '}Pick a category yourself; it learns from your choice.</p>
                        ) : null}
                    </div>
                );
            })}

            {pending.length > 0 && (
                <button type="button" onClick={save} disabled={saving}
                    className="inline-flex items-center gap-1.5 rounded-full bg-black px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-gray-800 disabled:opacity-60">
                    {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save {pending.length === 1 ? 'category' : `${pending.length} categories`}
                </button>
            )}
        </div>
    );
};
