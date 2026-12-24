import * as XLSX from 'xlsx';

/**
 * Reads a spreadsheet into cells as text. Shared by the start page and the Smart Import test library, so what is tested is
 * what people get. Three things a plain read gets wrong and this does not:
 *  - a cell formatted to show K1,235 while holding 1,234.56 gives 1234.56;
 *  - a CSV date like 01/03/2025 stays as typed (a spreadsheet library would read it the American way, as 3 January);
 *  - old Windows text, semicolon and tab files, and web pages that banks name ".xls" all open.
 */
export interface ReadSheet { name: string; rows: string[][]; hidden?: boolean }

const num = (n: number) => String(Math.round(n * 1e6) / 1e6);
const shown = (w: string) => { const s = w.replace(/[^0-9.\-()]/g, ''); if (!/\d/.test(s)) return NaN; const v = Number(s.replace(/[()-]/g, '')); return /^\(|-/.test(s) ? -v : v; };

function cellText(c: XLSX.CellObject | undefined): string {
    if (!c) return '';
    if (c.t === 'e') return c.w || '#ERROR';
    // A formula the file has no result for: show it, so it is pointed out instead of looking empty.
    // A formula the file never calculated is kept as a stub, so it can be pointed out.
    if (c.f && (c.t === 'z' || c.v === undefined || c.v === null || Number.isNaN(c.v) || (c.v === '' && c.t !== 's' && c.t !== 'str' as any))) return `=${c.f}`;
    if (c.t === 'n' && typeof c.v === 'number') {
        const z = String(c.z || 'General');
        if (XLSX.SSF.is_date(z)) {
            const d = XLSX.SSF.parse_date_code(c.v);
            // "Jan-25" (no day in the format) names a month, not a day.
            if (!/d/i.test(z.replace(/\[[^\]]*\]|"[^"]*"/g, '')) && /[my]/i.test(z) && !/[hs]/i.test(z)) return c.w || '';
            if (c.v < 1) return c.w || '';
            return d ? `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}` : c.w || '';
        }
        const w = (c.w || '').trim();
        if (/%/.test(w) || (w && shown(w) === c.v)) return w;
        return `${/\$|USD/.test(z.replace(/\[\$K[^\]]*\]/g, '')) ? '$' : ''}${num(c.v)}`;
    }
    return String(c.w ?? c.v ?? '');
}

function sheetRows(ws: XLSX.WorkSheet): string[][] {
    if (!ws['!ref']) return [];
    const range = XLSX.utils.decode_range(ws['!ref']);
    // Some files claim a million empty rows: go only as far as the last cell that exists.
    let lastR = 0, lastC = 0;
    for (const a of Object.keys(ws)) if (a[0] !== '!') { const p = XLSX.utils.decode_cell(a); if (p.r > lastR) lastR = p.r; if (p.c > lastC) lastC = p.c; }
    const rows: string[][] = [];
    for (let r = 0; r <= Math.min(range.e.r, lastR); r++) {
        const row: string[] = [];
        for (let c = 0; c <= Math.min(range.e.c, lastC); c++) row.push(cellText(ws[XLSX.utils.encode_cell({ r, c })]));
        rows.push(row);
    }
    return rows;
}

function decode(b: Uint8Array): string {
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}

/** CSV, semicolon or tab text → rows. The separator is the one that splits the most lines the same way. */
export function parseDelimited(text: string): string[][] {
    const t = text.replace(/^\uFEFF/, '').replace(/^sep=(.)\r?\n/i, '');
    const split = (sep: string, limit = Infinity) => {
        const rows: string[][] = []; let row: string[] = [], cell = '', q = false;
        for (let i = 0; i < t.length && rows.length < limit; i++) {
            const ch = t[i];
            if (q) { if (ch === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
            else if (ch === '"' && !cell.trim()) { q = true; cell = ''; }
            else if (ch === sep) { row.push(cell); cell = ''; }
            else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
            else cell += ch;
        }
        if (rows.length < limit && (cell || row.length)) { row.push(cell); rows.push(row); }
        return rows;
    };
    let best = ',', score = 0;
    for (const sep of [',', ';', '\t', '|']) {
        const widths = new Map<number, number>();
        for (const r of split(sep, 60)) if (r.length > 1) widths.set(r.length, (widths.get(r.length) ?? 0) + 1);
        const s = Math.max(0, ...[...widths].map(([w, n]) => n * Math.min(w, 8)));
        if (s > score) { score = s; best = sep; }
    }
    return split(best).map((r) => r.map((c) => c.trim()));
}

export function readWorkbook(buf: ArrayBuffer | Uint8Array, ext: string): ReadSheet[] {
    const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    const keep = (s: ReadSheet) => s.rows.some((r) => r.some((c) => c.trim()));
    const zip = b[0] === 0x50 && b[1] === 0x4b, ole = b[0] === 0xd0 && b[1] === 0xcf;
    if (!zip && !ole) {
        const text = decode(b);
        if (/^\s*<(!doctype|html|table|\?xml|meta|head|body)/i.test(text)) {
            const wb = XLSX.read(text, { type: 'string', raw: true });
            return wb.SheetNames.map((name) => ({ name, rows: sheetRows(wb.Sheets[name]) })).filter(keep);
        }
        const rows = parseDelimited(text);
        const spreadsheet = !['csv', 'txt', 'tsv'].includes(ext);
        if (/[\u0000-\u0008]/.test(text.slice(0, 2000)) || (spreadsheet && rows.filter((r) => r.length > 1).length < 2)) throw new Error('This file is damaged or is not really a spreadsheet. Open it in Excel, save it again and try once more.');
        return [{ name: 'Sheet1', rows }].filter(keep);
    }
    let wb: XLSX.WorkBook;
    try { wb = XLSX.read(b, { type: 'array', cellDates: false, cellNF: true, cellText: true, sheetStubs: true }); }
    catch (e: any) {
        if (/password|encrypt/i.test(e?.message || '')) throw new Error('This file is locked with a password. Open it in Excel, remove the password, save it and try again.');
        throw new Error('This file is damaged or is not really a spreadsheet. Open it in Excel, save it again and try once more.');
    }
    return wb.SheetNames.map((name, i) => ({ name, rows: sheetRows(wb.Sheets[name]), ...(wb.Workbook?.Sheets?.[i]?.Hidden ? { hidden: true } : {}) })).filter(keep);
}
