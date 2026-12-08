import React, { useRef, useState } from 'react';
import { Check, FileSpreadsheet, Loader2, Undo2, Upload } from 'lucide-react';
import * as XLSX from 'xlsx';
import { onboardingService, type RecordImportResult, type RecordKind } from 'core';
import { trackImportStarted, trackImportCompleted } from '../../../lib/onboardingAnalytics';

/**
 * Bring in customers, products, suppliers or employees from Excel or CSV. The file is read here in the browser; the
 * server previews first (which column is which, what's new, what's already in MoneyWise, what can't be read) and only
 * saves on "Import". Each import can be undone. Works in onboarding and on any page that wants it.
 */

const KINDS: { key: RecordKind; label: string }[] = [
    { key: 'customers', label: 'Customers' },
    { key: 'products', label: 'Products and prices' },
    { key: 'suppliers', label: 'Suppliers' },
    { key: 'employees', label: 'Employees and salaries' },
];

const FIELD_LABELS: Record<RecordKind, Record<string, string>> = {
    customers: { name: 'Name', email: 'Email', phone: 'Phone', notes: 'Notes' },
    products: { name: 'Name', price: 'Price', description: 'Description', category: 'Category' },
    suppliers: { name: 'Name', contact_person: 'Contact person', phone: 'Phone', email: 'Email', address: 'Address', tax_number: 'TPIN' },
    employees: { full_name: 'Full name', first_name: 'First name', last_name: 'Last name', phone: 'Phone', email: 'Email', position: 'Position', department: 'Department', basic_pay: 'Basic pay', id_number: 'NRC / ID', napsa_number: 'NAPSA', zra_tpin: 'TPIN' },
};

async function readRows(file: File): Promise<string[][]> {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array', cellDates: true });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: '' }) as unknown[][];
    return rows.map((r) => r.map((c) => String(c ?? '')));
}

export interface ImportDone { kind: RecordKind; added: number; batchId: string }

export const ImportRecords: React.FC<{
    defaultKind?: RecordKind;
    origin: 'onboarding' | 'page';
    onImported?: (d: ImportDone) => void;
    onUndone?: (batchId: string) => void;
}> = ({ defaultKind = 'customers', origin, onImported, onUndone }) => {
    const [kind, setKind] = useState<RecordKind>(defaultKind);
    const [file, setFile] = useState<File | null>(null);
    const [rows, setRows] = useState<string[][] | null>(null);
    const [preview, setPreview] = useState<RecordImportResult | null>(null);
    const [mapping, setMapping] = useState<Record<string, number> | undefined>(undefined);
    const [busy, setBusy] = useState<'read' | 'preview' | 'save' | 'undo' | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [done, setDone] = useState<{ added: number; batchId: string; undone?: number } | null>(null);
    const fileRef = useRef<HTMLInputElement>(null);

    const run = async (r: string[][], k: RecordKind, m?: Record<string, number>) => {
        setBusy('preview'); setError(null);
        try { setPreview(await onboardingService.importRecords({ kind: k, rows: r, mapping: m })); }
        catch (e: any) { setError(e?.message || 'Could not read that file.'); setPreview(null); }
        setBusy(null);
    };

    const pick = async (f: File) => {
        setFile(f); setDone(null); setMapping(undefined); setPreview(null); setError(null);
        setBusy('read');
        try {
            const r = await readRows(f);
            setRows(r);
            trackImportStarted(kind, f.name.split('.').pop()?.toLowerCase() || 'file', origin);
            await run(r, kind);
        } catch { setError('We couldn’t read that file. Save it as Excel (.xlsx) or CSV and try again.'); setBusy(null); }
    };

    const changeKind = (k: RecordKind) => { setKind(k); setMapping(undefined); setDone(null); if (rows) void run(rows, k); };
    const changeColumn = (field: string, col: number) => {
        const next = { ...(mapping ?? preview?.mapping ?? {}), [field]: col };
        setMapping(next);
        if (rows) void run(rows, kind, next);
    };

    const commit = async () => {
        if (!rows) return;
        setBusy('save'); setError(null);
        try {
            const r = await onboardingService.importRecords({ kind, rows, mapping, commit: true });
            if (r.committed && r.batchId) {
                setDone({ added: r.counts.add, batchId: r.batchId });
                trackImportCompleted(kind, file?.name.split('.').pop()?.toLowerCase() || 'file', r.counts.add, origin);
                onImported?.({ kind, added: r.counts.add, batchId: r.batchId });
            } else setPreview(r);
        } catch (e: any) { setError(e?.message || 'Could not import.'); }
        setBusy(null);
    };

    const undo = async () => {
        if (!done) return;
        setBusy('undo');
        try { const r = await onboardingService.undoImport(done.batchId); setDone({ ...done, undone: r.removed }); onUndone?.(done.batchId); }
        catch (e: any) { setError(e?.message || 'Could not undo.'); }
        setBusy(null);
    };

    const labels = FIELD_LABELS[kind];
    const reset = () => { setFile(null); setRows(null); setPreview(null); setDone(null); setMapping(undefined); };

    return (
        <div className="rounded-[20px] border border-[#ECEDF1] bg-white p-4">
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="What are you importing">
                {KINDS.map((k) => (
                    <button key={k.key} type="button" role="radio" aria-checked={kind === k.key} onClick={() => changeKind(k.key)} disabled={!!busy || !!done}
                        className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${kind === k.key ? 'bg-black text-white' : 'bg-[#F0F1F5] text-gray-700 hover:bg-[#E6E8EE]'}`}>
                        {k.label}
                    </button>
                ))}
            </div>

            {!file && (
                <button type="button" onClick={() => fileRef.current?.click()}
                    onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) void pick(f); }}
                    className="mt-4 flex w-full flex-col items-center gap-2 rounded-2xl border border-dashed border-gray-300 px-4 py-8 text-center hover:border-gray-500">
                    <Upload className="h-6 w-6 text-gray-500" />
                    <span className="text-sm font-semibold text-gray-900">Drop your Excel or CSV file here, or choose one</span>
                    <span className="mw-font-dmsans text-[12px] text-gray-500">Any layout works — we match the columns. Nothing is saved until you press Import.</span>
                </button>
            )}
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = ''; }} />

            {file && (
                <div className="mt-4 flex items-center gap-3">
                    <FileSpreadsheet className="h-5 w-5 text-gray-500" />
                    <p className="min-w-0 flex-1 truncate text-sm font-medium text-gray-900">{file.name}</p>
                    {!done && <button type="button" onClick={reset} className="text-xs font-medium text-gray-500 underline">Choose another</button>}
                </div>
            )}

            {(busy === 'read' || busy === 'preview') && <p className="mt-3 flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Reading your file…</p>}
            {error && <p className="mt-3 text-sm font-medium text-red-600">{error}</p>}

            {preview && !done && busy !== 'read' && (
                <div className="mt-4 space-y-4">
                    {preview.errors.map((e) => <p key={e} className="text-sm font-medium text-red-600">{e}</p>)}
                    <div>
                        <p className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-gray-400">
                            Columns {preview.mappedBy === 'ai' ? '· matched by AI' : preview.mappedBy === 'you' ? '· as you set them' : ''}
                        </p>
                        <div className="grid gap-2 sm:grid-cols-2">
                            {Object.entries(labels).map(([field, label]) => (
                                <label key={field} className="flex items-center justify-between gap-2 rounded-xl bg-[#F7F8FA] px-3 py-2 text-sm">
                                    <span className="text-gray-700">{label}</span>
                                    <select value={(mapping ?? preview.mapping)[field] ?? -1} onChange={(e) => changeColumn(field, Number(e.target.value))}
                                        className="max-w-[60%] truncate rounded-lg border border-[#ECEDF1] bg-white px-2 py-1 text-sm focus:border-black focus:outline-none">
                                        <option value={-1}>— not in file —</option>
                                        {preview.columns.map((c, i) => <option key={i} value={i}>{c || `Column ${i + 1}`}</option>)}
                                    </select>
                                </label>
                            ))}
                        </div>
                    </div>
                    {preview.ok && (
                        <>
                            <div className="grid grid-cols-3 gap-2 text-center">
                                <div className="rounded-xl bg-green-50 p-3"><p className="text-xl font-bold text-green-700">{preview.counts.add}</p><p className="text-[11px] text-green-700">to add</p></div>
                                <div className="rounded-xl bg-[#F7F8FA] p-3"><p className="text-xl font-bold text-gray-900">{preview.counts.duplicates}</p><p className="text-[11px] text-gray-500">already here</p></div>
                                <div className="rounded-xl bg-[#F7F8FA] p-3"><p className="text-xl font-bold text-gray-900">{preview.counts.invalid}</p><p className="text-[11px] text-gray-500">can’t be read</p></div>
                            </div>
                            {preview.sample.length > 0 && (
                                <div className="overflow-x-auto rounded-xl border border-[#F0F1F5]">
                                    <table className="w-full text-left text-[12px]">
                                        <thead className="bg-[#F7F8FA] text-gray-500"><tr>{Object.keys(preview.sample[0]).filter((k) => preview.sample.some((s) => s[k] != null && s[k] !== '')).map((k) => <th key={k} className="px-3 py-2 font-medium">{labels[k] ?? k.replace(/_/g, ' ')}</th>)}</tr></thead>
                                        <tbody>
                                            {preview.sample.map((s, i) => (
                                                <tr key={i} className="border-t border-[#F0F1F5]">
                                                    {Object.keys(preview.sample[0]).filter((k) => preview.sample.some((x) => x[k] != null && x[k] !== '')).map((k) => <td key={k} className="px-3 py-2 text-gray-900">{String(s[k] ?? '')}</td>)}
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                            {preview.warnings.map((w) => <p key={w} className="mw-font-dmsans text-[12px] text-gray-500">{w}</p>)}
                            <button type="button" onClick={commit} disabled={busy !== null || preview.counts.add === 0}
                                className="inline-flex items-center gap-2 rounded-full bg-black px-5 py-2.5 text-sm font-medium text-white disabled:opacity-40">
                                {busy === 'save' && <Loader2 className="h-4 w-4 animate-spin" />} Import {preview.counts.add} {KINDS.find((k) => k.key === kind)!.label.toLowerCase()}
                            </button>
                        </>
                    )}
                </div>
            )}

            {done && (
                <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-green-50 px-4 py-3">
                    <Check className="h-4 w-4 text-green-700" />
                    <p className="flex-1 text-sm font-medium text-green-800">
                        {done.undone !== undefined ? `Undone — removed ${done.undone}.` : `Imported ${done.added} ${KINDS.find((k) => k.key === kind)!.label.toLowerCase()}.`}
                    </p>
                    {done.undone === undefined && (
                        <button type="button" onClick={undo} disabled={busy !== null} className="inline-flex items-center gap-1 text-xs font-medium text-green-800 underline">
                            {busy === 'undo' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Undo2 className="h-3 w-3" />} Undo
                        </button>
                    )}
                    <button type="button" onClick={reset} className="text-xs font-medium text-green-800 underline">Import another file</button>
                </div>
            )}
        </div>
    );
};
