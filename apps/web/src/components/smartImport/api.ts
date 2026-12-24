import { apiJson } from 'core';

/** Smart Import, web side. Shapes mirror apps/api/src/services/smartImport/types.ts. */

export type RowRole = 'data' | 'title' | 'blank' | 'header' | 'section' | 'opening' | 'closing' | 'subtotal' | 'total' | 'note' | 'ignore';
export type ColumnRole =
    | 'date' | 'description' | 'reference' | 'amount_in' | 'amount_out' | 'amount' | 'debit' | 'credit' | 'balance'
    | 'account' | 'account_code' | 'account_type' | 'category' | 'period_amount' | 'party' | 'name' | 'phone' | 'email' | 'address'
    | 'tax_id' | 'price' | 'cost' | 'quantity' | 'sku' | 'unit' | 'wallet' | 'direction' | 'status' | 'fee' | 'owed' | 'period' | 'note' | 'ignore';
export type SheetKind = 'money_movements' | 'balances' | 'period_totals' | 'journals' | 'parties' | 'products' | 'ignore';
export type RecordStatus = 'ready' | 'check' | 'left_out' | 'duplicate' | 'already_recorded' | 'imported';

export interface ColumnMap { role: ColumnRole; wallet?: string | null; account?: string | null; period?: { start: string | null; end: string } | null; header?: string }
export interface SheetMap { sheet: string; use: boolean; kind: SheetKind; year: number | null; dateOrder: 'dmy' | 'mdy' | 'ymd'; headerRow: number | null; rows: Record<string, RowRole>; columns: Record<string, ColumnMap>; partyKind?: string; asOf?: string | null; by: 'rules' | 'ai' | 'you'; confidence: number }
export interface SourceRef { sheet: string; row: number; col?: number }

export type Op =
    | { op: 'label_row'; sheet: string; row: number; role: RowRole }
    | { op: 'label_column'; sheet: string; col: number; role: ColumnRole; wallet?: string | null; account?: string | null }
    | { op: 'edit_cell'; sheet: string; row: number; col: number; value: string }
    | { op: 'set_sheet'; sheet: string; patch: Record<string, any> }
    | { op: 'set_record'; keys: string[]; patch: { accountId?: string | null; wallet?: string | null; include?: boolean; description?: string; date?: string; amount?: number } }
    | { op: 'add_rule'; match: string; accountId: string; direction?: 'in' | 'out' | null }
    | { op: 'remove_rule'; match: string }
    | { op: 'map_wallet'; label: string; wallet: string }
    | { op: 'map_account'; name: string; accountId?: string | null; create?: { type: string } | null }
    | { op: 'set_option'; includeAlreadyRecorded?: boolean; booksStart?: string | null; plugToEquity?: boolean; useSuggestions?: boolean };

interface Base { key: string; src: SourceRef; status: RecordStatus; reason?: string; edited?: boolean }
export interface MovementRecord extends Base { type: 'movement'; date: string; description: string; reference: string | null; amount: number; direction: 'in' | 'out'; wallet: string | null; accountId: string | null; suggestion?: { accountId: string; confidence: number; by: string } | null; party?: string | null; opening?: boolean }
export interface BalanceRecord extends Base { type: 'balance'; account: string; accountId: string | null; accountType: string | null; date: string; amount: number; use: 'opening' | 'history' }
export interface PeriodTotalRecord extends Base { type: 'period_total'; account: string; accountId: string | null; accountType: string | null; start: string; end: string; amount: number }
export interface JournalRecord extends Base { type: 'journal'; date: string; reference: string | null; memo: string; lines: { account: string; accountId: string | null; debit: number; credit: number }[] }
export interface PartyRecord extends Base { type: 'party'; partyKind: string; fields: Record<string, string> }
export interface ProductRecord extends Base { type: 'product'; fields: Record<string, string> }
export type ImportRecord = MovementRecord | BalanceRecord | PeriodTotalRecord | JournalRecord | PartyRecord | ProductRecord;

export interface Issue { id: string; severity: 'block' | 'check' | 'info'; title: string; detail: string; where?: SourceRef; keys?: string[]; suggestions: { label: string; ops: Op[] }[]; input?: { label: string; sheet: string; field: 'scale' } }
export interface Check { id: string; label: string; ok: boolean; detail: string; where?: SourceRef }
export interface Summary {
    total: number; ready: number; check: number; leftOut: number; duplicates: number; alreadyRecorded: number; imported: number; byType: Record<string, number>;
    moneyIn: { file: number; recorded: number; leftOut: number }; moneyOut: { file: number; recorded: number; leftOut: number }; from: string | null; to: string | null;
}
export interface Account { id: string; code: string | null; name: string; type: string }
export interface Wallet { key: string; name: string; kind: string; coveredFrom: string | null }
export interface ChatEntry { id: string; role: 'user' | 'assistant'; text: string; at: string; ops?: Op[]; label?: string | null; status?: 'proposed' | 'applied' | 'dismissed' }
export interface LogEntry { id: string; at: string; by: 'you' | 'assistant' | 'ai'; label: string; ops: Op[] }

export interface SessionView {
    session: { id: string; fileName: string; fileType: string; status: 'READING' | 'DRAFT' | 'PARTIAL' | 'IMPORTED' | 'DISCARDED'; hint: string | null; entryPoint: string | null; createdAt: string; updatedAt: string };
    grid: { sheets: { name: string; rows: string[][] }[] };
    state: { map: { sheets: SheetMap[] }; cellEdits: Record<string, string>; recordEdits: Record<string, any>; rules: { match: string; accountId: string; direction?: string | null }[]; wallets: Record<string, string>; accounts: Record<string, { accountId?: string | null; create?: { type: string } | null }>; includeAlreadyRecorded: boolean; plugToEquity: boolean; useSuggestions: boolean };
    normalised: { records: ImportRecord[]; issues: Issue[]; checks: Check[]; summary: Summary; rowRoles: Record<string, RowRole[]> };
    log: LogEntry[];
    chat: ChatEntry[];
    accounts: Account[];
    wallets: Wallet[];
    aiAvailable: boolean;
    importedBefore?: { sessionId: string; at: string };
    undone?: number;
}

export interface CommitResult { done: boolean; batchId: string; posted: number; left: number; summary?: any }
export interface PastImports {
    sessions: { id: string; file_name: string; file_type: string; status: string; entry_point: string | null; created_at: string; updated_at: string }[];
    batches: { id: string; session_id: string; created_at: string; undone_at: string | null; summary: any }[];
}
export interface HistoricalFigure { id: string; account_id: string | null; source_account: string; account_type: string; kind: 'BALANCE' | 'PERIOD_TOTAL'; period_start: string | null; period_end: string; amount: number; batch_id: string }

const post = <T,>(path: string, body: unknown) => apiJson<T>(path, { method: 'POST', body: JSON.stringify(body ?? {}) });

/** The server takes at most 4.5 MB a request. Big files are squeezed first; what is still too big is refused with what to do. */
const MAX_SEND = 4_300_000;
async function postLarge<T>(path: string, body: unknown): Promise<T> {
    const text = JSON.stringify(body ?? {});
    if (text.length < 800_000) return post<T>(path, body);
    const blob = new Blob([text]);
    const packed = typeof CompressionStream === 'undefined' ? null : await new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).blob();
    if ((packed ?? blob).size > MAX_SEND) throw new Error('That file is too large to read in one go. Split it (by month or by year, or fewer PDF pages) and import each part.');
    return packed ? apiJson<T>(path, { method: 'POST', body: packed, headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' } }) : post<T>(path, body);
}

export const smartImportService = {
    list: () => apiJson<PastImports>('/smart-import'),
    create: (input: { fileName: string; fileType: string; sheets?: { name: string; rows: string[][]; hidden?: boolean }[]; base64?: string; mime?: string; hint?: string | null; entryPoint?: string | null; defaultWallet?: string | null }) => postLarge<SessionView>('/smart-import', input),
    get: (id: string) => apiJson<SessionView>(`/smart-import/${id}`),
    change: (id: string, ops: Op[], opts: { label?: string; chatId?: string } = {}) => post<SessionView>(`/smart-import/${id}/changes`, { ops, ...opts }),
    undo: (id: string, logId: string) => post<SessionView>(`/smart-import/${id}/undo`, { logId }),
    chat: (id: string, message: string) => post<SessionView>(`/smart-import/${id}/chat`, { message }),
    dismiss: (id: string, chatId: string) => post<SessionView>(`/smart-import/${id}/chat/${chatId}/dismiss`, {}),
    suggest: (id: string) => post<SessionView>(`/smart-import/${id}/suggestions`, {}),
    commit: (id: string, mode: 'all' | 'ready', batchId?: string | null) => post<CommitResult>(`/smart-import/${id}/commit`, { mode, batchId }),
    discard: (id: string) => apiJson<{ ok: boolean }>(`/smart-import/${id}`, { method: 'DELETE' }),
    undoImport: (batchId: string) => apiJson<{ removed: Record<string, number>; sessionId: string }>(`/smart-import/batches/${batchId}`, { method: 'DELETE' }),
    figures: (from?: string, to?: string) => apiJson<HistoricalFigure[]>(`/smart-import/figures?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })}`),
};

export const KIND_LABEL: Record<SheetKind, string> = {
    money_movements: 'Money in and out', balances: 'Balances', period_totals: 'Profit and loss totals', journals: 'Journal entries',
    parties: 'People', products: 'Products', ignore: 'Not imported',
};
export const ROW_LABEL: Record<RowRole, string> = {
    data: 'Data', title: 'Title', blank: 'Blank', header: 'Column names', section: 'Heading', opening: 'Opening balance',
    closing: 'Closing balance', subtotal: 'Subtotal · check only', total: 'Total · check only', note: 'Note', ignore: 'Leave out',
};
export const COLUMN_LABEL: Record<ColumnRole, string> = {
    date: 'Date', description: 'Description', reference: 'Reference', amount_in: 'Money in', amount_out: 'Money out', amount: 'Amount (+ in / − out)',
    debit: 'Debit', credit: 'Credit', balance: 'Balance', account: 'Account', account_code: 'Account code', account_type: 'Account type',
    category: 'Category', period_amount: 'Amount for a period', party: 'Customer / supplier', name: 'Name', phone: 'Phone', email: 'Email',
    address: 'Address', tax_id: 'TPIN / NRC', price: 'Price', cost: 'Cost', quantity: 'Quantity', sku: 'Code / SKU', unit: 'Unit',
    wallet: 'Wallet used (per row)', direction: 'In or out (per row)', status: 'Status (paid, failed…)', fee: 'Fee on top', owed: 'Still owed', period: 'Month or year (per row)', note: 'Note', ignore: 'Ignore',
};
export const MONEY_ROLES: ColumnRole[] = ['amount_in', 'amount_out', 'amount'];
export const STATUS_LABEL: Record<RecordStatus, string> = {
    ready: 'Importing', check: 'To check', left_out: 'Left out', duplicate: 'Duplicate', already_recorded: 'Already in MoneyWise', imported: 'Imported',
};
export const kwacha = (n: number) => `K${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const colLetter = (c: number) => (c < 26 ? String.fromCharCode(65 + c) : String.fromCharCode(64 + Math.floor(c / 26)) + String.fromCharCode(65 + (c % 26)));
