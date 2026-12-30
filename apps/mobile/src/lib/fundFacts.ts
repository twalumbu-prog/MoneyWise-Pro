import type { FundPoint } from '../hooks/useFundSeries';

/**
 * The facts a fund company publishes arrive as plain lines (see describe() in apps/api/src/services/fundFeeds.service.ts). This sorts them
 * under headings. Any line it doesn't recognise is kept in `other`, so nothing the company said is ever dropped, and nothing is added.
 */
export interface FundFacts {
    manager?: string; trustee?: string; custodian?: string; regulator?: string;
    minimum?: string; period?: string; valued?: string; priced?: string; income?: string;
    fees: { label: string; value: string }[];
    assets: { name: string; text?: string }[];
    other: string[];
}

export function parseFundFacts(description?: string | null): FundFacts {
    const f: FundFacts = { fees: [], assets: [], other: [] };
    for (const raw of (description ?? '').split('\n')) {
        const line = raw.trim();
        if (!line) continue;
        let m: RegExpMatchArray | null;
        if ((m = line.match(/^Managed by (.+?)\.$/))) f.manager = m[1];
        else if ((m = line.match(/^Trustee: (.+?)\.(?: Custodian: (.+?)\.)?$/))) { f.trustee = m[1]; f.custodian = m[2]; }
        else if ((m = line.match(/^Regulated by (?:the )?(.+?)\.$/))) f.regulator = m[1];
        else if ((m = line.match(/^Minimum investment (K[\d,.]*\d)(?: for (.+?))?\.$/))) { f.minimum = m[1]; f.period = m[2]?.toLowerCase(); }
        else if ((m = line.match(/^Fees: (.+)\.$/))) {
            f.fees = m[1].split(', ').map((p) => {
                const at = p.lastIndexOf(' ');
                return { label: p.slice(0, at), value: p.slice(at + 1) };
            });
        }
        else if ((m = line.match(/^Valued (.+?), priced (.+?)\.$/))) { f.valued = m[1]; f.priced = m[2]; }
        else if ((m = line.match(/^Income is (.+?)\.$/))) f.income = m[1];
        else if ((m = line.match(/^Invests in: (.+?)\.$/))) f.assets = m[1].split(', ').map((name) => ({ name }));
        else {
            const asset = f.assets.find((a) => line.startsWith(`${a.name}: `));
            if (asset) asset.text = line.slice(asset.name.length + 2);
            else f.other.push(line);
        }
    }
    return f;
}

export const formatNav = (nav: number) => `K${nav.toFixed(nav < 10 ? 4 : 2)}`;
export const formatDay = (d: string, year = true) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
/** "+4.21%" or "−2.50%", always with its sign. */
export const formatChange = (pct: number) => {
    const size = Math.abs(pct).toFixed(2);
    return `${size === '0.00' ? '' : pct > 0 ? '+' : '−'}${size}%`;
};
/** Green for up, red for down; both dark enough to read at small sizes on white. */
export const changeInk = (pct: number) => (Math.abs(pct) < 0.005 ? '#5B6472' : pct > 0 ? '#047857' : '#B91C1C');
export const changeBetween = (from: FundPoint, to: FundPoint) => (to.nav / from.nav - 1) * 100;

const DAY = 864e5;
export const dayNumber = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY);

/** Growth over about the last month, measured between two real prices; otherwise since the first price there is. */
export function recentChange(points: FundPoint[]): { pct: number; since: string } | null {
    if (points.length < 2) return null;
    const last = points[points.length - 1], end = dayNumber(last.date);
    const base = [...points].reverse().find((p) => end - dayNumber(p.date) >= 25 && end - dayNumber(p.date) <= 45)
        ?? points.find((p) => end - dayNumber(p.date) <= 45 && p !== last) ?? points[0];
    return { pct: changeBetween(base, last), since: base.date };
}
