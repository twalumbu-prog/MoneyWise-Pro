import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Banknote, BookOpenCheck, ChevronDown, FileText, HandCoins, PencilLine, Plus, Receipt, SendHorizontal, ShoppingCart, Wallet } from 'lucide-react';

type Item = { label: string; hint: string; icon: React.ElementType; to?: string; onClick?: () => void; show?: boolean };

/** The "New" button on the business Home page: one place to start any kind of transaction. */
export const NewMenu: React.FC<{ canPost: boolean; onJournal: () => void }> = ({ canPost, onJournal }) => {
    const navigate = useNavigate();
    const [open, setOpen] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    const button = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        if (!open) return;
        const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
        const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
        document.addEventListener('mousedown', away);
        document.addEventListener('keydown', key);
        return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key); };
    }, [open]);

    const groups: { title: string; items: Item[] }[] = [
        { title: 'Sales', items: [
            { label: 'Cash sale', hint: 'Take a payment now', icon: ShoppingCart, to: '/sales/new' },
            { label: 'Credit sale', hint: 'Invoice now, get paid later', icon: FileText, to: '/sales/new?mode=credit' },
            { label: 'E-invoice', hint: 'Send a link the customer pays online', icon: SendHorizontal, to: '/sales/new?mode=link' },
        ] },
        { title: 'Money out', items: [
            { label: 'Expense requisition', hint: 'Ask for funds', icon: Receipt, to: '/requisitions/new' },
            { label: 'Expense', hint: 'Already paid from an outside account', icon: Banknote, to: '/manual-entry?direction=out' },
            { label: 'Staff loan', hint: 'Recovered from payroll', icon: HandCoins, to: '/requisitions/new?type=LOAN' },
            { label: 'Salary advance', hint: 'Pay part of a salary early', icon: Wallet, to: '/requisitions/new?type=ADVANCE' },
        ] },
        { title: 'Records', items: [
            { label: 'Money received', hint: 'Paid into an outside account', icon: PencilLine, to: '/manual-entry' },
            { label: 'Journal entry', hint: 'Post debits and credits', icon: BookOpenCheck, onClick: onJournal, show: canPost },
        ] },
    ];

    const choose = (item: Item) => {
        setOpen(false);
        if (item.onClick) item.onClick();
        else navigate(item.to!);
    };

    return (
        <div ref={root} className="relative">
            <button ref={button} type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-1.5 rounded-xl bg-[#006AFF] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0059D8]">
                <Plus size={16} /> New <ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
            {open && (
                <div role="menu" aria-label="New transaction" className="absolute right-0 top-full z-50 mt-2 max-h-[70vh] w-72 overflow-y-auto rounded-2xl border border-[#E8EEF8] bg-white p-2 shadow-xl">
                    {groups.map((g) => (
                        <div key={g.title} role="group" aria-label={g.title} className="border-t border-gray-100 py-1 first:border-t-0">
                            <p className="px-3 pb-1 pt-1.5 text-[11px] font-bold uppercase tracking-wide text-gray-400">{g.title}</p>
                            {g.items.filter((i) => i.show !== false).map((item) => (
                                <button key={item.label} role="menuitem" type="button" onClick={() => choose(item)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-[#F8FAFD] focus-visible:bg-[#F8FAFD]">
                                    <item.icon size={17} className="shrink-0 text-[#111827]" />
                                    <span className="min-w-0">
                                        <span className="block text-sm font-semibold text-gray-900">{item.label}</span>
                                        <span className="block text-xs text-gray-500">{item.hint}</span>
                                    </span>
                                </button>
                            ))}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};
