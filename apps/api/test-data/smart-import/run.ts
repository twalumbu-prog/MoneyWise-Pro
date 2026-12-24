/**
 * Runs every file in the Smart Import test library through the real reader and engine and scores it against catalogue.json.
 * No database. AI is off unless --ai is given (photos and scans need it).
 *   npm run test:smart-import:files            all cases
 *   npm run test:smart-import:files -- A07 C   only cases starting with A07 or C
 *   npm run test:smart-import:files -- --file /path/to/any.xlsx    show how any file is read (nothing is saved)
 *   … --file /path --dump                                          show the raw cells the reader found
 */
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import { initialState, applyOp } from '../../src/services/smartImport/state';
import { normalise } from '../../src/services/smartImport/normalise';
import { prepareGrid } from '../../src/services/smartImport/prepare';
import { readLocally } from '../../src/services/smartImport/readDocument';
import { gzipSync } from 'zlib';
import type { Grid, OrgContext, SessionState } from '../../src/services/smartImport/types';

// The browser's own spreadsheet reader (the web app is an ES module package, so it is compiled here).
const readWorkbook: (buf: Uint8Array, ext: string) => Grid['sheets'] = (() => {
    const src = fs.readFileSync(path.join(__dirname, '../../../web/src/components/smartImport/readWorkbook.ts'), 'utf8');
    const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
    const mod = { exports: {} as any }; new Function('module', 'exports', 'require', js)(mod, mod.exports, require);
    return mod.exports.readWorkbook;
})();

const args = process.argv.slice(2);
const useAi = args.includes('--ai'), verbose = args.includes('-v');
const only = args.filter((a) => !a.startsWith('-') && args[args.indexOf(a) - 1] !== '--file');

const ACC = (id: string, name: string, type: string) => ({ id, name, type, code: null });
const org = (): OrgContext => ({
    accounts: [ACC('sales', 'Sales Income', 'INCOME'), ACC('stock', 'Stock Purchases', 'EXPENSE'), ACC('rent', 'Rent', 'EXPENSE'), ACC('cap', 'Capital', 'EQUITY')],
    wallets: [{ key: 'CASH', name: 'Cash', kind: 'cash', coveredFrom: null }, { key: 'EXT:a', name: 'Airtel Money', kind: 'mobile', coveredFrom: null }, { key: 'EXT:z', name: 'Zanaco', kind: 'bank', coveredFrom: null }],
    existing: [], importedFingerprints: new Set(),
});

async function readAny(file: string): Promise<Grid> {
    const ext = path.extname(file).slice(1).toLowerCase(), buf = fs.readFileSync(file);
    if (['xlsx', 'xls', 'xlsm', 'csv', 'ods', 'txt'].includes(ext)) return { sheets: readWorkbook(new Uint8Array(buf), ext) as any };
    const g = await readLocally(buf, ext); if (g?.sheets?.length) return g;
    if (useAi) { const mime = ext === 'pdf' ? 'application/pdf' : `image/${ext === 'jpg' ? 'jpeg' : ext}`; return require('../../src/services/smartImport/ai').readDocument(buf.toString('base64'), mime); }
    throw new Error(ext === 'docx' ? 'Word files are not accepted' : 'Needs the AI reader');
}

const bag = (xs: string[]) => { const m = new Map<string, number>(); for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1); return m; };
function diff(want: string[], got: string[]) {
    const w = bag(want), g = bag(got), missing: string[] = [], extra: string[] = [];
    for (const [k, n] of w) for (let i = g.get(k) ?? 0; i < n; i++) missing.push(k);
    for (const [k, n] of g) for (let i = w.get(k) ?? 0; i < n; i++) extra.push(k);
    return { missing, extra };
}
const f2 = (n: any) => Number(n).toFixed(2);
const low = (s: any) => String(s ?? '').toLowerCase().trim();
const phone = (s: any) => String(s ?? '').replace(/\D/g, '').replace(/^260/, '0');

export interface Outcome { id: string; group: string; who: string; why: string; file: string; verdict: 'RIGHT' | 'ASKS' | 'WRONG' | 'REFUSED' | 'NEEDS AI'; problems: string[]; questions: string[]; ms: number; mb: number }

async function runCase(c: any): Promise<Outcome> {
    const e = c.expect, problems: string[] = [];
    const out: Outcome = { id: c.id, group: c.group, who: c.who, why: c.why, file: c.file, verdict: 'RIGHT', problems, questions: [], ms: 0, mb: 0 };
    let grid: Grid;
    try { grid = prepareGrid(await readAny(path.join(__dirname, 'files', c.file))); if (!grid.sheets.length) throw new Error('The file looks empty.'); }
    catch (x: any) { problems.push(x.message); out.verdict = e.refuse ? 'RIGHT' : c.needsAi && !useAi ? 'NEEDS AI' : 'REFUSED'; return out; }
    const ctx = org(), t0 = Date.now();
    let st: SessionState = initialState(grid, c.hint), n = normalise(grid, st, ctx);
    out.ms = Date.now() - t0;
    out.mb = gzipSync(JSON.stringify({ grid, state: st, normalised: n })).length / 1048576;
    const first = n;
    const asked = (p: string) => first.issues.some((i) => i.id.startsWith(p));
    out.questions = first.issues.map((i) => `[${i.severity}] ${i.title}`);
    // Answer the questions the case says a person would answer, then the wallet questions.
    for (const a of c.answers) {
        const q = n.issues.find((i) => i.id.startsWith(a.issue)), s = q?.suggestions.find((x) => x.label.startsWith(a.pick));
        if (s) { for (const op of s.ops) st = applyOp(st, op); n = normalise(grid, st, ctx); }
    }
    for (let g = 0; g < 12; g++) { const q = n.issues.find((i) => i.id.startsWith('wallet:')); const s = q?.suggestions.find((x) => x.label === 'A new wallet'); if (!s) break; for (const op of s.ops) st = applyOp(st, op); n = normalise(grid, st, ctx); }

    const live = n.records.filter((r) => r.status === 'ready' || r.status === 'check') as any[];
    const of = (t: string) => live.filter((r) => r.type === t);
    const cmp = (name: string, want: string[], got: string[]) => { const d = diff(want, got); if (d.missing.length) problems.push(`${name}: ${d.missing.length} missing, e.g. ${d.missing.slice(0, 3).join('; ')}`); if (d.extra.length) problems.push(`${name}: ${d.extra.length} that should not be there, e.g. ${d.extra.slice(0, 3).join('; ')}`); };

    if (e.refuse) { if (live.length) problems.push(`${live.length} records made from a file with nothing in it`); }
    else {
        const kinds = grid.sheets.map((s) => st.map.sheets.find((m) => m.sheet === s.name)!);
        if (e.kind && !kinds.some((m) => m.use && m.kind === e.kind)) problems.push(`read as ${kinds.map((m) => m.kind).join(', ')}, expected ${e.kind}`);
        for (const [s, kd] of Object.entries(e.kinds ?? {})) { const m = kinds.find((x) => x.sheet === s); if (m && m.kind !== kd && (kd !== 'ignore' || n.records.some((r) => r.src.sheet === s))) problems.push(`sheet ${s} read as ${m.kind}, expected ${kd}`); }
        const mv = (r: any) => `${r.date === '?' || !r.date || (r.status === 'check' && /date|year/i.test(r.reason || '')) ? '?' : r.date} ${f2(r.amount)} ${r.direction}`;
        const expectsRecords = ['moves', 'balances', 'periods', 'journals', 'parties', 'products'].some((k) => e[k]);
        if (expectsRecords) {
            cmp('money rows', (e.moves ?? []).map((m: any) => `${m[0]} ${f2(m[1])} ${m[2]}`), of('movement').filter((r) => !r.opening).map(mv));
            const op = of('movement').filter((r) => r.opening);
            cmp('opening balances', (e.opening ?? []).map((o: any) => f2(o[1])), op.map((r) => f2(r.amount)));
            cmp('balances', (e.balances ?? []).map((b: any) => `${low(b[0])} ${b[1]} ${f2(b[2])} ${b[3]}`), of('balance').map((r) => `${low(r.account)} ${r.date} ${f2(r.amount)} ${r.accountType}`));
            cmp('period totals', (e.periods ?? []).map((b: any) => `${low(b[0])} ${b[1]} ${f2(b[2])} ${b[3]}`), of('period_total').map((r) => `${low(r.account)} ${r.end} ${f2(r.amount)} ${r.accountType}`));
            cmp('journals', (e.journals ?? []).map((j: any) => `${j[0]} ${j[1]} lines ${f2(j[2])}`), of('journal').map((r) => `${r.date} ${r.lines.length} lines ${f2(r.lines.reduce((s: number, l: any) => s + l.debit, 0))}`));
            cmp('people', (e.parties ?? []).map((p: any) => `${low(p[0])} ${phone(p[1])}`), of('party').map((r) => `${low(r.fields.name)} ${phone(r.fields.phone)}`));
            const { money } = require('../../src/services/smartImport/parse');
            cmp('products', (e.products ?? []).map((p: any) => `${low(p[0])} ${p[1] ?? '-'}`), of('product').map((r) => `${low(r.fields.name)} ${r.fields.price ? money(r.fields.price) : '-'}`));
            if (e.partyKind && of('party').some((r) => r.partyKind !== e.partyKind)) problems.push(`people read as ${of('party')[0]?.partyKind}, expected ${e.partyKind}`);
        } else if (first.records.some((r) => r.status === 'ready')) problems.push(`${first.records.filter((r) => r.status === 'ready').length} records ready to import before the question is answered`);
        for (const t of e.text ?? []) if (!live.some((r) => String(r.description ?? r.fields?.name).includes(t))) problems.push(`text "${t}" was changed`);
        if (e.asks && !e.asks.some(asked)) problems.push(`should point out: ${e.asks.join(' or ')}`);
        if (e.alarms === false) for (const x of n.checks.filter((x) => !x.ok).slice(0, 2)) problems.push(`false alarm: ${x.label}: ${x.detail}`);
        if (e.maxMs && out.ms > e.maxMs) problems.push(`took ${out.ms} ms (limit ${e.maxMs})`);
        if (e.maxMb && out.mb > e.maxMb) problems.push(`the page would receive ${out.mb.toFixed(1)} MB (host limit ${e.maxMb})`);
        // Nothing the engine sees as money may fall outside "recorded + left out".
        const s = n.summary; for (const k of ['moneyIn', 'moneyOut'] as const) if (Math.abs(s[k].file - s[k].recorded - s[k].leftOut) > 0.01) problems.push(`tie-out broken: ${k}`);
    }
    if (problems.length) {
        const flagged = first.issues.some((i) => (i.severity === 'block' || i.severity === 'check') && !/^(wallet:|account)/.test(i.id)) || (!live.length && !e.refuse);
        out.verdict = flagged ? 'ASKS' : 'WRONG';
    }
    return out;
}

async function inspect(file: string) {
    if (args.includes('--dump')) {
        for (const sh of prepareGrid(await readAny(file)).sheets) {
            console.log(`\n## ${sh.name} (${sh.rows.length} rows)`);
            sh.rows.forEach((r, i) => { if ((i < 27 || i > sh.rows.length - 55) && r.some(Boolean)) console.log(i, JSON.stringify(r.map((c) => String(c).slice(0, 24))).slice(0, 420)); });
        }
        return;
    }
    const grid = prepareGrid(await readAny(file)), st = initialState(grid), t = Date.now(), n = normalise(grid, st, org());
    for (const m of st.map.sheets) {
        const g = grid.sheets.find((s) => s.name === m.sheet)!;
        console.log(`\n== ${m.sheet}: ${m.kind} | ${g.rows.length} rows | year ${m.year} | header row ${m.headerRow === null ? '-' : m.headerRow + 1} | ${Math.round(m.confidence * 100)}%`);
        console.log('   ' + Object.entries(m.columns).filter(([, c]) => c.role !== 'ignore').map(([c, x]) => `${x.header || '#' + c}=${x.role}`).join(', '));
    }
    console.log(`\n${Date.now() - t} ms`, JSON.stringify(n.summary, null, 1));
    for (const c of n.checks.filter((x) => !x.ok).slice(0, 12)) console.log('CHECK FAILS', c.label, '-', c.detail);
    for (const i of n.issues.slice(0, 25)) console.log(`[${i.severity}] ${i.title} - ${i.detail}`);
    if (verbose) for (const r of n.records.slice(0, 15)) console.log(JSON.stringify(r));
}

(async () => {
    const fi = args.indexOf('--file');
    if (fi >= 0) return inspect(args[fi + 1]);
    const { cases } = JSON.parse(fs.readFileSync(path.join(__dirname, 'catalogue.json'), 'utf8'));
    const outs: Outcome[] = [];
    for (const c of cases) {
        if (only.length && !only.some((o) => c.id.startsWith(o))) continue;
        let o: Outcome;
        try { o = await runCase(c); } catch (x: any) { o = { id: c.id, group: c.group, who: c.who, why: c.why, file: c.file, verdict: 'WRONG', problems: [`crashed: ${x.message}`], questions: [], ms: 0, mb: 0 }; }
        outs.push(o);
        if (o.verdict !== 'RIGHT' || verbose) { console.log(`${o.verdict.padEnd(8)} ${o.id} ${c.why}`); for (const p of o.problems) console.log(`           - ${p}`); if (verbose) for (const q of o.questions) console.log(`           ? ${q}`); }
    }
    const count = (v: string) => outs.filter((o) => o.verdict === v).length;
    console.log(`\n${outs.length} files: ${count('RIGHT')} right, ${count('ASKS')} asks, ${count('WRONG')} silently wrong, ${count('REFUSED')} refused, ${count('NEEDS AI')} need the AI reader`);
    const w = args.find((a) => a.startsWith('--out=')); if (w) fs.writeFileSync(w.slice(6), JSON.stringify(outs, null, 1));
    if (count('WRONG') || count('REFUSED') || count('ASKS')) process.exitCode = 1;
})();
