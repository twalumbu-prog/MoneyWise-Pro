import React, { useMemo, useState } from 'react';
import { Search, Sparkles } from 'lucide-react';
import { SearchableAccountSelect } from '../accounting/SearchableAccountSelect';
import { STATUS_LABEL, kwacha, type ImportRecord, type MovementRecord, type Op, type RecordStatus, type SessionView } from './api';

/**
 * "What we'll record": every normalised record with what will happen to it. Categories can be changed one at a time or for a
 * selection; after a change, "Apply to all similar" turns it into a rule for every row with the same words.
 */

export type Filter = 'all' | 'ready' | 'out' | 'check' | 'edited';
const CHIP: Record<RecordStatus, string> = {
    ready: 'bg-[#E6F4EA] text-[#137333]', check: 'bg-[#FEF7E0] text-[#B06000]', left_out: 'bg-[#F1F3F4] text-[#5F6368]',
    duplicate: 'bg-[#FCE8E6] text-[#B31412]', already_recorded: 'bg-[#F1F3F4] text-[#5F6368]', imported: 'bg-[#E8F0FE] text-[#0B57D0]',
};
const TYPE_LABEL: Record<string, string> = { movement: 'Money', balance: 'Balance', period_total: 'Period total', journal: 'Journal', party: 'Person', product: 'Product' };
const PAGE = 200;

const matches = (r: ImportRecord, f: Filter, editedKeys: Set<string>) =>
    f === 'all' ? true : f === 'ready' ? r.status === 'ready' : f === 'check' ? r.status === 'check' : f === 'edited' ? (r.edited || editedKeys.has(r.key)) : ['left_out', 'duplicate', 'already_recorded'].includes(r.status);

const textOf = (r: ImportRecord) =>
    r.type === 'movement' ? `${r.description} ${r.party || ''} ${r.reference || ''}` : r.type === 'balance' || r.type === 'period_total' ? r.account
        : r.type === 'journal' ? `${r.memo} ${r.reference || ''} ${r.lines.map((l) => l.account).join(' ')}` : Object.values(r.fields).join(' ');

/** The words two rows share, for a rule: the description without numbers / dates. */
const ruleText = (t: string) => ` ${t.toLowerCase().replace(/\d[\d,./-]*/g, ' ').replace(/[^a-z&' ]+/g, ' ').replace(/\s+/g, ' ').trim()} `;
export const ruleWords = (d: string) => ruleText(d).trim().split(' ').slice(0, 4).join(' ');

export const RecordsList: React.FC<{
    view: SessionView;
    onOps: (ops: Op[]) => void;
    onShow: (src: { sheet: string; row: number; col?: number }) => void;
    readOnly: boolean;
    filter: Filter;
    setFilter: (f: Filter) => void;
}> = ({ view, onOps, onShow, readOnly, filter, setFilter }) => {
    const [q, setQ] = useState('');
    const [sel, setSel] = useState<Set<string>>(new Set());
    const [limit, setLimit] = useState(PAGE);
    const [similar, setSimilar] = useState<{ words: string; accountId: string; direction: 'in' | 'out'; count: number } | null>(null);
    const [bulkAccount, setBulkAccount] = useState('');
    const recs = view.normalised.records;
    const editedKeys = useMemo(() => new Set(Object.keys(view.state.recordEdits)), [view.state.recordEdits]);
    const accounts = view.accounts;
    const acctName = (id: string | null) => (id ? accounts.find((a) => a.id === id)?.name ?? (id.startsWith('new:') ? 'New account' : '—') : null);
    const walletName = (k: string | null) => (k ? view.wallets.find((w) => w.key === k)?.name ?? (k.startsWith('?') ? `${k.slice(1)}?` : k.startsWith('NEW:') ? `New: ${k.split(':').slice(2).join(':')}` : k) : '—');

    const counts = useMemo(() => {
        const c: Record<Filter, number> = { all: recs.length, ready: 0, out: 0, check: 0, edited: 0 };
        for (const r of recs) for (const f of ['ready', 'out', 'check', 'edited'] as Filter[]) if (matches(r, f, editedKeys)) c[f]++;
        return c;
    }, [recs, editedKeys]);
    const shown = useMemo(() => {
        const needle = q.trim().toLowerCase();
        return recs.filter((r) => matches(r, filter, editedKeys) && (!needle || textOf(r).toLowerCase().includes(needle)));
    }, [recs, filter, q, editedKeys]);

    const setCategory = (r: MovementRecord, accountId: string) => {
        onOps([{ op: 'set_record', keys: [r.key], patch: { accountId } }]);
        const words = ruleWords(r.description);
        const count = words.length >= 3 ? recs.filter((x) => x.type === 'movement' && x.key !== r.key && x.direction === r.direction && ruleText(`${x.description} ${x.party || ''}`).includes(ruleText(words)) && x.accountId !== accountId && x.status !== 'imported').length : 0;
        setSimilar(count ? { words, accountId, direction: r.direction, count } : null);
    };
    const toggle = (k: string) => setSel((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
    const allShownSelected = shown.length > 0 && shown.slice(0, limit).every((r) => sel.has(r.key));
    const selKeys = [...sel];
    const selMovements = recs.filter((r) => sel.has(r.key) && r.type === 'movement');

    return (
        <div>
            <div className="mb-3 flex flex-wrap items-center gap-2">
                {(['all', 'ready', 'check', 'out', 'edited'] as Filter[]).map((f) => (
                    <button key={f} type="button" onClick={() => { setFilter(f); setLimit(PAGE); }}
                        className={`h-8 rounded-full border px-3 text-xs font-semibold ${filter === f ? 'border-[#0B57D0] bg-[#D3E3FD] text-[#041E49]' : 'border-[#C4C7C5] text-[#444746] hover:bg-[#F8FAFD]'}`}>
                        {{ all: 'All', ready: 'Importing', check: 'To check', out: 'Left out', edited: 'Edited' }[f]} · {counts[f]}
                    </button>
                ))}
                <div className="relative ml-auto">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9AA0A6]" />
                    <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search records" className="h-8 w-48 rounded-full border border-[#C4C7C5] pl-8 pr-3 text-xs focus:border-[#0B57D0] focus:outline-none" />
                </div>
            </div>

            {similar && !readOnly && (
                <div className="mb-3 flex flex-wrap items-center gap-3 rounded-2xl bg-[#E8F0FE] px-4 py-3 text-sm text-[#041E49]">
                    <span className="flex-1">Also use <b>{acctName(similar.accountId)}</b> for the {similar.count} other row{similar.count === 1 ? '' : 's'} with “{similar.words}”?</span>
                    <button type="button" className="font-semibold text-[#0B57D0]" onClick={() => setSimilar(null)}>No</button>
                    <button type="button" className="rounded-full bg-[#0B57D0] px-4 py-1.5 font-semibold text-white" onClick={() => { onOps([{ op: 'add_rule', match: similar.words, accountId: similar.accountId, direction: similar.direction }]); setSimilar(null); }}>Apply to all similar</button>
                </div>
            )}

            {sel.size > 0 && !readOnly && (
                <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-[#A8C7FA] bg-[#F8FAFD] px-4 py-2 text-sm">
                    <b className="mr-2">{sel.size} selected</b>
                    {selMovements.length > 0 && (
                        <div className="w-64"><SearchableAccountSelect value={bulkAccount} options={accounts} placeholder="Set category…" onChange={(v) => { setBulkAccount(''); onOps([{ op: 'set_record', keys: selMovements.map((r) => r.key), patch: { accountId: v } }]); }} /></div>
                    )}
                    <button type="button" className="rounded-full px-3 py-1.5 font-semibold text-[#0B57D0] hover:bg-[#E8F0FE]" onClick={() => onOps([{ op: 'set_record', keys: selKeys, patch: { include: false } }])}>Leave out</button>
                    <button type="button" className="rounded-full px-3 py-1.5 font-semibold text-[#0B57D0] hover:bg-[#E8F0FE]" onClick={() => onOps([{ op: 'set_record', keys: selKeys, patch: { include: true } }])}>Include</button>
                    <button type="button" className="ml-auto text-xs text-[#5F6368]" onClick={() => setSel(new Set())}>Clear</button>
                </div>
            )}

            <div className="overflow-auto rounded-2xl border border-[rgba(116,119,117,0.22)]" style={{ maxHeight: 'calc(100vh - 360px)', minHeight: 320 }}>
                <table className="min-w-full text-sm">
                    <thead className="sticky top-0 z-10 bg-white text-left text-xs text-[#5F6368]">
                        <tr className="border-b border-[rgba(116,119,117,0.22)]">
                            <th className="w-8 px-3 py-2"><input type="checkbox" aria-label="Select all shown" checked={allShownSelected} onChange={() => setSel(allShownSelected ? new Set() : new Set(shown.slice(0, limit).map((r) => r.key)))} disabled={readOnly} /></th>
                            <th className="px-2 py-2">Date</th>
                            <th className="px-2 py-2">What</th>
                            <th className="px-2 py-2">Where it goes</th>
                            <th className="px-2 py-2 text-right">Amount</th>
                            <th className="px-2 py-2">Status</th>
                        </tr>
                    </thead>
                    <tbody>
                        {shown.slice(0, limit).map((r) => (
                            <tr key={r.key} className={`border-b border-[rgba(116,119,117,0.12)] align-top ${sel.has(r.key) ? 'bg-[#F8FAFD]' : ''}`}>
                                <td className="px-3 py-2"><input type="checkbox" aria-label="Select row" checked={sel.has(r.key)} onChange={() => toggle(r.key)} disabled={readOnly} /></td>
                                <td className="whitespace-nowrap px-2 py-2 text-[#444746]">{r.type === 'movement' || r.type === 'journal' || r.type === 'balance' ? r.date || '—' : r.type === 'period_total' ? `${r.start} → ${r.end}` : ''}</td>
                                <td className="max-w-[320px] px-2 py-2">
                                    <div className="truncate font-medium text-[#1F1F1F]">
                                        {r.type === 'movement' ? r.description : r.type === 'balance' || r.type === 'period_total' ? r.account : r.type === 'journal' ? (r.memo || r.reference || 'Entry') : r.fields.name}
                                    </div>
                                    <div className="text-xs text-[#5F6368]">
                                        {TYPE_LABEL[r.type]}{r.type === 'movement' && r.party ? ` · ${r.party}` : ''}{r.type === 'journal' ? ` · ${r.lines.length} lines` : ''}{r.type === 'balance' ? ` · ${r.use === 'opening' ? 'opens the books' : 'earlier figure'}` : ''}{r.type === 'period_total' ? ' · earlier figure' : ''}
                                        {(r.type === 'party' || r.type === 'product') ? ` · ${Object.entries(r.fields).filter(([k]) => k !== 'name').map(([, v]) => v).join(' · ')}` : ''}
                                        {' · '}<button type="button" className="text-[#0B57D0] hover:underline" onClick={() => onShow(r.src)}>row {r.src.row + 1}</button>
                                    </div>
                                </td>
                                <td className="min-w-[240px] px-2 py-2">
                                    {r.type === 'movement' ? (
                                        <div>
                                            <div className="mb-1 text-xs text-[#5F6368]">{r.direction === 'in' ? 'Into' : 'Out of'} {walletName(r.wallet)}</div>
                                            {r.opening ? <span className="text-xs text-[#5F6368]">Opening Balance Equity</span> : readOnly || r.status === 'imported' ? <span>{acctName(r.accountId) ?? 'Suspense'}</span> : (
                                                <SearchableAccountSelect value={r.accountId || ''} options={accounts} placeholder="Suspense (classify later)" onChange={(v) => setCategory(r, v)} />
                                            )}
                                            {!r.opening && r.suggestion && r.suggestion.accountId !== r.accountId && (
                                                <button type="button" disabled={readOnly} onClick={() => setCategory(r, r.suggestion!.accountId)} className="mt-1 inline-flex items-center gap-1 text-xs text-[#0B57D0] hover:underline">
                                                    <Sparkles size={12} /> {r.suggestion.by === 'memory' ? 'You used' : r.suggestion.by === 'column' || r.suggestion.by === 'name' ? 'From the file' : 'Suggested by AI'}: {acctName(r.suggestion.accountId)} · {Math.round(r.suggestion.confidence * 100)}%
                                                </button>
                                            )}
                                        </div>
                                    ) : r.type === 'balance' || r.type === 'period_total' ? (
                                        <span className="text-[#444746]">{acctName(r.accountId) ?? <i className="text-[#9AA0A6]">{r.accountType ? r.accountType.toLowerCase() : 'type?'}</i>}</span>
                                    ) : r.type === 'journal' ? (
                                        <div className="space-y-0.5 text-xs">{r.lines.map((l, i) => <div key={i} className="flex justify-between gap-2"><span className={l.accountId ? '' : 'text-[#B06000]'}>{l.account}</span><span>{l.debit ? `Dr ${kwacha(l.debit)}` : `Cr ${kwacha(l.credit)}`}</span></div>)}</div>
                                    ) : <span className="text-[#444746]">{r.type === 'product' ? 'Products' : r.partyKind === 'suppliers' ? 'Suppliers' : r.partyKind === 'employees' ? 'Staff' : 'Customers'}</span>}
                                </td>
                                <td className={`whitespace-nowrap px-2 py-2 text-right font-semibold ${r.type === 'movement' ? (r.direction === 'in' ? 'text-[#137333]' : 'text-[#1F1F1F]') : ''}`}>
                                    {r.type === 'movement' ? `${r.direction === 'in' ? '+' : '−'}${kwacha(r.amount)}` : r.type === 'balance' || r.type === 'period_total' ? `${r.amount < 0 ? '−' : ''}${kwacha(r.amount)}` : r.type === 'journal' ? kwacha(r.lines.reduce((s, l) => s + l.debit, 0)) : r.type === 'product' && r.fields.price ? r.fields.price : ''}
                                </td>
                                <td className="px-2 py-2">
                                    <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${CHIP[r.status]}`}>{STATUS_LABEL[r.status]}</span>
                                    {r.reason && <div className="mt-1 max-w-[220px] text-xs text-[#5F6368]">{r.reason}</div>}
                                    {!readOnly && r.status !== 'imported' && (
                                        r.status === 'ready' || r.status === 'check'
                                            ? <button type="button" className="mt-1 block text-xs text-[#0B57D0] hover:underline" onClick={() => onOps([{ op: 'set_record', keys: [r.key], patch: { include: false } }])}>Leave out</button>
                                            : <button type="button" className="mt-1 block text-xs text-[#0B57D0] hover:underline" onClick={() => onOps([{ op: 'set_record', keys: [r.key], patch: { include: true } }])}>Include</button>
                                    )}
                                </td>
                            </tr>
                        ))}
                        {!shown.length && <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-[#5F6368]">Nothing here.</td></tr>}
                    </tbody>
                </table>
                {shown.length > limit && <button type="button" onClick={() => setLimit(limit + PAGE)} className="w-full py-3 text-sm font-semibold text-[#0B57D0] hover:bg-[#F8FAFD]">Show more ({shown.length - limit} left)</button>}
            </div>
        </div>
    );
};
