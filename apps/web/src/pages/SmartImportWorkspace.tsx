import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Loader2, Undo2, XCircle } from 'lucide-react';
import { PagePanel } from '../components/ui/PagePanel';
import { Dialog, ErrorNote, PrimaryButton, ProgressBar, TonalButton } from '../components/ui/Dialog';
import { FileGrid } from '../components/smartImport/FileGrid';
import { RecordsList, type Filter } from '../components/smartImport/RecordsList';
import { SidePanel, type SideTab } from '../components/smartImport/SidePanel';
import { KIND_LABEL, kwacha, smartImportService, type CommitResult, type Op, type SessionView, type SheetKind, type SourceRef } from '../components/smartImport/api';

/**
 * Smart Import, step 2: review. "Your file" shows the sheet with our labels; "What we'll record" shows the records the labels
 * produce. The side panel holds what needs an answer, the assistant and the change log. Everything saves as you go; nothing
 * is recorded until Import.
 */

type MainView = 'file' | 'records';

export const SmartImportWorkspace: React.FC = () => {
    const { id = '' } = useParams();
    const navigate = useNavigate();
    const qc = useQueryClient();
    const [view, setView] = useState<SessionView | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [main, setMain] = useState<MainView>('records');
    const [side, setSide] = useState<SideTab>('check');
    const [mobileTab, setMobileTab] = useState<'check' | 'records' | 'file' | 'assistant'>('check');
    const [sheet, setSheet] = useState<string>('');
    const [filter, setFilter] = useState<Filter>('all');
    const [highlight, setHighlight] = useState<{ row: number; col?: number } | null>(null);
    const [confirm, setConfirm] = useState(false);
    const [progress, setProgress] = useState<{ posted: number; total: number } | null>(null);
    const [result, setResult] = useState<CommitResult | null>(null);
    const [toast, setToast] = useState<string | null>(null);

    useEffect(() => {
        let live = true;
        smartImportService.get(id).then((v) => { if (live) { setView(v); setSheet(v.grid.sheets[0]?.name ?? ''); } }).catch((e) => live && setError(e?.message || 'Could not open this import.'));
        return () => { live = false; };
    }, [id]);
    useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 4000); return () => clearTimeout(t); }, [toast]);

    const run = useCallback(async (p: Promise<SessionView>, note?: string) => {
        setBusy(true); setError(null);
        try { const v = await p; setView(v); if (note) setToast(note); return v; }
        catch (e: any) { setError(e?.message || 'That change could not be made.'); return null; }
        finally { setBusy(false); }
    }, []);
    const onOps = useCallback((ops: Op[], opts: { label?: string; chatId?: string } = {}) => { void run(smartImportService.change(id, ops, opts)); }, [id, run]);
    const onShow = useCallback((src: SourceRef) => { setSheet(src.sheet); setMain('file'); setMobileTab('file'); setHighlight({ row: src.row, col: src.col }); }, []);

    const readOnly = view?.session.status === 'IMPORTED';
    const s = view?.normalised.summary;
    const blocking = view?.normalised.issues.filter((i) => i.severity === 'block').length ?? 0;
    const map = view?.state.map.sheets.find((m) => m.sheet === sheet);

    const startImport = async (mode: 'all' | 'ready') => {
        if (!view || !s) return;
        setConfirm(false); setBusy(true); setError(null);
        setProgress({ posted: 0, total: s.ready });
        try {
            let r = await smartImportService.commit(id, mode);
            let posted = r.posted;
            while (!r.done) { setProgress({ posted, total: s.ready }); r = await smartImportService.commit(id, mode, r.batchId); posted += r.posted; }
            setResult({ ...r, posted });
            setView(await smartImportService.get(id));
            void qc.invalidateQueries();
        } catch (e: any) {
            setError(`${e?.message || 'The import stopped.'} What was already imported is kept; press Import again to continue.`);
            setView(await smartImportService.get(id).catch(() => view));
        } finally { setBusy(false); setProgress(null); }
    };

    const effect = useMemo(() => {
        if (!view) return [];
        const ready = view.normalised.records.filter((r) => r.status === 'ready');
        const lines: string[] = [];
        const byWallet = new Map<string, number>();
        for (const r of ready) if (r.type === 'movement') byWallet.set(r.wallet || '', (byWallet.get(r.wallet || '') ?? 0) + 1);
        for (const [w, n] of byWallet) lines.push(`${n} entr${n === 1 ? 'y' : 'ies'} in ${view.wallets.find((x) => x.key === w)?.name ?? (w.startsWith('NEW:') ? `a new wallet “${w.split(':').slice(2).join(':')}”` : w)}`);
        const opening = ready.filter((r) => r.type === 'balance' && r.use === 'opening');
        if (opening.length) lines.push(`Opening balances (${opening.length} accounts) on ${(opening[0] as any).date}`);
        const hist = ready.filter((r) => (r.type === 'balance' && r.use === 'history') || r.type === 'period_total').length;
        if (hist) lines.push(`${hist} earlier figure${hist === 1 ? '' : 's'}, kept beside your books and shown in reports as “From your imported statements”`);
        const j = ready.filter((r) => r.type === 'journal').length; if (j) lines.push(`${j} journal entr${j === 1 ? 'y' : 'ies'}`);
        const p = ready.filter((r) => r.type === 'party').length; if (p) lines.push(`${p} people (customers, suppliers or staff)`);
        const pr = ready.filter((r) => r.type === 'product').length; if (pr) lines.push(`${pr} product${pr === 1 ? '' : 's'}`);
        const newAccts = Object.values(view.state.accounts ?? {}).filter((m) => m.create && !m.accountId).length;
        if (newAccts) lines.push(`${newAccts} new account${newAccts === 1 ? '' : 's'} in your chart`);
        const uncategorised = ready.filter((r) => r.type === 'movement' && !r.accountId && !r.opening).length;
        if (uncategorised) lines.push(`${uncategorised} without a category go into Suspense to classify later`);
        return lines;
    }, [view]);

    if (error && !view) return <PagePanel title="Import" back="/import"><ErrorNote text={error} /></PagePanel>;
    if (!view || !s) return <PagePanel title="Import" back="/import"><div className="flex items-center gap-2 py-20 text-[#5F6368]"><Loader2 className="animate-spin" size={18} /> Opening…</div></PagePanel>;

    if (result?.done) {
        const sum = result.summary ?? {};
        return (
            <PagePanel title="Imported" subtitle={view.session.fileName} back="/import" maxWidth="max-w-[760px]">
                <div className="rounded-[20px] bg-[#E6F4EA] p-6">
                    <CheckCircle2 className="mb-2 text-[#137333]" size={28} />
                    <p className="font-advercase text-2xl font-bold text-[#1F1F1F]">{result.posted} record{result.posted === 1 ? '' : 's'} imported</p>
                    <p className="mt-1 text-sm text-[#444746]">Import {result.batchId}{sum.toCheck ? ` · ${sum.toCheck} still to check, kept in the draft` : ''}</p>
                </div>
                {(sum.moneyIn?.file || sum.moneyOut?.file) ? (
                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                        {(['moneyIn', 'moneyOut'] as const).map((k) => (
                            <div key={k} className="rounded-2xl border border-[rgba(116,119,117,0.22)] p-4 text-sm">
                                <p className="font-semibold">{k === 'moneyIn' ? 'Money in' : 'Money out'} on file {kwacha(sum[k].file)}</p>
                                <p className="text-[#5F6368]">= recorded {kwacha(sum[k].recorded)} + left out {kwacha(sum[k].leftOut)}</p>
                            </div>
                        ))}
                    </div>
                ) : null}
                {(sum.openingNotes ?? []).map((n: string) => <p key={n} className="mt-3 rounded-xl bg-[#FEF7E0] px-4 py-2 text-sm text-[#B06000]">{n}</p>)}
                <div className="mt-6 flex flex-wrap gap-2">
                    {sum.byType?.movement ? <TonalButton onClick={() => navigate('/wallet')}>Open the wallet</TonalButton> : null}
                    {(sum.byType?.balance || sum.byType?.period_total || sum.byType?.journal) ? <TonalButton onClick={() => navigate('/reporting')}>See reports</TonalButton> : null}
                    {sum.toCheck ? <TonalButton onClick={() => setResult(null)}>Finish the rest</TonalButton> : null}
                    <TonalButton onClick={() => navigate('/import')}>Import another file</TonalButton>
                    <button type="button" className="ml-auto inline-flex items-center gap-1 text-sm font-semibold text-[#0B57D0]" onClick={async () => { await smartImportService.undoImport(result.batchId); setResult(null); setView(await smartImportService.get(id)); void qc.invalidateQueries(); setToast('Import undone. The draft is kept.'); }}>
                        <Undo2 size={16} /> Undo this import
                    </button>
                </div>
            </PagePanel>
        );
    }

    const importLabel = s.check ? `Import ${s.ready} ready` : `Import ${s.ready}`;
    const sheetTabs = view.grid.sheets.length > 1 && (
        <div className="mb-3 flex flex-wrap gap-1.5">
            {view.grid.sheets.map((sh) => {
                const m = view.state.map.sheets.find((x) => x.sheet === sh.name);
                return (
                    <button key={sh.name} type="button" onClick={() => setSheet(sh.name)}
                        className={`rounded-full border px-3 py-1 text-xs font-semibold ${sheet === sh.name ? 'border-[#0B57D0] bg-[#E8F0FE] text-[#041E49]' : 'border-[#C4C7C5] text-[#444746]'} ${m && !m.use ? 'opacity-60' : ''}`}>
                        {sh.name} · {m ? KIND_LABEL[m.kind] : ''}
                    </button>
                );
            })}
        </div>
    );
    const sheetBar = map && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-[#444746]">
            <span>This sheet is</span>
            <select aria-label="What this sheet holds" disabled={readOnly} value={map.use ? map.kind : 'ignore'} onChange={(e) => onOps([{ op: 'set_sheet', sheet, patch: e.target.value === 'ignore' ? { use: false, kind: 'ignore' } : { kind: e.target.value as SheetKind, use: true } }])} className="rounded-lg border border-[#C4C7C5] px-2 py-1 font-semibold">
                {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            {map.kind === 'money_movements' && <>
                <span>· Year</span>
                <input aria-label="Year of the dates" disabled={readOnly} type="number" defaultValue={map.year ?? ''} key={`${sheet}-${map.year}`} onBlur={(e) => { const y = +e.target.value; if (y && y !== map.year) onOps([{ op: 'set_sheet', sheet, patch: { year: y } }]); }} className="w-20 rounded-lg border border-[#C4C7C5] px-2 py-1" />
                <span>· Dates are</span>
                <select aria-label="Date order" disabled={readOnly} value={map.dateOrder} onChange={(e) => onOps([{ op: 'set_sheet', sheet, patch: { dateOrder: e.target.value } }])} className="rounded-lg border border-[#C4C7C5] px-2 py-1">
                    <option value="dmy">day/month</option><option value="mdy">month/day</option><option value="ymd">year-month-day</option>
                </select>
            </>}
            {map.kind === 'balances' && <>
                <span>· As at</span>
                <input aria-label="Balances as at" disabled={readOnly} type="date" defaultValue={map.asOf ?? ''} key={`${sheet}-${map.asOf}`} onBlur={(e) => e.target.value && e.target.value !== map.asOf && onOps([{ op: 'set_sheet', sheet, patch: { asOf: e.target.value } }])} className="rounded-lg border border-[#C4C7C5] px-2 py-1" />
            </>}
            <span className="ml-auto text-[#9AA0A6]">Read by {map.by === 'ai' ? 'AI' : map.by === 'you' ? 'you' : 'rules'} · {Math.round(map.confidence * 100)}% sure</span>
        </div>
    );
    const strip = (
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {[
                ['Importing', s.ready, 'text-[#137333]', 'ready'], ['To check', s.check, 'text-[#B06000]', 'check'], ['Left out', s.leftOut + s.duplicates + s.alreadyRecorded, 'text-[#5F6368]', 'out'],
                ...(s.imported ? [['Imported', s.imported, 'text-[#0B57D0]', 'all']] : []),
            ].map(([l, n, tone, f]) => (
                <button key={l as string} type="button" onClick={() => { setFilter(f as Filter); setMain('records'); setMobileTab('records'); }} className="rounded-2xl bg-[#F8FAFD] px-3 py-2 text-left hover:bg-[#E9EEF6]">
                    <p className="text-xs text-[#5F6368]">{l}</p><p className={`text-xl font-bold ${tone}`}>{n as number}</p>
                </button>
            ))}
            {(s.moneyIn.file > 0 || s.moneyOut.file > 0) && (
                <div className="col-span-2 rounded-2xl bg-[#F8FAFD] px-3 py-2 text-xs text-[#444746]">
                    <p>In {kwacha(s.moneyIn.file)} = recorded {kwacha(s.moneyIn.recorded)} + left out {kwacha(s.moneyIn.leftOut)}</p>
                    <p>Out {kwacha(s.moneyOut.file)} = recorded {kwacha(s.moneyOut.recorded)} + left out {kwacha(s.moneyOut.leftOut)}</p>
                </div>
            )}
        </div>
    );
    const sidePanel = (
        <SidePanel view={view} tab={side} setTab={setSide} onOps={onOps} onShow={onShow} busy={busy} readOnly={readOnly}
            onUndo={(logId) => { void run(smartImportService.undo(id, logId)).then((v) => v?.undone && setToast(v.undone > 1 ? `Undid that and ${v.undone - 1} later change${v.undone > 2 ? 's' : ''}` : 'Undone')); }}
            onChat={async (m) => { await run(smartImportService.chat(id, m)); }}
            onDismiss={(c) => { void run(smartImportService.dismiss(id, c)); }} />
    );

    return (
        <PagePanel
            title={view.session.fileName}
            subtitle={`${readOnly ? 'Imported' : view.session.status === 'PARTIAL' ? 'Partly imported' : 'Draft, saved as you go'}${s.from ? ` · ${s.from} to ${s.to}` : ''}`}
            back="/import"
            actions={!readOnly && (
                <>
                    {busy && <Loader2 className="animate-spin text-[#5F6368]" size={18} aria-label="Saving" />}
                    <PrimaryButton disabled={!s.ready || busy} onClick={() => setConfirm(true)}>{importLabel}</PrimaryButton>
                </>
            )}
        >
            <ErrorNote text={error} />
            {view.importedBefore && <p className="mb-3 rounded-xl bg-[#FEF7E0] px-4 py-2 text-sm text-[#B06000]">You imported this same file on {new Date(view.importedBefore.at).toLocaleDateString()}. Rows already imported are marked as duplicates.</p>}
            {progress && <div className="mb-4"><p className="mb-1 text-sm text-[#444746]">Importing… {progress.posted} of {progress.total}</p><ProgressBar value={progress.total ? progress.posted / progress.total : 0} /></div>}
            {strip}

            {/* Phone: one thing at a time, starting with the questions. */}
            <div className="md:hidden">
                <div className="mb-3 flex gap-1">
                    {(['check', 'records', 'file', 'assistant'] as const).map((t) => (
                        <button key={t} type="button" onClick={() => { setMobileTab(t); if (t === 'check' || t === 'assistant') setSide(t); }} className={`h-9 flex-1 rounded-full text-xs font-semibold ${mobileTab === t ? 'bg-[#D3E3FD] text-[#041E49]' : 'text-[#444746]'}`}>
                            {{ check: 'To check', records: 'Records', file: 'File', assistant: 'Assistant' }[t]}
                        </button>
                    ))}
                </div>
                {(mobileTab === 'check' || mobileTab === 'assistant') && sidePanel}
                {mobileTab === 'records' && <RecordsList view={view} onOps={onOps} onShow={onShow} readOnly={readOnly} filter={filter} setFilter={setFilter} />}
                {mobileTab === 'file' && <>{sheetTabs}{sheetBar}<FileGrid view={view} sheet={sheet} onOps={onOps} highlight={highlight} readOnly={readOnly} /></>}
            </div>

            <div className="hidden gap-4 md:grid md:grid-cols-[minmax(0,1fr)_340px]">
                <section className="min-w-0">
                    <div className="mb-3 inline-flex rounded-full bg-[#F1F3F4] p-1">
                        {(['records', 'file'] as MainView[]).map((v) => (
                            <button key={v} type="button" onClick={() => setMain(v)} className={`h-8 rounded-full px-4 text-sm font-semibold ${main === v ? 'bg-white text-[#1F1F1F] shadow-sm' : 'text-[#5F6368]'}`}>{v === 'records' ? 'What we’ll record' : 'Your file'}</button>
                        ))}
                    </div>
                    {main === 'file' ? <>{sheetTabs}{sheetBar}<FileGrid view={view} sheet={sheet} onOps={onOps} highlight={highlight} readOnly={readOnly} /></>
                        : <RecordsList view={view} onOps={onOps} onShow={onShow} readOnly={readOnly} filter={filter} setFilter={setFilter} />}
                </section>
                {sidePanel}
            </div>

            <Dialog open={confirm} title={s.check ? `Import ${s.ready} ready, keep the rest?` : `Import ${s.ready} records?`} onClose={() => setConfirm(false)} size="lg">
                <p className="mb-2 text-sm font-semibold text-[#1F1F1F]">What happens</p>
                <ul className="mb-4 list-disc space-y-1 pl-5 text-sm text-[#444746]">{effect.map((l) => <li key={l}>{l}</li>)}</ul>
                {view.normalised.checks.length > 0 && <>
                    <p className="mb-2 text-sm font-semibold text-[#1F1F1F]">Checks</p>
                    <ul className="mb-4 space-y-1 text-sm">
                        {view.normalised.checks.slice(0, 12).map((c) => (
                            <li key={c.id} className="flex gap-2">{c.ok ? <CheckCircle2 size={16} className="mt-0.5 flex-shrink-0 text-[#137333]" /> : <XCircle size={16} className="mt-0.5 flex-shrink-0 text-[#B06000]" />}<span><b>{c.label}</b> — {c.detail}</span></li>
                        ))}
                    </ul>
                </>}
                {(s.moneyIn.file > 0 || s.moneyOut.file > 0) && (
                    <div className="mb-4 rounded-2xl bg-white p-3 text-sm text-[#444746]">
                        <p>Money in on file <b>{kwacha(s.moneyIn.file)}</b> = recorded {kwacha(s.moneyIn.recorded)} + left out {kwacha(s.moneyIn.leftOut)}</p>
                        <p>Money out on file <b>{kwacha(s.moneyOut.file)}</b> = recorded {kwacha(s.moneyOut.recorded)} + left out {kwacha(s.moneyOut.leftOut)}</p>
                    </div>
                )}
                {s.check > 0 && <p className="mb-4 rounded-xl bg-[#FEF7E0] px-4 py-2 text-sm text-[#B06000]">{s.check} record{s.check === 1 ? '' : 's'} still to check stay in this draft{blocking ? ` (${blocking} question${blocking === 1 ? '' : 's'} open)` : ''}. Whole entries and whole periods only: nothing is imported half-way.</p>}
                <p className="mb-4 text-xs text-[#5F6368]">You can undo the whole import afterwards from Import data.</p>
                <div className="flex flex-wrap justify-end gap-2">
                    <TonalButton onClick={() => setConfirm(false)}>Keep reviewing</TonalButton>
                    <PrimaryButton onClick={() => startImport(s.check ? 'ready' : 'all')}>{s.check ? `Import ${s.ready} ready, keep the rest` : `Import ${s.ready} records`}</PrimaryButton>
                </div>
            </Dialog>
            {toast && <div role="status" className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-[#1F1F1F] px-5 py-3 text-sm text-white shadow-lg">{toast}</div>}
            <p className="mt-6 text-xs text-[#9AA0A6]">Rows you don’t import stay in this draft. <Link to="/import" className="text-[#0B57D0]">All imports</Link></p>
        </PagePanel>
    );
};
