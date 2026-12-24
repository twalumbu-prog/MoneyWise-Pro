import React, { useCallback, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileSpreadsheet, FileText, Image as ImageIcon, Loader2, Undo2, UploadCloud } from 'lucide-react';
import { PagePanel } from '../components/ui/PagePanel';
import { ErrorNote, TonalButton, Dialog, PrimaryButton, fieldClass, labelClass } from '../components/ui/Dialog';
import { readWorkbook } from '../components/smartImport/readWorkbook';
import { shrinkPhoto } from '../components/smartImport/shrinkPhoto';
import { smartImportService, kwacha } from '../components/smartImport/api';

/**
 * Smart Import, step 1: drop any file (Excel, CSV, Word, PDF or a photo). Spreadsheets are read into cells here in the browser;
 * Word files, PDFs and photos are sent and read on the server (photos are made smaller first). The file then opens in the review workspace.
 */

const ENTRY_HINT: Record<string, string> = {
    wallet: 'A bank or mobile money statement, or a cash book',
    coa: 'A chart of accounts, trial balance or balance sheet',
    crm: 'A list of customers',
    products: 'A product or price list',
    onboarding: 'Anything from your old books',
};

const readSpreadsheet = async (file: File, ext: string) => readWorkbook(await file.arrayBuffer(), ext);

const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const toBase64 = (file: Blob) => new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1] || '');
    r.onerror = () => rej(new Error('Could not read the file'));
    r.readAsDataURL(file);
});

export const SmartImport: React.FC = () => {
    const navigate = useNavigate();
    const qc = useQueryClient();
    const [params] = useSearchParams();
    const from = params.get('from');
    const defaultWallet = params.get('wallet');
    const inputRef = useRef<HTMLInputElement>(null);
    const [hint, setHint] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [drag, setDrag] = useState(false);
    const [undoing, setUndoing] = useState<string | null>(null);
    const [confirmUndo, setConfirmUndo] = useState<{ id: string; name: string } | null>(null);
    const past = useQuery({ queryKey: ['smart-import-list'], queryFn: smartImportService.list });

    const start = useCallback(async (file: File) => {
        setError(null);
        const ext = (file.name.split('.').pop() || '').toLowerCase();
        try {
            if (['xlsx', 'xls', 'xlsm', 'xlsb', 'csv', 'tsv', 'ods', 'txt'].includes(ext)) {
                setBusy(`Reading ${file.name}…`);
                const sheets = await readSpreadsheet(file, ext);
                if (!sheets.length) throw new Error('That file has no data in it.');
                setBusy('Labelling rows and columns…');
                const v = await smartImportService.create({ fileName: file.name, fileType: ['csv', 'tsv', 'txt'].includes(ext) ? 'csv' : 'xlsx', sheets, hint: hint || null, entryPoint: from, defaultWallet });
                navigate(`/import/${v.session.id}`);
            } else if (ext === 'pdf' || ext === 'docx' || /^image\//.test(file.type)) {
                const photo = ext !== 'pdf' && ext !== 'docx';
                setBusy(`Reading ${file.name}…${photo || ext === 'pdf' ? ' scans and photos can take a minute' : ''}`);
                const send = photo ? await shrinkPhoto(file) : file;
                if (send.size > 4.2 * 1024 * 1024) throw new Error(photo ? 'That photo is too large. Take it again at a lower quality, or crop it to the page.' : 'That file is over 4 MB. Split it into fewer pages, or download the statement as Excel or CSV instead.');
                const base64 = await toBase64(send);
                const v = await smartImportService.create({ fileName: file.name, fileType: photo ? 'image' : ext, base64, mime: ext === 'pdf' ? 'application/pdf' : ext === 'docx' ? WORD : send.type || 'image/jpeg', hint: hint || null, entryPoint: from, defaultWallet });
                navigate(`/import/${v.session.id}`);
            } else if (ext === 'doc') throw new Error('That is an old Word file. Open it in Word, choose Save As and pick .docx, then try again.');
            else throw new Error('Use an Excel, CSV, Word or PDF file, or a photo of the page.');
        } catch (e: any) {
            setError(e?.message || 'Could not read that file.');
        } finally { setBusy(null); }
    }, [hint, from, navigate]);

    const undo = async (batchId: string) => {
        setUndoing(batchId); setError(null);
        try { await smartImportService.undoImport(batchId); await qc.invalidateQueries({ queryKey: ['smart-import-list'] }); }
        catch (e: any) { setError(e?.message || 'Could not undo that import.'); }
        finally { setUndoing(null); setConfirmUndo(null); }
    };

    const sessions = past.data?.sessions ?? [];
    const batches = past.data?.batches ?? [];
    return (
        <PagePanel title="Import data" subtitle="Bring in your old records from any file" back={from === 'wallet' ? '/wallet' : true} maxWidth="max-w-[960px]">
            <ErrorNote text={error} />
            <div
                onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f && !busy) void start(f); }}
                className={`flex flex-col items-center justify-center rounded-[20px] border-2 border-dashed px-6 py-12 text-center transition ${drag ? 'border-[#0B57D0] bg-[#E8F0FE]' : 'border-[#C4C7C5] bg-[#F8FAFD]'}`}
            >
                {busy ? (
                    <>
                        <Loader2 className="mb-3 animate-spin text-[#0B57D0]" size={32} />
                        <p className="font-semibold text-[#1F1F1F]">{busy}</p>
                        <p className="mt-1 text-sm text-[#5F6368]">Nothing is recorded until you review it and press Import.</p>
                    </>
                ) : (
                    <>
                        <UploadCloud className="mb-3 text-[#0B57D0]" size={36} />
                        <p className="font-advercase text-xl font-bold text-[#1F1F1F]">Drop a file here</p>
                        <p className="mt-1 max-w-md text-sm text-[#5F6368]">{from && ENTRY_HINT[from] ? ENTRY_HINT[from] : 'A cash book, bank or mobile money statement, balance sheet, profit and loss, journal, customer or product list'} — in any layout.</p>
                        <div className="mt-4 flex flex-wrap justify-center gap-2 text-xs text-[#5F6368]">
                            <span className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1"><FileSpreadsheet size={14} /> Excel / CSV</span>
                            <span className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1"><FileText size={14} /> PDF / Word</span>
                            <span className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1"><ImageIcon size={14} /> Photo of a page</span>
                        </div>
                        <PrimaryButton className="mt-6" onClick={() => inputRef.current?.click()}>Choose a file</PrimaryButton>
                    </>
                )}
                <input ref={inputRef} type="file" className="hidden" accept=".xlsx,.xls,.xlsm,.xlsb,.csv,.tsv,.ods,.txt,.docx,.doc,.pdf,image/*"
                    onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void start(f); }} />
            </div>
            <div className="mt-4">
                <label className={labelClass} htmlFor="si-hint">Anything we should know? (optional)</label>
                <input id="si-hint" className={fieldClass} value={hint} onChange={(e) => setHint(e.target.value)} maxLength={300} placeholder="e.g. “My shop’s cash book for 2025. The Mobile column is Airtel.”" disabled={!!busy} />
            </div>

            <h2 className="mb-3 mt-10 text-base font-bold text-[#1F1F1F]">Your imports</h2>
            {past.isPending ? <p className="text-sm text-[#5F6368]">Loading…</p> : !sessions.length ? (
                <p className="rounded-2xl bg-[#F8FAFD] px-4 py-6 text-center text-sm text-[#5F6368]">Nothing imported yet.</p>
            ) : (
                <ul className="divide-y divide-[rgba(116,119,117,0.22)] rounded-2xl border border-[rgba(116,119,117,0.22)]">
                    {sessions.map((s) => {
                        const runs = batches.filter((b) => b.session_id === s.id);
                        return (
                            <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => navigate(`/import/${s.id}`)}>
                                    <p className="truncate text-sm font-semibold text-[#1F1F1F]">{s.file_name}</p>
                                    <p className="text-xs text-[#5F6368]">
                                        {s.status === 'DRAFT' ? 'Draft — not imported yet' : s.status === 'PARTIAL' ? 'Partly imported — the rest is waiting' : 'Imported'} · {new Date(s.updated_at).toLocaleDateString()}
                                    </p>
                                    {runs.map((b) => (
                                        <p key={b.id} className={`text-xs ${b.undone_at ? 'text-[#9AA0A6] line-through' : 'text-[#5F6368]'}`}>
                                            {b.id}: {b.summary?.posted ?? 0} records{b.summary?.moneyIn ? ` · in ${kwacha(b.summary.moneyIn.recorded)} · out ${kwacha(b.summary.moneyOut.recorded)}` : ''}{b.undone_at ? ' · undone' : ''}
                                        </p>
                                    ))}
                                </button>
                                {runs.filter((b) => !b.undone_at && b.summary?.posted !== undefined).map((b) => (
                                    <TonalButton key={b.id} onClick={() => setConfirmUndo({ id: b.id, name: s.file_name })} disabled={undoing === b.id}><Undo2 size={16} /> Undo</TonalButton>
                                ))}
                            </li>
                        );
                    })}
                </ul>
            )}
            <Dialog open={!!confirmUndo} title="Undo this import?" onClose={() => setConfirmUndo(null)}>
                <p className="text-sm text-[#444746]">Everything imported from <b>{confirmUndo?.name}</b> in {confirmUndo?.id} is removed: wallet entries, journals, earlier figures, people and products, and any accounts or wallets it created that nothing else uses. Wallet balances are recalculated. The draft stays, so you can import it again.</p>
                <div className="mt-6 flex justify-end gap-2">
                    <TonalButton onClick={() => setConfirmUndo(null)}>Keep it</TonalButton>
                    <PrimaryButton busy={!!undoing} onClick={() => confirmUndo && undo(confirmUndo.id)}>Undo import</PrimaryButton>
                </div>
            </Dialog>
        </PagePanel>
    );
};
