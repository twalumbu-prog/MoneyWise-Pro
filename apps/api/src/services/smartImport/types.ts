/**
 * Smart Import: shared shapes.
 *
 * A file is read into a GRID (cells as text, one array per sheet). The labeller (heuristics, then AI) writes a FILE MAP that
 * says what every row and column is. The normaliser applies the map plus the person's edits to the grid and produces
 * canonical RECORDS, ISSUES and CHECKS. Nothing about amounts is ever typed by the model: it only labels, and the code
 * reads the numbers from the cells.
 */

export type DateOrder = 'dmy' | 'mdy' | 'ymd';

export interface GridSheet {
    name: string; rows: string[][];
    /** The workbook sheet this table came from, when one sheet held several tables. */
    origin?: string;
    /** Hidden in the workbook: left out until the person asks for it. */
    hidden?: boolean;
}
export interface Grid { sheets: GridSheet[] }

/** What a whole sheet holds, which decides what its data rows become. */
export type SheetKind =
    | 'money_movements'   // cash book / bank or mobile-money statement / sales or expense list → wallet entries
    | 'balances'          // trial balance, balance sheet, list of balances at one or more dates → opening journal + historical figures
    | 'period_totals'     // P&L / income statement, yearly or monthly totals → historical figures
    | 'journals'          // general journal / ledger export with entry numbers → journals
    | 'parties'           // customers, suppliers, staff → CRM / suppliers / payroll
    | 'products'          // products / price list / stock → products
    | 'ignore';

export type RowRole =
    | 'data' | 'title' | 'blank' | 'header' | 'section' | 'opening' | 'closing' | 'subtotal' | 'total' | 'note' | 'ignore';

export type ColumnRole =
    | 'date' | 'description' | 'reference'
    | 'amount_in' | 'amount_out' | 'amount'          // money columns (amount = signed or with a direction column)
    | 'debit' | 'credit' | 'balance'
    | 'account' | 'account_code' | 'account_type' | 'category'
    | 'period_amount'                                 // one column per year / month (wide layouts)
    | 'party' | 'name' | 'phone' | 'email' | 'address' | 'tax_id'
    | 'price' | 'cost' | 'quantity' | 'sku' | 'unit'
    | 'wallet'                                        // per-row wallet name ("Paid by: Cash / Airtel")
    | 'direction'                                     // says In/Out or Income/Expense for the row's amount
    | 'status'                                        // Paid / Failed / Pending: rows that never happened are left out
    | 'fee'                                           // a charge on top of the row's amount: its own money out
    | 'owed'                                          // still to be paid: pointed out, never recorded as money
    | 'period'                                        // the month or year this ROW is about (months down the page)
    | 'note' | 'ignore';

export interface ColumnMap {
    role: ColumnRole;
    /** Money columns: which wallet the money went in/out of (a wallet key, or '?name' while not yet chosen). */
    wallet?: string | null;
    /** amount_out columns that are always one category (e.g. a "Rent" column). */
    account?: string | null;
    /** period_amount columns: the period this column covers. */
    period?: { start: string | null; end: string } | null;
    /** The column's own header text, for display. */
    header?: string;
}

export interface SheetMap {
    sheet: string;
    use: boolean;
    kind: SheetKind;
    year: number | null;
    dateOrder: DateOrder;
    headerRow: number | null;
    /** Explicit row labels; rows not listed are 'data' when below the header, else 'title'. */
    rows: Record<string, RowRole>;
    columns: Record<string, ColumnMap>;
    partyKind?: 'customers' | 'suppliers' | 'employees';
    /** Balances with a single amount column: the date they are as at. */
    asOf?: string | null;
    /** Period totals with a single amount column: the day the period starts. */
    asFrom?: string | null;
    /** Statement period from the title, to give yearless dates the right year. */
    range?: { from: string; to: string } | null;
    /** Which way an unsigned "Amount" column goes, from the title ("Expenses") or the person. */
    direction?: 'in' | 'out' | 'signed' | null;
    /** Every amount is multiplied by this: 1000 for "K'000", an exchange rate for a dollar account. */
    scale?: number;
    /** Amounts before January 2013 are in old kwacha (÷ 1,000). Undefined = not asked yet. */
    rebase?: boolean;
    /** Real date cells whose day and month Excel swapped (typed day-first on an American-style computer). */
    swapDates?: boolean;
    /** Ledger by account: only this account's section is read (as a cash book). */
    onlySection?: string | null;
    /** Things about the sheet the person should confirm; each becomes a question until dismissed. */
    flags?: SheetFlag[];
    /** The name the money place goes by when the file names none. */
    walletLabel?: string;
    /** Where the labels came from, for the "how we read this" note. */
    by: 'rules' | 'ai' | 'you';
    confidence: number;
}

export type SheetFlag = 'payroll' | 'register' | 'agentfloat' | 'ledger' | 'currency' | 'thousands' | 'swapped' | 'hidden';

export interface FileMap { sheets: SheetMap[] }

export type RecordStatus = 'ready' | 'check' | 'left_out' | 'duplicate' | 'already_recorded' | 'imported';

export interface SourceRef { sheet: string; row: number; col?: number }

interface RecordBase {
    key: string;
    src: SourceRef;
    status: RecordStatus;
    /** Why it is left out / needs checking / is a duplicate. */
    reason?: string;
    edited?: boolean;
}

export interface MovementRecord extends RecordBase {
    type: 'movement';
    date: string;
    description: string;
    reference: string | null;
    amount: number;
    direction: 'in' | 'out';
    wallet: string | null;
    /** Contra account (income for money in, expense for money out). */
    accountId: string | null;
    suggestion?: { accountId: string; confidence: number; by: 'rule' | 'memory' | 'ai' | 'column' | 'name' } | null;
    party?: string | null;
    duplicateOf?: string | null;
    /** An opening-balance row of a cash book: money already in the wallet when the file starts (contra: Opening Balance Equity). */
    opening?: boolean;
}

export interface BalanceRecord extends RecordBase {
    type: 'balance';
    account: string;
    accountId: string | null;
    accountType: string | null;
    date: string;
    /** Natural sign: positive = the account's normal side. */
    amount: number;
    /** Latest date in the file → opening journal; earlier → historical figure. */
    use: 'opening' | 'history';
}

export interface PeriodTotalRecord extends RecordBase {
    type: 'period_total';
    account: string;
    accountId: string | null;
    accountType: string | null;
    start: string;
    end: string;
    amount: number;
}

export interface JournalRecord extends RecordBase {
    type: 'journal';
    date: string;
    reference: string | null;
    memo: string;
    lines: { account: string; accountId: string | null; debit: number; credit: number; memo?: string }[];
}

export interface PartyRecord extends RecordBase {
    type: 'party';
    partyKind: 'customers' | 'suppliers' | 'employees';
    fields: Record<string, string>;
}

export interface ProductRecord extends RecordBase {
    type: 'product';
    fields: Record<string, string>;
}

export type ImportRecord = MovementRecord | BalanceRecord | PeriodTotalRecord | JournalRecord | PartyRecord | ProductRecord;

export interface Suggestion { label: string; ops: Op[] }

export interface Issue {
    id: string;
    severity: 'block' | 'check' | 'info';
    title: string;
    detail: string;
    where?: SourceRef;
    keys?: string[];
    suggestions: Suggestion[];
    /** A figure the person types (an exchange rate), applied as set_sheet { [field]: number }. */
    input?: { label: string; sheet: string; field: 'scale' };
}

export interface Check {
    id: string;
    label: string;
    ok: boolean;
    detail: string;
    where?: SourceRef;
}

/** Every change the person (or the assistant, once applied) makes. All are replayable on the raw grid. */
export type Op =
    | { op: 'label_row'; sheet: string; row: number; role: RowRole }
    | { op: 'label_column'; sheet: string; col: number; role: ColumnRole; wallet?: string | null; account?: string | null }
    | { op: 'edit_cell'; sheet: string; row: number; col: number; value: string }
    | { op: 'set_sheet'; sheet: string; patch: Partial<Pick<SheetMap, 'use' | 'kind' | 'year' | 'dateOrder' | 'asOf' | 'partyKind' | 'headerRow' | 'direction' | 'scale' | 'rebase' | 'swapDates' | 'onlySection'>> & { dismiss?: SheetFlag } }
    | { op: 'set_record'; keys: string[]; patch: { accountId?: string | null; wallet?: string | null; include?: boolean; description?: string; date?: string; amount?: number } }
    | { op: 'add_rule'; match: string; accountId: string; direction?: 'in' | 'out' | null }
    | { op: 'remove_rule'; match: string }
    | { op: 'map_wallet'; label: string; wallet: string }
    | { op: 'map_account'; name: string; accountId?: string | null; create?: { type: string } | null }
    | { op: 'set_option'; includeAlreadyRecorded?: boolean; booksStart?: string | null; plugToEquity?: boolean; useSuggestions?: boolean };

export interface Rule { match: string; accountId: string; direction?: 'in' | 'out' | null }

export interface RecordPatch { accountId?: string | null; wallet?: string | null; include?: boolean; description?: string; date?: string; amount?: number }

/** Everything the person decided; stored on the session and replayed over the raw grid + file map. */
export interface SessionState {
    map: FileMap;
    cellEdits: Record<string, string>;          // "sheet|row|col" → value
    recordEdits: Record<string, RecordPatch>;    // record key → patch
    rules: Rule[];
    wallets: Record<string, string>;             // file label (e.g. "Cash", "Mobile") → wallet key
    accounts: Record<string, { accountId?: string | null; create?: { type: string } | null }>; // file account name (lower) → mapping
    includeAlreadyRecorded: boolean;
    booksStart: string | null;
    plugToEquity: boolean;
    /** Category suggestions from memory / AI, by record key. Never decides on its own: shown as "Suggested by AI". */
    suggestions: Record<string, { accountId: string; confidence: number; by: 'memory' | 'ai' | 'rule' }>;
    /** Suggestions the person accepted in bulk ("Use AI suggestions") become accountId edits; this flag applies the rest live. */
    useSuggestions: boolean;
}

/** What the org already has, so the normaliser can resolve names and spot what is already recorded. Loaded by the service. */
export interface OrgContext {
    accounts: { id: string; code: string | null; name: string; type: string }[];
    wallets: { key: string; name: string; kind: 'cash' | 'bank' | 'mobile' | 'moneywise' | 'other'; coveredFrom: string | null }[];
    /** Existing wallet entries in the file's date range, for duplicate detection. */
    existing: { id: string; wallet: string; date: string; amount: number; direction: 'in' | 'out'; description: string; reference: string | null }[];
    /** Fingerprints of records posted by earlier smart imports (exact re-import of the same rows). */
    importedFingerprints: Set<string>;
}

export interface Normalised {
    records: ImportRecord[];
    issues: Issue[];
    checks: Check[];
    summary: Summary;
    /** Effective grid (after cell edits) row labels, for the "Your file" view. */
    rowRoles: Record<string, RowRole[]>;
}

export interface Summary {
    total: number;
    ready: number;
    check: number;
    leftOut: number;
    duplicates: number;
    alreadyRecorded: number;
    imported: number;
    byType: Record<string, number>;
    moneyIn: { file: number; recorded: number; leftOut: number };
    moneyOut: { file: number; recorded: number; leftOut: number };
    from: string | null;
    to: string | null;
}
