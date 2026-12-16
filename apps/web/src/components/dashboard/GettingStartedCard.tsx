import React from 'react';
import { ChevronRight, TriangleAlert, Zap } from 'lucide-react';
import { CHECKLIST_ITEMS, type ChecklistKey, type GettingStarted } from 'core';

/**
 * Getting Started, the smaller card beside the big feature card on the business Home page: progress, the automation
 * score (last 30 days' money movement recorded without typing) and the next three things, each opening the same way
 * its feature card does. Items tick themselves when the real thing happens, never when a button is tapped.
 */
export const GettingStartedCard: React.FC<{
    list: { key: ChecklistKey; done: boolean }[];
    automation?: GettingStarted['automation'];
    onOpen: (key: ChecklistKey) => void;
    className?: string;
}> = ({ list, automation, onOpen, className = '' }) => {
    const done = list.filter((i) => i.done).length;
    const next = list.filter((i) => !i.done).slice(0, 3);
    const pct = list.length ? Math.round((done / list.length) * 100) : 0;
    const score = automation?.score;
    const r = 18, c = 2 * Math.PI * r;

    return (
        <section className={`flex flex-col rounded-[20px] border border-gray-200 bg-white p-4 ${className}`}>
            <div className="flex items-center gap-3">
                <svg width="44" height="44" viewBox="0 0 48 48" aria-label={`${pct}% set up`} role="img" className="shrink-0">
                    <circle cx="24" cy="24" r={r} fill="none" stroke="#EEF0F3" strokeWidth="5" />
                    <circle cx="24" cy="24" r={r} fill="none" stroke="#111" strokeWidth="5" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} transform="rotate(-90 24 24)" />
                    <text x="24" y="28" textAnchor="middle" fontSize="11" fontWeight="700" fill="#111">{pct}%</text>
                </svg>
                <div className="min-w-0 flex-1">
                    <h2 className="text-sm font-bold text-gray-900">Getting started</h2>
                    <p className="text-xs text-gray-500">{done} of {list.length} done</p>
                </div>
                {score !== null && score !== undefined && (
                    <span className="flex shrink-0 items-center gap-1 rounded-full bg-gray-50 px-2.5 py-1 text-xs font-bold text-gray-900" title={`Share of the last 30 days’ transactions recorded without typing: ${automation!.captured} of ${automation!.total}`}>
                        <Zap className="h-3.5 w-3.5" /> {score}% auto
                    </span>
                )}
            </div>
            <ul className="mt-3 flex min-h-0 flex-1 flex-col overflow-y-auto">
                {next.map(({ key }) => (
                    <li key={key} className="flex flex-1 border-t border-gray-100">
                        <button type="button" onClick={() => onOpen(key)} className="group flex w-full items-center gap-3 rounded-lg py-2.5 text-left hover:bg-[#F8FAFD]">
                            <TriangleAlert size={15} strokeWidth={2} className="shrink-0 text-red-500" aria-label="Not done yet" />
                            <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-gray-900">{CHECKLIST_ITEMS[key].title}</span>
                            <ChevronRight className="h-4 w-4 shrink-0 text-gray-400 group-hover:text-gray-900" />
                        </button>
                    </li>
                ))}
            </ul>
        </section>
    );
};
