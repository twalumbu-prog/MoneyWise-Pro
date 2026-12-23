import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, FileSpreadsheet } from 'lucide-react';
import { apiJson } from 'core';
import { kwacha } from './api';

/**
 * Earlier years brought in by Smart Import (balance sheets and profit and loss totals). They sit beside the books, never in
 * them, and are always marked "From your imported statements". Where the books also cover a period, each line shows the books'
 * figure next to it as a check.
 */

export interface FigureGroup {
    kind: 'BALANCE' | 'PERIOD_TOTAL'; start: string | null; end: string;
    lines: { account: string; accountId: string | null; type: string; amount: number; books: number | null }[];
    totals: { income?: number; expense?: number; netProfit?: number; assets?: number; liabilities?: number; equity?: number; netWorth?: number };
    check: { lines: number; differences: number } | null;
}

export function useHistoricalFigures(enabled = true) {
    return useQuery({ queryKey: ['historical-figures'], enabled, staleTime: 5 * 60_000, retry: false, queryFn: () => apiJson<FigureGroup[]>('/smart-import/figures/summary') });
}

const label = (g: FigureGroup) => {
    if (g.kind === 'BALANCE') return `At ${new Date(g.end).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`;
    const s = g.start ? new Date(g.start) : null, e = new Date(g.end);
    if (s && s.getMonth() === 0 && s.getDate() === 1 && e.getMonth() === 11 && e.getDate() === 31 && s.getFullYear() === e.getFullYear()) return `Year ${e.getFullYear()}`;
    return `${g.start} to ${g.end}`;
};

export const ImportedMarker: React.FC = () => (
    <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF7E0] px-2 py-0.5 text-[11px] font-semibold text-[#B06000]"><FileSpreadsheet size={11} /> From your imported statements</span>
);

export const HistoricalFiguresPanel: React.FC<{ mode: 'pl' | 'balance' | 'all' }> = ({ mode }) => {
    const { data } = useHistoricalFigures();
    const [open, setOpen] = useState(false);
    const [detail, setDetail] = useState<string | null>(null);
    const groups = (data ?? []).filter((g) => mode === 'all' || (mode === 'pl' ? g.kind === 'PERIOD_TOTAL' : g.kind === 'BALANCE'));
    if (!groups.length) return null;
    return (
        <div className="rounded-xl border border-[#FDE293] bg-[#FFFBEB]">
            <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-4 py-3 text-left">
                {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                <span className="text-sm font-semibold text-[#1F1F1F]">Earlier years</span>
                <span className="text-xs text-[#5F6368]">{groups.map(label).join(' · ')}</span>
                <span className="ml-auto"><ImportedMarker /></span>
            </button>
            {open && (
                <div className="overflow-x-auto px-4 pb-4">
                    <table className="min-w-full text-sm">
                        <thead><tr className="text-left text-xs text-[#5F6368]"><th className="py-1 pr-4">Period</th>{mode !== 'balance' && <><th className="py-1 pr-4 text-right">Income</th><th className="py-1 pr-4 text-right">Expenses</th><th className="py-1 pr-4 text-right">Net profit</th></>}{mode !== 'pl' && <><th className="py-1 pr-4 text-right">Assets</th><th className="py-1 pr-4 text-right">Liabilities</th><th className="py-1 pr-4 text-right">Net worth</th></>}<th /></tr></thead>
                        <tbody>
                            {groups.map((g) => {
                                const k = `${g.kind}${g.start}${g.end}`;
                                const t = g.totals;
                                const cell = (v?: number) => <td className="py-1.5 pr-4 text-right">{v === undefined ? '' : `${v < 0 ? '−' : ''}${kwacha(v)}`}</td>;
                                return (
                                    <React.Fragment key={k}>
                                        <tr className="border-t border-[#FDE293]">
                                            <td className="py-1.5 pr-4 font-medium">{label(g)}{g.check && <span className={`ml-2 text-xs ${g.check.differences ? 'text-[#B06000]' : 'text-[#137333]'}`}>{g.check.differences ? `${g.check.differences} differ from your books` : 'matches your books'}</span>}</td>
                                            {mode !== 'balance' && <>{cell(t.income)}{cell(t.expense)}{cell(t.netProfit)}</>}
                                            {mode !== 'pl' && <>{cell(t.assets)}{cell(t.liabilities)}{cell(t.netWorth)}</>}
                                            <td><button type="button" className="text-xs font-semibold text-[#0B57D0]" onClick={() => setDetail(detail === k ? null : k)}>{detail === k ? 'Hide' : 'Lines'}</button></td>
                                        </tr>
                                        {detail === k && g.lines.map((l, i) => (
                                            <tr key={i} className="text-xs text-[#444746]">
                                                <td className="py-0.5 pl-4 pr-4">{l.account} <span className="text-[#9AA0A6]">{l.type.toLowerCase()}</span></td>
                                                <td colSpan={mode === 'all' ? 6 : 3} className="py-0.5 pr-4 text-right">{kwacha(l.amount)}{l.books !== null && <span className={Math.abs(l.books - l.amount) < 0.01 ? ' text-[#137333]' : ' text-[#B06000]'}> · books {kwacha(l.books)}</span>}</td>
                                                <td />
                                            </tr>
                                        ))}
                                    </React.Fragment>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
};

/** Year-end net worth before the books start, for Grow. */
export const EarlierNetWorth: React.FC = () => {
    const { data } = useHistoricalFigures();
    const points = (data ?? []).filter((g) => g.kind === 'BALANCE' && g.totals.netWorth !== undefined);
    if (!points.length) return null;
    return (
        <div className="mt-4 rounded-2xl border border-[#FDE293] bg-[#FFFBEB] p-4">
            <div className="mb-2 flex items-center justify-between gap-2"><p className="text-sm font-semibold text-[#1F1F1F]">Net worth in earlier years</p><ImportedMarker /></div>
            <div className="flex flex-wrap gap-3">
                {points.map((g, i) => {
                    const prev = i ? points[i - 1].totals.netWorth! : null;
                    const nw = g.totals.netWorth!;
                    return (
                        <div key={g.end} className="rounded-xl bg-white px-3 py-2">
                            <p className="text-xs text-[#5F6368]">{new Date(g.end).getFullYear()} · {new Date(g.end).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</p>
                            <p className="font-bold text-[#1F1F1F]">{nw < 0 ? '−' : ''}{kwacha(nw)}</p>
                            {prev !== null && <p className={`text-xs ${nw >= prev ? 'text-[#137333]' : 'text-[#B31412]'}`}>{nw >= prev ? '+' : '−'}{kwacha(nw - prev)}</p>}
                        </div>
                    );
                })}
            </div>
        </div>
    );
};
