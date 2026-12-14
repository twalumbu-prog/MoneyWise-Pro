import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { apiGet } from '../lib/api';
import { MetricsView, type Metrics as MetricsData } from '../components/MetricsView';

type Scope = MetricsData['scope'];
const TABS: [Scope, string][] = [['business', 'MoneyWise Pro'], ['personal', 'Personal']];
const REFRESH_MS = 60_000;

export default function Metrics() {
    const [scope, setScope] = useState<Scope>('business');
    const [byScope, setByScope] = useState<Partial<Record<Scope, MetricsData>>>({});
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const wanted = useRef(scope);
    wanted.current = scope;

    const load = useCallback(async (target: Scope, fresh = false) => {
        setLoading(true);
        try {
            const data = await apiGet<MetricsData>(`/admin/metrics/${target}${fresh ? '?fresh=1' : ''}`);
            setByScope((prev) => ({ ...prev, [target]: data }));
            if (wanted.current === target) setError(null);
        } catch (err: any) {
            if (wanted.current === target) setError(err?.message || 'Failed to load');
        } finally {
            setLoading(false);
        }
    }, []);

    // Keeps itself current while the tab is on screen.
    useEffect(() => {
        setError(null);
        load(scope);
        const tick = () => { if (!document.hidden) load(scope); };
        const timer = setInterval(tick, REFRESH_MS);
        document.addEventListener('visibilitychange', tick);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', tick);
        };
    }, [scope, load]);

    const data = byScope[scope];

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                    <h1 className="text-xl font-bold text-brand-navy">Metrics</h1>
                    <p className="text-sm text-slate-500">Who is using what · refreshes every minute · app activity can arrive a few minutes late</p>
                </div>
                <div className="flex items-center gap-3">
                    {data && <span className="text-xs text-slate-400">Updated {new Date(data.generatedAt).toLocaleTimeString()}</span>}
                    <button
                        onClick={() => load(scope, true)}
                        disabled={loading}
                        className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                    >
                        <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
                    </button>
                </div>
            </div>

            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1">
                {TABS.map(([key, label]) => (
                    <button
                        key={key}
                        onClick={() => setScope(key)}
                        className={`rounded-md px-4 py-1.5 text-sm font-medium ${scope === key ? 'bg-brand-navy text-white' : 'text-slate-500 hover:bg-slate-100'}`}
                    >
                        {label}
                    </button>
                ))}
            </div>

            {error && <div className="text-sm text-rose-600">{data ? `Could not refresh (${error}). Showing the last figures.` : error}</div>}
            {!data && !error && (
                <div className="flex items-center gap-2 text-sm text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin" /> Loading…
                </div>
            )}
            {data && <MetricsView data={data} />}
        </div>
    );
}
