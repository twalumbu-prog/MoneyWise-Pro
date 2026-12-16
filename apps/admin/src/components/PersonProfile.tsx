import { Check, X } from 'lucide-react';
import { TONE, type Profile } from './MetricsView';

/** One person's or company's numbers: what is working, what is holding them back and what to say to them. */
export function PersonProfile({ profile }: { profile: Profile }) {
    const max = Math.max(1, ...profile.features.map((f) => f.value));
    return (
        <div className="space-y-3 rounded-lg bg-brand-gray p-3 text-sm">
            <div className="rounded-lg border border-slate-200 bg-white p-3">
                <p className="font-semibold text-brand-navy">{profile.nudge}</p>
                <p className="mt-0.5 text-xs text-slate-500">{profile.contact}</p>
                {profile.blockers.length > 0 && (
                    <p className="mt-2 text-xs text-slate-600"><span className="font-medium">Holding them back:</span> {profile.blockers.join(' · ')}</p>
                )}
                <ul className="mt-2 flex flex-wrap gap-2">
                    {profile.signals.map((s) => (
                        <li key={s.label} className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${s.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 text-slate-500'}`}>
                            {s.ok ? <Check className="h-3 w-3" aria-label="Yes" /> : <X className="h-3 w-3" aria-label="No" />}
                            {s.label}
                        </li>
                    ))}
                </ul>
            </div>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                {profile.groups.map((g) => (
                    <div key={g.title} className="rounded-lg border border-slate-200 bg-white p-3">
                        <h4 className="text-xs font-semibold text-brand-navy">{g.title}</h4>
                        <dl className="mt-1">
                            {g.items.map((i, n) => (
                                <div key={n} className="flex justify-between gap-3 border-b border-slate-50 py-1 text-xs">
                                    <dt className="shrink-0 text-slate-500">{i.label}</dt>
                                    <dd className={`text-right font-medium ${i.tone ? TONE[i.tone] : 'text-brand-navy'}`}>{i.value}</dd>
                                </div>
                            ))}
                        </dl>
                    </div>
                ))}
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-3">
                <h4 className="text-xs font-semibold text-brand-navy">Features used (30 days)</h4>
                {profile.features.length === 0 ? <p className="mt-1 text-xs text-slate-400">None.</p> : (
                    <ul className="mt-2 grid gap-x-6 gap-y-1 md:grid-cols-2">
                        {profile.features.map((f) => (
                            <li key={f.label} className="flex items-center gap-2 text-xs">
                                <span className="w-44 shrink-0 truncate text-slate-600" title={f.label}>{f.label}</span>
                                <span className="flex-1"><span className="block h-2 rounded-r bg-brand-blue" style={{ width: `${(f.value / max) * 100}%` }} /></span>
                                <span className="w-8 text-right font-medium text-brand-navy">{f.value}</span>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
}
