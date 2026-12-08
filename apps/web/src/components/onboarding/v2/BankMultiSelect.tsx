import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, Search, X } from 'lucide-react';
import { BankAvatar } from '../../BankSelect';

/** Banks licensed in Zambia (Bank of Zambia list). Logos come from BankAvatar's name matching. */
export const ZAMBIAN_BANKS = [
    'Zanaco',
    'Absa Bank',
    'Stanbic Bank',
    'FNB Zambia',
    'Standard Chartered',
    'Access Bank',
    'Indo-Zambia Bank',
    'ZICB',
    'Ecobank',
    'United Bank for Africa (UBA)',
    'First Capital Bank',
    'First Alliance Bank',
    'AB Bank',
    'Bank of China',
    'Citibank',
    'Investrust Bank',
    'NatSave',
    'ZNBS',
];

/** Saved answers are one text value ("Zanaco, FNB Zambia"); split it back into names. */
export const splitBanks = (s: string): string[] => s.split(',').map((x) => x.trim()).filter(Boolean);

/** A dropdown of Zambian banks with their logos; pick as many as apply, or add one that isn't listed. */
export const BankMultiSelect: React.FC<{ value: string[]; onChange: (v: string[]) => void }> = ({ value, onChange }) => {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const boxRef = useRef<HTMLDivElement>(null);
    const searchRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (!open) return;
        const close = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) { setOpen(false); setQuery(''); } };
        const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); setQuery(''); } };
        document.addEventListener('mousedown', close);
        document.addEventListener('keydown', esc);
        setTimeout(() => searchRef.current?.focus(), 30);
        return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
    }, [open]);

    const has = (name: string) => value.some((v) => v.toLowerCase() === name.toLowerCase());
    const toggle = (name: string) => onChange(has(name) ? value.filter((v) => v.toLowerCase() !== name.toLowerCase()) : [...value, name]);

    // Banks typed in before (or added here) that aren't on the list still show, ticked.
    const all = [...ZAMBIAN_BANKS, ...value.filter((v) => !ZAMBIAN_BANKS.some((b) => b.toLowerCase() === v.toLowerCase()))];
    const q = query.trim().toLowerCase();
    const shown = q ? all.filter((b) => b.toLowerCase().includes(q)) : all;
    const canAdd = q.length > 1 && !all.some((b) => b.toLowerCase() === q);

    return (
        <div ref={boxRef} className="mw-font-dmsans relative">
            <div
                role="button"
                tabIndex={0}
                aria-haspopup="listbox"
                aria-expanded={open}
                onClick={() => setOpen((o) => !o)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen((o) => !o); } }}
                className={`flex min-h-[52px] w-full cursor-pointer items-center gap-2 rounded-[20px] border bg-white px-3 py-2 text-left transition-colors ${open ? 'border-black' : 'border-[#ECEDF1] hover:border-gray-300'}`}
            >
                <div className="flex flex-1 flex-wrap gap-1.5">
                    {value.length === 0 && <span className="px-1 text-[15px] text-gray-300">Choose your banks</span>}
                    {value.map((b) => (
                        <span key={b} className="flex items-center gap-1.5 rounded-full border border-[#ECEDF1] bg-[#F7F8FA] py-1 pl-1 pr-2 text-[13px] font-medium text-gray-800">
                            <BankAvatar name={b} size={20} />
                            {b}
                            <button
                                type="button"
                                aria-label={`Remove ${b}`}
                                onClick={(e) => { e.stopPropagation(); toggle(b); }}
                                className="rounded-full p-0.5 text-gray-400 hover:bg-gray-200 hover:text-gray-700"
                            >
                                <X className="h-3 w-3" />
                            </button>
                        </span>
                    ))}
                </div>
                <ChevronDown className={`h-4 w-4 shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} />
            </div>

            {open && (
                <div className="absolute left-0 right-0 top-full z-50 mt-2 overflow-hidden rounded-2xl border border-[#ECEDF1] bg-white shadow-xl shadow-black/10">
                    <div className="border-b border-gray-100 p-2.5">
                        <div className="flex items-center gap-2 rounded-xl bg-[#F4F5F7] px-3 py-2">
                            <Search className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                            <input
                                ref={searchRef}
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                onKeyDown={(e) => { if (e.key === 'Enter' && canAdd) { e.preventDefault(); toggle(query.trim()); setQuery(''); } }}
                                maxLength={60}
                                placeholder="Search banks"
                                className="flex-1 bg-transparent text-[14px] text-gray-900 placeholder-gray-400 focus:outline-none"
                            />
                        </div>
                    </div>
                    <ul role="listbox" aria-multiselectable className="max-h-64 overflow-y-auto p-1.5">
                        {shown.map((b) => {
                            const on = has(b);
                            return (
                                <li
                                    key={b}
                                    role="option"
                                    aria-selected={on}
                                    onClick={() => toggle(b)}
                                    className={`flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 transition-colors ${on ? 'bg-[#0B57D0]/[0.06]' : 'hover:bg-gray-50'}`}
                                >
                                    <BankAvatar name={b} size={28} />
                                    <span className="flex-1 truncate text-[14px] font-medium text-gray-900">{b}</span>
                                    <span className={`flex h-5 w-5 items-center justify-center rounded-md border ${on ? 'border-black bg-black text-white' : 'border-gray-300'}`}>
                                        {on && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                                    </span>
                                </li>
                            );
                        })}
                        {canAdd && (
                            <li
                                role="option"
                                aria-selected={false}
                                onClick={() => { toggle(query.trim()); setQuery(''); }}
                                className="flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 text-[14px] font-medium text-gray-700 hover:bg-gray-50"
                            >
                                <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#F4F5F7]"><Plus className="h-4 w-4" /></span>
                                Add “{query.trim()}”
                            </li>
                        )}
                        {shown.length === 0 && !canAdd && <li className="px-3 py-3 text-center text-[13px] text-gray-400">No banks found</li>}
                    </ul>
                </div>
            )}
        </div>
    );
};
