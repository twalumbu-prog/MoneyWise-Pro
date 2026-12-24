import type { FileMap, Grid, Op, SessionState } from './types';
import { labelSheet } from './label';
import { cellKey } from './normalise';

/** The state a new session starts from: the rules' reading of every sheet, and nothing decided yet. */
export function initialState(grid: Grid, hint?: string | null): SessionState {
    const map: FileMap = { sheets: grid.sheets.map((s) => labelSheet(s, hint)) };
    return {
        map, cellEdits: {}, recordEdits: {}, rules: [], wallets: {}, accounts: {},
        includeAlreadyRecorded: false, booksStart: null, plugToEquity: false, suggestions: {}, useSuggestions: false,
    };
}

/** Fills in fields added after a session was saved, so old drafts keep opening. */
export function upgradeState(s: Partial<SessionState> & { map: FileMap }): SessionState {
    return {
        cellEdits: {}, recordEdits: {}, rules: [], wallets: {}, accounts: {}, includeAlreadyRecorded: false,
        booksStart: null, plugToEquity: false, suggestions: {}, useSuggestions: false, ...s,
    } as SessionState;
}

export class OpError extends Error {}

/** Applies one change. Returns a new state (the old one is kept by the change log for undo). */
export function applyOp(prev: SessionState, op: Op): SessionState {
    const s: SessionState = JSON.parse(JSON.stringify(prev));
    const sheetOf = (name: string) => { const m = s.map.sheets.find((x) => x.sheet === name); if (!m) throw new OpError(`No sheet called “${name}”.`); return m; };
    switch (op.op) {
        case 'label_row': { const m = sheetOf(op.sheet); m.rows[String(op.row)] = op.role; if (op.role === 'header') m.headerRow = op.row; m.by = 'you'; break; }
        case 'label_column': {
            const m = sheetOf(op.sheet);
            const cur = m.columns[String(op.col)] ?? { role: 'ignore' };
            m.columns[String(op.col)] = { ...cur, role: op.role, ...(op.wallet !== undefined ? { wallet: op.wallet } : {}), ...(op.account !== undefined ? { account: op.account } : {}) };
            m.by = 'you';
            break;
        }
        case 'edit_cell': s.cellEdits[cellKey(op.sheet, op.row, op.col)] = String(op.value ?? ''); break;
        case 'set_sheet': {
            const m = sheetOf(op.sheet);
            const { dismiss, ...patch } = op.patch;
            if (patch.scale !== undefined && !(Number(patch.scale) > 0 && Number(patch.scale) < 1e7)) throw new OpError('Type a rate above zero.');
            Object.assign(m, patch);
            if (dismiss) m.flags = (m.flags ?? []).filter((f) => f !== dismiss);
            // A typed rate answers the currency question.
            if (patch.scale !== undefined) m.flags = (m.flags ?? []).filter((f) => f !== 'currency');
            if (op.patch.kind && op.patch.kind !== 'ignore' && op.patch.use === undefined) m.use = true;
            m.by = 'you';
            break;
        }
        case 'set_record':
            if (!Array.isArray(op.keys) || !op.keys.length) throw new OpError('Choose at least one row.');
            for (const k of op.keys) s.recordEdits[k] = { ...(s.recordEdits[k] ?? {}), ...op.patch };
            break;
        case 'add_rule': {
            const match = String(op.match || '').trim();
            if (match.length < 2) throw new OpError('A rule needs at least two letters to match.');
            s.rules = s.rules.filter((r) => r.match.toLowerCase() !== match.toLowerCase());
            s.rules.push({ match, accountId: op.accountId, direction: op.direction ?? null });
            break;
        }
        case 'remove_rule': s.rules = s.rules.filter((r) => r.match.toLowerCase() !== String(op.match).toLowerCase()); break;
        case 'map_wallet': s.wallets[String(op.label).toLowerCase()] = op.wallet; break;
        case 'map_account': {
            const key = String(op.name).trim().toLowerCase();
            if (op.accountId) s.accounts[key] = { accountId: op.accountId };
            else if (op.create) s.accounts[key] = { create: { type: String(op.create.type).toUpperCase() } };
            else delete s.accounts[key];
            break;
        }
        case 'set_option':
            if (op.includeAlreadyRecorded !== undefined) s.includeAlreadyRecorded = !!op.includeAlreadyRecorded;
            if (op.booksStart !== undefined) s.booksStart = op.booksStart;
            if (op.plugToEquity !== undefined) s.plugToEquity = !!op.plugToEquity;
            if (op.useSuggestions !== undefined) s.useSuggestions = !!op.useSuggestions;
            break;
        default: throw new OpError('Unknown change.');
    }
    return s;
}

/** A short sentence for the Changes tab. */
export function describeOp(op: Op, names: { account: (id: string) => string; wallet: (key: string) => string }): string {
    switch (op.op) {
        case 'label_row': return `Row ${op.row + 1} of ${op.sheet} is now “${op.role}”`;
        case 'label_column': return `Column ${String.fromCharCode(65 + (op.col % 26))} of ${op.sheet} is now “${op.role.replace('_', ' ')}”${op.wallet ? ` (${names.wallet(op.wallet)})` : ''}`;
        case 'edit_cell': return `${op.sheet} ${String.fromCharCode(65 + (op.col % 26))}${op.row + 1} changed to “${op.value}”`;
        case 'set_sheet': return `${op.sheet}: ${Object.entries(op.patch).filter(([k]) => k !== 'dismiss').map(([k, v]) => SETTING[k]?.(v) ?? `${k} ${v}`).join(', ') || 'question answered'}`;
        case 'set_record': {
            const n = op.keys.length, p = op.patch, what = n === 1 ? '1 row' : `${n} rows`;
            if (p.include === false) return `Left out ${what}`;
            if (p.include === true) return `Included ${what}`;
            if (p.accountId) return `${what} → ${names.account(p.accountId)}`;
            if (p.wallet) return `${what} → ${names.wallet(p.wallet)}`;
            return `Edited ${what}`;
        }
        case 'add_rule': return `Rule: “${op.match}” → ${names.account(op.accountId)}`;
        case 'remove_rule': return `Removed the rule for “${op.match}”`;
        case 'map_wallet': return `“${op.label}” is ${names.wallet(op.wallet)}`;
        case 'map_account': return op.accountId ? `“${op.name}” is ${names.account(op.accountId)}` : op.create ? `Create “${op.name}” (${op.create.type.toLowerCase()})` : `Cleared “${op.name}”`;
        case 'set_option':
            if (op.includeAlreadyRecorded !== undefined) return op.includeAlreadyRecorded ? 'Import rows already in MoneyWise' : 'Leave out rows already in MoneyWise';
            if (op.plugToEquity !== undefined) return op.plugToEquity ? 'Difference goes to Opening Balance Equity' : 'No Opening Balance Equity plug';
            if (op.useSuggestions !== undefined) return op.useSuggestions ? 'Use the AI category suggestions' : 'Stopped using AI suggestions';
            return 'Changed an option';
    }
}

const SETTING: Record<string, (v: any) => string> = {
    use: (v) => (v ? 'included' : 'left out'), direction: (v) => `amounts are money ${v}`, scale: (v) => `amounts × ${v}`,
    rebase: (v) => (v ? 'old kwacha ÷ 1,000' : 'already new kwacha'), swapDates: (v) => (v ? 'day and month swapped back' : 'dates as they are'), onlySection: (v) => `only “${v}” is read`,
};
