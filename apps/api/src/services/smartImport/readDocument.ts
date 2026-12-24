import { unzipSync, strFromU8 } from 'fflate';
import type { Grid, GridSheet } from './types';

/**
 * Reads Word files and digital PDFs into a grid without any AI: the text and its position are already in the file. Only photos
 * and scanned PDFs (which hold a picture, no text) return null here and go to the AI reader.
 */
export async function readLocally(buf: Uint8Array, ext: string): Promise<Grid | null> {
    if (ext === 'docx') return readDocx(new Uint8Array(buf));
    if (ext === 'pdf') return readPdf(new Uint8Array(buf));
    return null;
}

const unique = (sheets: GridSheet[]): Grid => {
    const seen = new Map<string, number>();
    for (const s of sheets) { const n = (seen.get(s.name) ?? 0) + 1; seen.set(s.name, n); if (n > 1) s.name = `${s.name} (${n})`; }
    return { sheets };
};
const sheetName = (text: string, fallback: string) => text.replace(/\s+/g, ' ').trim().slice(0, 50) || fallback;

// ─── Word ─────────────────────────────────────────────────────────────────────────────────────────

const unxml = (s: string) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const wordText = (xml: string) => unxml(xml.replace(/<w:delText[\s\S]*?<\/w:delText>/g, '').replace(/<w:tab\/>/g, '\t').replace(/<w:br[^>]*\/>|<\/w:p>/g, '\n').replace(/<[^>]+>/g, '')).replace(/\n+$/, '');

/** Top-level paragraphs and tables of a Word body, in order. A table inside a table cell stays part of that cell. */
function wordBlocks(body: string): { kind: 'p' | 'tbl'; xml: string }[] {
    const out: { kind: 'p' | 'tbl'; xml: string }[] = [];
    const re = /<(\/?)w:(p|tbl)(?=[\s>/])([^>]*)>/g;
    let depth = 0, start = 0, kind = '' as 'p' | 'tbl', m: RegExpExecArray | null;
    while ((m = re.exec(body))) {
        if (!depth) { if (m[1] || m[3].endsWith('/')) continue; kind = m[2] as 'p' | 'tbl'; start = m.index; depth = 1; }
        else if (m[2] === kind && !m[3].endsWith('/')) { depth += m[1] ? -1 : 1; if (!depth) out.push({ kind, xml: body.slice(start, re.lastIndex) }); }
    }
    return out;
}

function readDocx(buf: Uint8Array): Grid {
    let xml = '';
    try {
        // Only the document text is unpacked, and never more than 40 MB of it (a small file can hide an enormous one).
        const z = unzipSync(buf, { filter: (f) => f.name === 'word/document.xml' && f.originalSize < 40_000_000 });
        if (z['word/document.xml']) xml = strFromU8(z['word/document.xml']);
    } catch { /* handled below */ }
    if (!xml) throw new Error('This Word file could not be opened. Save it again as .docx or PDF and try once more.');
    const body = xml.slice(xml.indexOf('<w:body'));
    const sheets: GridSheet[] = [];
    let paras: string[] = [];
    // "01/09/2025 - Transport - K150" typed as a line of text: split into cells at the dashes or tabs.
    const line = (t: string) => t.split(/\t+|\s+[-–—|]\s+|\s{3,}/).map((x) => x.trim());
    for (const b of wordBlocks(body)) {
        if (b.kind === 'p') { paras.push(...wordText(b.xml).split('\n').map((x) => x.trim()).filter(Boolean)); continue; }
        const inner = b.xml.slice(b.xml.indexOf('>') + 1);
        const rows: string[][] = [];
        for (const tr of splitTop(inner, 'tr')) {
            const row: string[] = [];
            for (const tc of splitTop(tr.slice(tr.indexOf('>') + 1), 'tc')) {
                row.push(wordText(tc).replace(/\s*\n\s*/g, ' ').trim());
                const span = +(tc.match(/<w:gridSpan w:val="(\d+)"/)?.[1] ?? 1);
                for (let i = 1; i < span; i++) row.push('');
            }
            rows.push(row);
        }
        const above = paras.slice(-3); paras = [];
        if (rows.length) sheets.push({ name: sheetName(above[0] ?? '', `Table ${sheets.length + 1}`), rows: [...above.map((p) => [p]), ...rows] });
    }
    if (!sheets.length && paras.length) sheets.push({ name: sheetName(paras[0], 'Document'), rows: paras.map(line) });
    return unique(sheets);
}

function splitTop(xml: string, tag: string): string[] {
    const re = new RegExp(`<(/?)w:${tag}(?=[\\s>])[^>]*>`, 'g');
    const out: string[] = []; let depth = 0, start = 0, m: RegExpExecArray | null;
    while ((m = re.exec(xml))) {
        if (!m[1]) { if (!depth) start = m.index; depth++; } else { depth--; if (!depth) out.push(xml.slice(start, re.lastIndex)); }
    }
    return out;
}

// ─── PDF ──────────────────────────────────────────────────────────────────────────────────────────

interface Seg { x0: number; x1: number; text: string }
interface Line { y: number; h: number; segs: Seg[]; page: number }

async function pdfLines(buf: Uint8Array): Promise<{ lines: Line[]; pages: number } | null> {
    let getDocumentProxy: (data: Uint8Array) => Promise<any>;
    // If the host can't load the library, the AI reader still gets its turn.
    try { ({ getDocumentProxy } = await import('unpdf')); } catch (e) { console.error('[SmartImport] PDF library did not load', e); return null; }
    let pdf: any;
    try { pdf = await getDocumentProxy(buf); }
    catch (e: any) {
        if (/password/i.test(`${e?.name} ${e?.message}`)) throw new Error('This PDF is locked with a password. Open it, print or save it as a new PDF without the password, and try again.');
        throw new Error('This PDF is damaged and could not be opened.');
    }
    const lines: Line[] = [];
    let chars = 0;
    for (let p = 1; p <= pdf.numPages; p++) {
        const items = ((await (await pdf.getPage(p)).getTextContent()).items as any[]).filter((i) => typeof i.str === 'string' && i.str.trim());
        const parts = items.map((i) => ({ x0: i.transform[4], x1: i.transform[4] + i.width, y: i.transform[5], h: Math.abs(i.transform[3]) || i.height || 8, text: i.str }));
        chars += parts.reduce((n, i) => n + i.text.length, 0);
        parts.sort((a, b) => b.y - a.y || a.x0 - b.x0);
        const page: { y: number; h: number; parts: typeof parts }[] = [];
        for (const it of parts) { const l = page[page.length - 1]; if (l && Math.abs(l.y - it.y) < Math.max(2, it.h * 0.4)) l.parts.push(it); else page.push({ y: it.y, h: it.h, parts: [it] }); }
        for (const l of page) {
            const segs: Seg[] = [];
            for (const it of l.parts.sort((a, b) => a.x0 - b.x0)) {
                const last = segs[segs.length - 1], gap = last ? it.x0 - last.x1 : 0;
                if (last && gap < l.h * 0.6) { last.text += (gap > l.h * 0.12 ? ' ' : '') + it.text; last.x1 = Math.max(last.x1, it.x1); }
                else segs.push({ x0: it.x0, x1: it.x1, text: it.text });
            }
            lines.push({ y: l.y, h: l.h, segs, page: p });
        }
    }
    // A scan has pages but (almost) no text.
    return chars < 20 * pdf.numPages ? null : { lines, pages: pdf.numPages };
}

/** Where the columns are: strips of the page that table lines leave empty are the gaps between them. */
function columnsOf(lines: Line[]): [number, number][] {
    const table = lines.filter((l) => l.segs.length >= 2);
    if (!table.length) return [];
    const width = Math.ceil(Math.max(...table.flatMap((l) => l.segs.map((s) => s.x1)))) + 2;
    const cover = new Array(width).fill(0);
    for (const l of table) for (const s of l.segs) for (let x = Math.max(0, Math.floor(s.x0)); x <= Math.min(width - 1, Math.ceil(s.x1)); x++) cover[x]++;
    const stray = Math.floor(table.length * 0.01);
    const cols: [number, number][] = [];
    let start = -1;
    for (let x = 0; x <= width; x++) {
        const on = x < width && cover[x] > stray;
        if (on && start < 0) start = x;
        if (!on && start >= 0) { cols.push([start, x]); start = -1; }
    }
    return cols;
}

async function readPdf(buf: Uint8Array): Promise<Grid | null> {
    const got = await pdfLines(buf);
    if (!got) return null;
    // Page headers and footers repeat on every page ("Page 3 - Statement generated…").
    const count = new Map<string, number>();
    const plain = (l: Line) => l.segs.map((s) => s.text).join(' ').replace(/\d+/g, '#').trim();
    for (const l of got.lines) if (l.segs.length === 1) count.set(plain(l), (count.get(plain(l)) ?? 0) + 1);
    const lines = got.lines.filter((l) => !(l.segs.length === 1 && got.pages > 1 && l.page > 1 && (count.get(plain(l)) ?? 0) >= got.pages - 1 && (count.get(plain(l)) ?? 0) > 1) && !/^page #( of #)?( .*)?$/i.test(plain(l)));

    // Pages that fit the same columns are one table; a page laid out differently starts a new one.
    const groups: { cols: [number, number][]; lines: Line[] }[] = [];
    for (let p = 1; p <= got.pages; p++) {
        const page = lines.filter((l) => l.page === p);
        if (!page.length) continue;
        const g = groups[groups.length - 1];
        const fits = g && page.filter((l) => l.segs.length >= 2).every((l) => l.segs.every((s) => g.cols.filter(([a, b]) => Math.min(b, s.x1) - Math.max(a, s.x0) > 3).length === 1));
        if (fits) { g.lines.push(...page); g.cols = columnsOf(g.lines); } else groups.push({ cols: columnsOf(page), lines: page });
    }
    const sheets: GridSheet[] = [];
    for (const g of groups) {
        const rows: string[][] = []; let prev: Line | null = null;
        const colOf = (s: Seg) => { let best = 0, most = -Infinity; g.cols.forEach(([a, b], i) => { const o = Math.min(b, s.x1) - Math.max(a, s.x0); if (o > most) { most = o; best = i; } }); return best; };
        for (const l of g.lines) {
            const row: string[] = Array(Math.max(1, g.cols.length)).fill('');
            if (l.segs.length === 1 && (!g.cols.length || l.segs[0].x1 - l.segs[0].x0 > (g.cols[colOf(l.segs[0])][1] - g.cols[colOf(l.segs[0])][0]) * 1.2)) row[0] = l.segs[0].text;
            else for (const s of l.segs) { const c = colOf(s); row[c] = row[c] ? `${row[c]} ${s.text}` : s.text; }
            // The rest of a description that wrapped: one piece of text, close under a line that has several cells.
            const only = row.map((c, i) => (c.trim() ? i : -1)).filter((i) => i >= 0);
            const last = rows[rows.length - 1];
            if (last && prev && only.length === 1 && only[0] > 0 && prev.page === l.page && prev.y - l.y < l.h * 1.7 && last[only[0]] && last.filter((c) => c.trim()).length >= 2 && !/^[\d.,()\s-]+$/.test(row[only[0]])) {
                last[only[0]] += ` ${row[only[0]].trim()}`; prev = l; continue;
            }
            rows.push(row.map((c) => c.trim())); prev = l;
        }
        const title = rows.find((r) => r.filter(Boolean).length === 1)?.find(Boolean);
        sheets.push({ name: sheetName(title ?? '', groups.length > 1 ? `Table ${sheets.length + 1}` : 'Document'), rows });
    }
    return sheets.length ? unique(sheets) : null;
}
