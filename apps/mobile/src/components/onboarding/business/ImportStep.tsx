import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as WebBrowser from 'expo-web-browser';
import { File } from 'expo-file-system';
import { useRouter } from 'expo-router';
import * as XLSX from 'xlsx';
import { FileSpreadsheet, Upload } from 'lucide-react-native';
import { onboardingService, type BusinessAnswers, type RecordImportResult, type RecordKind } from 'core';
import { colors, radius } from '../../../theme/tokens';
import { WEB_ORIGIN } from '../../../platform/constants';
import { SheetModal } from '../../SheetModal';
import { BizShell, Card, Pill, text, type Shell } from './ui';
import { trackImportCompleted, trackImportStarted } from './analytics';

const KINDS: { key: RecordKind; label: string }[] = [
    { key: 'customers', label: 'Customers' },
    { key: 'products', label: 'Products and prices' },
    { key: 'suppliers', label: 'Suppliers' },
    { key: 'employees', label: 'Employees and salaries' },
];

const FIELDS: Record<RecordKind, Record<string, string>> = {
    customers: { name: 'Name', email: 'Email', phone: 'Phone', notes: 'Notes' },
    products: { name: 'Name', price: 'Price', description: 'Description', category: 'Category' },
    suppliers: { name: 'Name', contact_person: 'Contact person', phone: 'Phone', email: 'Email', address: 'Address', tax_number: 'TPIN' },
    employees: { full_name: 'Full name', first_name: 'First name', last_name: 'Last name', phone: 'Phone', email: 'Email', position: 'Position', department: 'Department', basic_pay: 'Basic pay', id_number: 'NRC / ID', napsa_number: 'NAPSA', zra_tpin: 'TPIN' },
};

async function readRows(uri: string): Promise<string[][]> {
    const bytes = await new File(uri).bytes();
    const wb = XLSX.read(bytes, { type: 'array', cellDates: true });
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' }) as unknown[][];
    return rows.map((r) => r.map((c) => String(c ?? '')));
}

/** Excel or CSV from the phone: the server previews first and only saves on "Import". Each import can be undone. */
function ImportRecords({ defaultKind, onImported, onUndone }: { defaultKind: RecordKind; onImported: (kind: RecordKind, added: number) => void; onUndone: () => void }) {
    const [kind, setKind] = useState<RecordKind>(defaultKind);
    const [file, setFile] = useState<string | null>(null);
    const [rows, setRows] = useState<string[][] | null>(null);
    const [preview, setPreview] = useState<RecordImportResult | null>(null);
    const [mapping, setMapping] = useState<Record<string, number> | undefined>();
    const [busy, setBusy] = useState<'read' | 'save' | 'undo' | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [done, setDone] = useState<{ added: number; batchId: string; undone?: number } | null>(null);
    const [columnFor, setColumnFor] = useState<string | null>(null);
    const noun = KINDS.find((k) => k.key === kind)!.label.toLowerCase();
    const ext = () => file?.split('.').pop()?.toLowerCase() || 'file';

    const run = async (r: string[][], k: RecordKind, m?: Record<string, number>) => {
        setBusy('read'); setError(null);
        try { setPreview(await onboardingService.importRecords({ kind: k, rows: r, mapping: m })); }
        catch (e: any) { setError(e?.message || 'Could not read that file.'); setPreview(null); }
        setBusy(null);
    };

    const pick = async () => {
        const r = await DocumentPicker.getDocumentAsync({ type: ['text/csv', 'text/comma-separated-values', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], copyToCacheDirectory: true });
        const asset = r.canceled ? null : r.assets?.[0];
        if (!asset) return;
        setFile(asset.name); setDone(null); setMapping(undefined); setPreview(null); setError(null); setBusy('read');
        try {
            const data = await readRows(asset.uri);
            setRows(data);
            trackImportStarted(kind, asset.name.split('.').pop()?.toLowerCase() || 'file');
            await run(data, kind);
        } catch {
            setError('We couldn’t read that file. Save it as Excel (.xlsx) or CSV and try again.');
            setBusy(null);
        }
    };

    const changeKind = (k: RecordKind) => { setKind(k); setMapping(undefined); setDone(null); if (rows) void run(rows, k); };
    const changeColumn = (field: string, col: number) => {
        const next = { ...(mapping ?? preview?.mapping ?? {}), [field]: col };
        setMapping(next);
        setColumnFor(null);
        if (rows) void run(rows, kind, next);
    };

    const commit = async () => {
        if (!rows) return;
        setBusy('save'); setError(null);
        try {
            const r = await onboardingService.importRecords({ kind, rows, mapping, commit: true });
            if (r.committed && r.batchId) {
                setDone({ added: r.counts.add, batchId: r.batchId });
                trackImportCompleted(kind, ext(), r.counts.add);
                onImported(kind, r.counts.add);
            } else setPreview(r);
        } catch (e: any) { setError(e?.message || 'Could not import.'); }
        setBusy(null);
    };

    const undo = async () => {
        if (!done) return;
        setBusy('undo');
        try { const r = await onboardingService.undoImport(done.batchId); setDone({ ...done, undone: r.removed }); onUndone(); }
        catch (e: any) { setError(e?.message || 'Could not undo.'); }
        setBusy(null);
    };

    const reset = () => { setFile(null); setRows(null); setPreview(null); setDone(null); setMapping(undefined); };
    const current = mapping ?? preview?.mapping ?? {};

    return (
        <Card style={{ gap: 12 }}>
            <View style={styles.wrap}>
                {KINDS.map((k) => <Pill key={k.key} label={k.label} selected={kind === k.key} disabled={!!busy || !!done} onPress={() => changeKind(k.key)} />)}
            </View>
            {!file ? (
                <Pressable onPress={() => void pick()} style={styles.drop} accessibilityRole="button">
                    <Upload size={22} color={colors.textMuted} />
                    <Text style={text.bold}>Choose an Excel or CSV file</Text>
                    <Text style={[text.small, { textAlign: 'center' }]}>Any layout works — we match the columns. Nothing is saved until you press Import.</Text>
                </Pressable>
            ) : (
                <View style={styles.row}>
                    <FileSpreadsheet size={20} color={colors.textMuted} />
                    <Text style={[text.body, { flex: 1 }]} numberOfLines={1}>{file}</Text>
                    {!done && <Pill tone="plain" label="Choose another" onPress={reset} />}
                </View>
            )}
            {busy === 'read' && <Text style={text.small}>Reading your file…</Text>}
            {error && <Text style={text.error}>{error}</Text>}

            {preview && !done && busy !== 'read' && (
                <View style={{ gap: 10 }}>
                    {preview.errors.map((e) => <Text key={e} style={text.error}>{e}</Text>)}
                    <Text style={text.small}>Columns{preview.mappedBy === 'ai' ? ' · matched by AI' : ''}. Tap one to change it.</Text>
                    {Object.entries(FIELDS[kind]).map(([field, label]) => (
                        <Pressable key={field} onPress={() => setColumnFor(field)} style={styles.mapRow} accessibilityRole="button">
                            <Text style={[text.body, { flex: 1 }]}>{label}</Text>
                            <Text style={text.link} numberOfLines={1}>{(current[field] ?? -1) < 0 ? 'not in file' : preview.columns[current[field]] || `Column ${current[field] + 1}`}</Text>
                        </Pressable>
                    ))}
                    {preview.ok && (
                        <>
                            <Text style={text.bold}>{preview.counts.add} to add · {preview.counts.duplicates} already here · {preview.counts.invalid} can’t be read</Text>
                            {preview.sample.slice(0, 3).map((s, i) => (
                                <Text key={i} style={text.small} numberOfLines={1}>{Object.values(s).filter((v) => v != null && v !== '').join(' · ')}</Text>
                            ))}
                            {preview.warnings.map((w) => <Text key={w} style={text.small}>{w}</Text>)}
                            <View style={{ alignSelf: 'flex-start' }}>
                                <Pill tone="black" label={`Import ${preview.counts.add} ${noun}`} busy={busy === 'save'} disabled={preview.counts.add === 0} onPress={() => void commit()} />
                            </View>
                        </>
                    )}
                </View>
            )}
            {done && (
                <View style={{ gap: 8 }}>
                    <Text style={[text.bold, { color: '#047857' }]}>{done.undone !== undefined ? `Undone — removed ${done.undone}.` : `Imported ${done.added} ${noun}.`}</Text>
                    <View style={styles.wrap}>
                        {done.undone === undefined && <Pill label="Undo" busy={busy === 'undo'} onPress={() => void undo()} />}
                        <Pill label="Import another file" onPress={reset} />
                    </View>
                </View>
            )}

            <SheetModal visible={!!columnFor} onRequestClose={() => setColumnFor(null)}>
                <View style={styles.sheet}>
                    <Text style={text.bold}>Which column is {columnFor ? FIELDS[kind][columnFor]?.toLowerCase() : ''}?</Text>
                    <View style={[styles.wrap, { marginTop: 14 }]}>
                        <Pill label="Not in file" onPress={() => columnFor && changeColumn(columnFor, -1)} />
                        {(preview?.columns ?? []).map((c, i) => <Pill key={i} label={c || `Column ${i + 1}`} selected={!!columnFor && current[columnFor] === i} onPress={() => columnFor && changeColumn(columnFor, i)} />)}
                    </View>
                </View>
            </SheetModal>
        </Card>
    );
}

const KIND_FOR: Record<string, RecordKind> = { customers: 'customers', products: 'products', suppliers: 'suppliers', employees: 'employees' };

export function StepImport({ shell, answers, onSave }: {
    shell: Shell;
    answers: BusinessAnswers;
    onSave: (data: { started: string[]; imported: number }) => void;
}) {
    const router = useRouter();
    const [started, setStarted] = useState<string[]>([]);
    const [imported, setImported] = useState(0);
    const spreadsheets = answers.recordFormats.some((f) => f === 'spreadsheet' || f === 'accounting_app');
    const links = [
        answers.accountingApp === 'quickbooks' && { key: 'quickbooks', format: 'accounting_app', title: 'Connect QuickBooks', body: 'Bring in your chart of accounts, customers and items.', open: () => WebBrowser.openBrowserAsync(`${WEB_ORIGIN}/settings?tab=integrations&open=quickbooks`) },
        answers.accountingApp === 'sage' && { key: 'sage', format: 'accounting_app', title: 'Connect Sage', body: 'Keep Sage in step with MoneyWise.', open: () => WebBrowser.openBrowserAsync(`${WEB_ORIGIN}/settings?tab=integrations&open=sage`) },
        (answers.recordFormats.includes('statements') || answers.recordKinds.includes('transactions')) && { key: 'statements', format: 'statements', title: 'Upload a bank or mobile money statement', body: 'We read each line and record it in the right wallet.', open: () => router.push('/wallet/import' as any) },
    ].filter((x): x is Exclude<typeof x, false> => !!x);

    return (
        <BizShell shell={shell} continueLabel={started.length || imported ? 'Continue' : 'Skip for now'} onContinue={() => onSave({ started, imported })}>
            <View style={{ gap: 12 }}>
                {spreadsheets && answers.recordFormats.includes('accounting_app') && answers.accountingApp !== 'quickbooks' && answers.accountingApp !== 'sage' && (
                    <Text style={text.small}>Export your customer, item and supplier lists from your accounting app as Excel or CSV, then choose them here.</Text>
                )}
                {spreadsheets && (
                    <ImportRecords
                        defaultKind={answers.recordKinds.map((k) => KIND_FOR[k]).find(Boolean) ?? 'customers'}
                        onImported={(k, n) => { setImported((x) => x + n); setStarted((s) => [...new Set([...s, `file:${k}`])]); }}
                        onUndone={() => setImported(0)}
                    />
                )}
                {links.map((o) => (
                    <Card key={o.key} style={{ gap: 10 }}>
                        <Text style={text.bold}>{o.title}</Text>
                        <Text style={text.small}>{o.body}</Text>
                        <View style={{ alignSelf: 'flex-start' }}>
                            <Pill label={started.includes(o.key) ? 'Started' : 'Open'} onPress={() => { trackImportStarted(o.key, o.format); setStarted((s) => [...new Set([...s, o.key])]); void o.open(); }} />
                        </View>
                    </Card>
                ))}
                {answers.recordFormats.includes('paper') && (
                    <Card><Text style={text.small}>Paper records? Start from today — snap receipts with this app, and add your opening balances when you’re ready.</Text></Card>
                )}
            </View>
        </BizShell>
    );
}

const styles = StyleSheet.create({
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    drop: { alignItems: 'center', gap: 6, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.borderStrong, borderRadius: radius.lg, paddingVertical: 28, paddingHorizontal: 16 },
    mapRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, borderBottomWidth: 1, borderColor: colors.border },
    sheet: { backgroundColor: colors.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: 24, paddingBottom: 40 },
});
