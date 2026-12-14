import { Fragment, useState } from 'react';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { TrendChart } from './TrendChart';
import { PersonProfile } from './PersonProfile';

// Mirrors the API's adminMetrics.service types.
export type Tone = 'good' | 'info' | 'warn' | 'bad' | 'muted';
export type Cell = string | number | null | { text: string; tone: Tone } | { strip: string } | { text: string; sub: string };
export interface Kpi { label: string; value: string | number; detail?: string; tone?: Tone }
export interface Chart { title: string; type: 'line' | 'bar'; labels: string[]; values: number[] }
export interface Profile {
    contact: string;
    signals: { label: string; ok: boolean }[];
    blockers: string[];
    nudge: string;
    groups: { title: string; items: { label: string; value: string; tone?: Tone }[] }[];
    features: { label: string; value: number }[];
}
export interface Section {
    profiles?: Profile[];
    kpis?: Kpi[];
    charts?: Chart[];
    id: string;
    title: string;
    note?: string;
    columns: string[];
    rows: Cell[][];
    heat?: boolean;
    empty?: string;
}
export interface Metrics {
    scope: 'business' | 'personal';
    generatedAt: string;
    warnings: string[];
    kpis: { label: string; value: string | number; tone?: Tone }[];
    sections: Section[];
}

export const TONE: Record<Tone, string> = {
    good: 'text-emerald-700', info: 'text-brand-blue', warn: 'text-amber-600', bad: 'text-rose-600', muted: 'text-slate-400',
};
/** Long lists that start folded away. */
const COLLAPSED = new Set(['features-daily', 'sources-daily', 'unused', 'excluded', 'pages', 'onboarding-people']);
const PAGE = 15;

const cellText = (c: Cell): string => (c === null ? '' : typeof c !== 'object' ? String(c) : 'strip' in c ? '' : 'sub' in c ? `${c.text} ${c.sub}` : c.text);

function CellView({ cell }: { cell: Cell }) {
    if (cell === null || typeof cell !== 'object') return <>{cell}</>;
    if ('strip' in cell) {
        return (
            <span className="inline-flex gap-px" title={`${cell.strip.split('#').length - 1} of ${cell.strip.length} days`}>
                {[...cell.strip].map((c, i) => <span key={i} className={`h-3.5 w-1.5 rounded-sm ${c === '#' ? 'bg-brand-green' : 'bg-slate-200'}`} />)}
            </span>
        );
    }
    if ('sub' in cell) {
        return (
            <>
                <span className="font-medium text-brand-navy">{cell.text}</span>
                <span className="block text-xs text-slate-400">{cell.sub}</span>
            </>
        );
    }
    return <span className={`font-semibold ${TONE[cell.tone]}`}>{cell.text}</span>;
}

function SectionCard({ section }: { section: Section }) {
    const [open, setOpen] = useState(!COLLAPSED.has(section.id));
    const [all, setAll] = useState(false);
    const [query, setQuery] = useState('');
    // Which person is open, by name and company so it survives the minute-by-minute refresh.
    const [person, setPerson] = useState<string | null>(null);

    const matches = query ? section.rows.filter((r) => r.map(cellText).join(' ').toLowerCase().includes(query.toLowerCase())) : section.rows;
    const rows = all || query ? matches : matches.slice(0, PAGE);
    // The total column of a day grid would wash out the days, so it is left out of the shading.
    const days = (r: Cell[]) => r.slice(1, section.columns[section.columns.length - 1] === '14d' ? -1 : undefined);
    const max = section.heat ? Math.max(1, ...section.rows.flatMap(days).map((c) => (typeof c === 'number' ? c : 0))) : 1;

    return (
        <section className="rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                <button onClick={() => setOpen((v) => !v)} className="flex items-center gap-1.5 text-left text-sm font-semibold text-brand-navy" aria-expanded={open}>
                    {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    {section.title}
                </button>
                {open && section.rows.length > PAGE && (
                    <label className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2 py-1">
                        <Search className="h-3.5 w-3.5 text-slate-400" />
                        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter" aria-label={`Filter ${section.title}`} className="w-40 text-sm outline-none" />
                    </label>
                )}
            </div>
            {open && (
                <div className="border-t border-slate-100 px-5 pb-4">
                    {!!section.kpis?.length && (
                        <div className="grid grid-cols-2 gap-2 pt-3 sm:grid-cols-3 lg:grid-cols-6">
                            {section.kpis.map((k) => (
                                <div key={k.label} className="rounded-lg bg-brand-gray px-3 py-2">
                                    <div className={`text-xl font-bold ${k.tone ? TONE[k.tone] : 'text-brand-navy'}`}>{k.value}</div>
                                    <div className="text-xs text-slate-600">{k.label}</div>
                                    {k.detail && <div className="text-[11px] text-slate-400">{k.detail}</div>}
                                </div>
                            ))}
                        </div>
                    )}
                    {!!section.charts?.length && (
                        <div className="grid gap-3 pt-3 md:grid-cols-2">
                            {section.charts.map((c) => <TrendChart key={c.title} chart={c} />)}
                        </div>
                    )}
                    {section.note && <p className="pt-2 text-xs text-slate-400">{section.note}</p>}
                    {rows.length === 0 ? (
                        <p className="pt-3 text-sm text-slate-400">{query ? 'Nothing matches.' : section.empty || 'No data yet.'}</p>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="mt-2 w-full text-sm tabular-nums">
                                <thead>
                                    <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                                        {section.columns.map((c, i) => <th key={i} className={`py-2 pr-3 font-medium ${section.heat && i ? 'text-center' : ''}`}>{c}</th>)}
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map((row, i) => {
                                        const profile = section.profiles?.[section.rows.indexOf(row)];
                                        const id = profile ? `${cellText(row[0])}|${profile.contact}` : '';
                                        const expanded = !!profile && person === id;
                                        return (
                                        <Fragment key={profile ? id : i}>
                                        <tr
                                            className={`border-b border-slate-50 align-top hover:bg-slate-50 ${profile ? 'cursor-pointer' : ''}`}
                                            onClick={profile ? () => setPerson(expanded ? null : id) : undefined}
                                        >
                                            {row.map((cell, j) => {
                                                const shade = section.heat && j && typeof cell === 'number' && cell && !(section.columns[j] === '14d') ? 0.12 + 0.6 * (cell / max) : 0;
                                                return (
                                                    <td
                                                        key={j}
                                                        className={`py-1.5 pr-3 ${section.heat && j ? 'text-center' : ''}`}
                                                        style={shade ? { backgroundColor: `rgba(3, 212, 124, ${shade})` } : undefined}
                                                    >
                                                        {profile && j === 0 ? (
                                                            <button className="flex items-start gap-1.5 text-left" aria-expanded={expanded}>
                                                                {expanded ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0" /> : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0" />}
                                                                <span><CellView cell={cell} /></span>
                                                            </button>
                                                        ) : section.heat && cell === 0 ? '' : <CellView cell={cell} />}
                                                    </td>
                                                );
                                            })}
                                        </tr>
                                        {expanded && (
                                            <tr>
                                                <td colSpan={row.length} className="py-2"><PersonProfile profile={profile} /></td>
                                            </tr>
                                        )}
                                        </Fragment>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                    {!query && matches.length > PAGE && (
                        <button onClick={() => setAll((v) => !v)} className="pt-2 text-sm font-medium text-brand-blue">
                            {all ? 'Show fewer' : `Show all ${matches.length}`}
                        </button>
                    )}
                </div>
            )}
        </section>
    );
}

export function MetricsView({ data }: { data: Metrics }) {
    return (
        <div className="space-y-4">
            {data.warnings.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700">
                    {data.warnings.map((w) => <p key={w}>{w}</p>)}
                </div>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
                {data.kpis.map((k) => (
                    <div key={k.label} className="rounded-xl border border-slate-200 bg-white px-4 py-3">
                        <div className={`text-2xl font-bold tabular-nums ${k.tone ? TONE[k.tone] : 'text-brand-navy'}`}>{k.value}</div>
                        <div className="text-xs text-slate-500">{k.label}</div>
                    </div>
                ))}
            </div>
            {data.sections.map((s) => <SectionCard key={`${data.scope}-${s.id}`} section={s} />)}
        </div>
    );
}
