import React, { useEffect, useMemo, useRef, useState } from 'react';
import { COLUMN_LABEL, ROW_LABEL, MONEY_ROLES, colLetter, type ColumnRole, type Op, type RowRole, type SessionView, type RecordStatus } from './api';

/**
 * "Your file": the sheet as it was read, with what we think every row and column is. Labels are dropdowns; a double-click
 * edits a cell (the original is kept and shown on hover). Every change re-runs the checks on the server.
 */

const ROW_TINT: Partial<Record<RowRole, string>> = {
    title: 'bg-[#F1F3F4] text-[#5F6368]', header: 'bg-[#E8F0FE] font-semibold text-[#041E49]', section: 'bg-[#F8FAFD] font-semibold',
    opening: 'bg-[#E6F4EA]', closing: 'bg-[#E6F4EA]', subtotal: 'bg-[#FEF7E0] font-semibold', total: 'bg-[#FEF7E0] font-semibold',
    note: 'text-[#5F6368] italic', ignore: 'text-[#9AA0A6] line-through', blank: 'text-[#9AA0A6]',
};
const DOT: Record<RecordStatus, string> = { ready: 'bg-[#137333]', check: 'bg-[#B06000]', left_out: 'bg-[#9AA0A6]', duplicate: 'bg-[#B31412]', already_recorded: 'bg-[#9AA0A6]', imported: 'bg-[#0B57D0]' };
const ROW_ORDER: RowRole[] = ['data', 'opening', 'closing', 'subtotal', 'total', 'section', 'header', 'title', 'note', 'blank', 'ignore'];
const COL_ORDER: ColumnRole[] = ['date', 'description', 'reference', 'amount_in', 'amount_out', 'amount', 'debit', 'credit', 'balance', 'fee', 'direction', 'status', 'owed', 'wallet', 'category', 'account', 'account_code', 'account_type', 'period_amount', 'period', 'party', 'name', 'phone', 'email', 'address', 'tax_id', 'price', 'cost', 'quantity', 'sku', 'unit', 'note', 'ignore'];
const PAGE = 400;

export const FileGrid: React.FC<{
    view: SessionView;
    sheet: string;
    onOps: (ops: Op[]) => void;
    highlight: { row: number; col?: number } | null;
    readOnly: boolean;
}> = ({ view, sheet, onOps, highlight, readOnly }) => {
    const raw = view.grid.sheets.find((s) => s.name === sheet);
    const map = view.state.map.sheets.find((m) => m.sheet === sheet);
    const roles = view.normalised.rowRoles[sheet] ?? [];
    const [editing, setEditing] = useState<{ r: number; c: number; v: string } | null>(null);
    const [limit, setLimit] = useState(PAGE);
    const hlRef = useRef<HTMLTableRowElement>(null);

    const rowStatus = useMemo(() => {
        const m = new Map<number, RecordStatus>();
        const rank: RecordStatus[] = ['check', 'duplicate', 'ready', 'imported', 'already_recorded', 'left_out'];
        for (const r of view.normalised.records) {
            if (r.src.sheet !== sheet) continue;
            const cur = m.get(r.src.row);
            if (!cur || rank.indexOf(r.status) < rank.indexOf(cur)) m.set(r.src.row, r.status);
        }
        return m;
    }, [view.normalised.records, sheet]);
    const failing = useMemo(() => new Set(view.normalised.checks.filter((c) => !c.ok && c.where?.sheet === sheet).map((c) => `${c.where!.row}|${c.where!.col ?? ''}`)), [view.normalised.checks, sheet]);

    useEffect(() => { if (highlight && highlight.row >= limit) setLimit(highlight.row + 50); }, [highlight, limit]);
    useEffect(() => { hlRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, [highlight]);

    if (!raw || !map) return null;
    const width = Math.max(0, ...raw.rows.slice(0, 200).map((r) => r.length));
    const edited = (r: number, c: number) => view.state.cellEdits[`${sheet}|${r}|${c}`];
    const cellValue = (r: number, c: number) => edited(r, c) ?? raw.rows[r]?.[c] ?? '';
    const save = () => {
        if (!editing) return;
        if (editing.v !== cellValue(editing.r, editing.c)) onOps([{ op: 'edit_cell', sheet, row: editing.r, col: editing.c, value: editing.v }]);
        setEditing(null);
    };

    return (
        <div className="overflow-auto rounded-2xl border border-[rgba(116,119,117,0.22)]" style={{ maxHeight: 'calc(100vh - 330px)', minHeight: 320 }}>
            <table className="min-w-full border-collapse text-[13px]">
                <thead className="sticky top-0 z-10 bg-white">
                    <tr>
                        <th className="sticky left-0 z-20 w-[150px] border-b border-r border-[rgba(116,119,117,0.22)] bg-white px-2 py-2 text-left text-xs font-semibold text-[#5F6368]">Row is…</th>
                        {Array.from({ length: width }, (_, c) => {
                            const cm = map.columns[String(c)] ?? { role: 'ignore' as ColumnRole };
                            const isMoney = MONEY_ROLES.includes(cm.role);
                            return (
                                <th key={c} className="min-w-[130px] border-b border-r border-[rgba(116,119,117,0.22)] px-2 py-2 text-left align-top">
                                    <div className="text-[11px] font-semibold text-[#9AA0A6]">{colLetter(c)}{cm.header ? ` · ${cm.header}` : ''}</div>
                                    <select
                                        aria-label={`Column ${colLetter(c)} is`}
                                        disabled={readOnly}
                                        value={cm.role}
                                        onChange={(e) => onOps([{ op: 'label_column', sheet, col: c, role: e.target.value as ColumnRole }])}
                                        className={`mt-1 w-full rounded-lg border px-1.5 py-1 text-xs ${cm.role === 'ignore' ? 'border-[#E0E0E0] text-[#9AA0A6]' : 'border-[#A8C7FA] bg-[#E8F0FE] font-semibold text-[#041E49]'}`}
                                    >
                                        {COL_ORDER.map((r) => <option key={r} value={r}>{COLUMN_LABEL[r]}</option>)}
                                    </select>
                                    {isMoney && (
                                        <select
                                            aria-label={`Wallet for column ${colLetter(c)}`}
                                            disabled={readOnly}
                                            value={cm.wallet && !cm.wallet.startsWith('?') ? cm.wallet : (cm.wallet ? view.state.wallets[cm.wallet.slice(1).toLowerCase()] ?? '' : '')}
                                            onChange={(e) => onOps([{ op: 'label_column', sheet, col: c, role: cm.role, wallet: e.target.value || null }])}
                                            className="mt-1 w-full rounded-lg border border-[#E0E0E0] px-1.5 py-1 text-xs text-[#444746]"
                                        >
                                            <option value="">{cm.wallet?.startsWith('?') ? `Wallet: “${cm.wallet.slice(1)}”?` : 'Wallet from row / sheet'}</option>
                                            {view.wallets.map((w) => <option key={w.key} value={w.key}>{w.name}</option>)}
                                        </select>
                                    )}
                                    {cm.role === 'period_amount' && cm.period && <div className="mt-1 text-[11px] text-[#5F6368]">{cm.period.start ? `${cm.period.start} → ` : 'at '}{cm.period.end}</div>}
                                </th>
                            );
                        })}
                    </tr>
                </thead>
                <tbody>
                    {raw.rows.slice(0, limit).map((_row, r) => {
                        const role = roles[r] ?? 'data';
                        const st = rowStatus.get(r);
                        const hl = highlight?.row === r;
                        return (
                            <tr key={r} ref={hl ? hlRef : undefined} className={`${ROW_TINT[role] ?? ''} ${hl ? 'outline outline-2 -outline-offset-2 outline-[#0B57D0]' : ''}`}>
                                <td className="sticky left-0 z-[1] border-b border-r border-[rgba(116,119,117,0.15)] bg-inherit px-2 py-1" style={{ background: 'inherit' }}>
                                    <div className="flex items-center gap-1.5 bg-inherit">
                                        <span className="w-7 text-right text-[11px] text-[#9AA0A6]">{r + 1}</span>
                                        <span className={`h-2 w-2 flex-shrink-0 rounded-full ${st ? DOT[st] : 'bg-transparent'}`} title={st} />
                                        <select
                                            aria-label={`Row ${r + 1} is`}
                                            disabled={readOnly}
                                            value={role}
                                            onChange={(e) => onOps([{ op: 'label_row', sheet, row: r, role: e.target.value as RowRole }])}
                                            className="w-full rounded-md border border-transparent bg-transparent px-1 py-0.5 text-[11px] text-[#444746] hover:border-[#C4C7C5]"
                                        >
                                            {ROW_ORDER.map((x) => <option key={x} value={x}>{ROW_LABEL[x]}</option>)}
                                        </select>
                                    </div>
                                </td>
                                {Array.from({ length: width }, (_, c) => {
                                    const v = cellValue(r, c);
                                    const ed = edited(r, c) !== undefined;
                                    const bad = failing.has(`${r}|${c}`) || failing.has(`${r}|`);
                                    const isEditing = editing?.r === r && editing.c === c;
                                    return (
                                        <td
                                            key={c}
                                            onDoubleClick={() => !readOnly && setEditing({ r, c, v })}
                                            title={ed ? `Was “${raw.rows[r]?.[c] ?? ''}” in the file` : undefined}
                                            className={`max-w-[260px] truncate border-b border-r border-[rgba(116,119,117,0.15)] px-2 py-1 ${ed ? 'bg-[#FFF8E1] font-semibold' : ''} ${bad ? 'text-[#B31412]' : ''} ${highlight?.row === r && highlight.col === c ? 'ring-2 ring-inset ring-[#0B57D0]' : ''}`}
                                        >
                                            {isEditing ? (
                                                <input
                                                    autoFocus
                                                    value={editing.v}
                                                    onChange={(e) => setEditing({ ...editing, v: e.target.value })}
                                                    onBlur={save}
                                                    onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(null); }}
                                                    className="w-full rounded border border-[#0B57D0] px-1 py-0.5 text-[13px] outline-none"
                                                />
                                            ) : v}
                                        </td>
                                    );
                                })}
                            </tr>
                        );
                    })}
                </tbody>
            </table>
            {raw.rows.length > limit && (
                <button type="button" onClick={() => setLimit(limit + PAGE)} className="w-full py-3 text-sm font-semibold text-[#0B57D0] hover:bg-[#F8FAFD]">
                    Show more rows ({raw.rows.length - limit} left)
                </button>
            )}
        </div>
    );
};
