import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { JournalEntryModal } from '../accounting/JournalEntryModal';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Banknote, BookOpenCheck, FileText, HandCoins, Inbox, PencilLine, Plus, SendHorizontal, ShoppingCart, TrendingUp, Users, Wallet } from 'lucide-react';

type Item = { label: string; hint: string; icon: React.ElementType; to?: string; onClick?: () => void; show?: boolean; tour?: string };

const EASE_OUT: [number, number, number, number] = [0.215, 0.61, 0.355, 1];

export type CreateKey = 'requisition' | 'advance' | 'loan' | 'payroll' | 'invest';

/**
 * The "New" button, the same wherever it appears (Home and every Inbox tab): one place to start any kind of
 * transaction. The menu moves like Animate UI's Combobox: it scales up from the button, its rows follow one after
 * another out of a blur, and one highlight glides between them.
 *
 * Requests open in the Inbox, where their forms live; the Inbox passes onCreate to open them where it is.
 */
export const NewMenu: React.FC<{ onCreate?: (key: CreateKey) => void }> = ({ onCreate }) => {
    const navigate = useNavigate();
    const { userRole } = useAuth();
    const isCashHandler = ['CASHIER', 'ACCOUNTANT', 'ADMIN'].includes(userRole || '');
    const canPost = userRole === 'ACCOUNTANT' || userRole === 'ADMIN';
    const [journalOpen, setJournalOpen] = useState(false);
    const create = (key: CreateKey) => (onCreate ? onCreate(key) : navigate('/requisitions', { state: { create: key } }));
    const [open, setOpen] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    const button = useRef<HTMLButtonElement>(null);
    const reduced = useReducedMotion();
    const [highlight, setHighlight] = useState<{ top: number; height: number } | null>(null);
    const mark = (el: HTMLElement) => setHighlight({ top: el.offsetTop, height: el.offsetHeight });
    const arrows = (e: React.KeyboardEvent) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        if (!open) { setOpen(true); return; }
        const items = Array.from(root.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? []);
        if (!items.length) return;
        const at = items.indexOf(document.activeElement as HTMLElement);
        const step = e.key === 'ArrowDown' ? 1 : -1;
        items[at < 0 ? (step > 0 ? 0 : items.length - 1) : (at + step + items.length) % items.length].focus();
    };

    useEffect(() => {
        if (!open) { setHighlight(null); return; }
        const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node) && !(e.target as Element).closest?.('[data-tour-card]')) setOpen(false); };
        const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
        document.addEventListener('mousedown', away);
        document.addEventListener('keydown', key);
        return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key); };
    }, [open]);

    const groups: { title: string; items: Item[] }[] = [
        { title: 'Sales', items: [
            { label: 'Cash sale', hint: 'Take a payment now', icon: ShoppingCart, to: '/sales/new', show: isCashHandler, tour: 'new-cash-sale' },
            { label: 'Credit sale', hint: 'Invoice now, get paid later', icon: FileText, to: '/sales/new?mode=credit', show: isCashHandler, tour: 'new-credit-sale' },
            { label: 'E-invoice', hint: 'Send a link the customer pays online', icon: SendHorizontal, to: '/sales/new?mode=link', show: userRole === 'ADMIN' },
        ] },
        { title: 'Money out', items: [
            { label: 'Expense requisition', hint: 'Ask for funds', icon: Inbox, onClick: () => create('requisition'), tour: 'new-expense-requisition' },
            { label: 'Expense', hint: 'Already paid from an outside account', icon: Banknote, to: '/manual-entry?direction=out', show: isCashHandler, tour: 'new-expense' },
            { label: 'Salary advance', hint: 'Pay part of a salary early', icon: Wallet, onClick: () => create('advance') },
            { label: 'Staff loan', hint: 'Recovered from payroll', icon: HandCoins, onClick: () => create('loan') },
            { label: 'Payroll requisition', hint: 'Pay many people from a spreadsheet', icon: Users, onClick: () => create('payroll'), show: userRole !== 'REQUESTOR' },
            { label: 'Invest', hint: 'Grow your money with our partners', icon: TrendingUp, onClick: () => create('invest') },
        ] },
        { title: 'Records', items: [
            { label: 'Money received', hint: 'Paid into an outside account', icon: PencilLine, to: '/manual-entry', show: isCashHandler },
            { label: 'Journal entry', hint: 'Post debits and credits', icon: BookOpenCheck, onClick: () => setJournalOpen(true), show: canPost },
        ] },
    ];

    const choose = (item: Item) => {
        setOpen(false);
        if (item.onClick) item.onClick();
        else navigate(item.to!);
    };

    const shown = groups.map((g) => ({ ...g, items: g.items.filter((i) => i.show !== false) })).filter((g) => g.items.length);
    // Rows (headings included) come in 33ms apart, closer together past ten of them.
    const count = shown.reduce((n, g) => n + g.items.length + 1, 0);
    const gap = 0.033 * Math.min(1, Math.sqrt(10 / count));
    let row = 0;
    const enter = () => {
        const delay = row++ * gap;
        return reduced ? {} : {
            initial: { opacity: 0, x: 8, filter: 'blur(4px)' },
            animate: { opacity: 1, x: 0, filter: 'blur(0px)' },
            transition: { duration: 0.3, ease: EASE_OUT, delay },
        };
    };

    return (
        <div ref={root} className="relative" onKeyDown={arrows}>
            <button ref={button} type="button" data-tour-target="new-menu" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex h-8 items-center gap-2 rounded-lg bg-[#0B57D0] pl-4 pr-3 text-xs font-bold text-white transition-opacity hover:opacity-90">
                New <Plus size={14} />
            </button>
            <AnimatePresence>
                {open && (
                    <motion.div
                        role="menu"
                        aria-label="New transaction"
                        initial={{ opacity: 0, scale: reduced ? 1 : 0.9 }}
                        animate={{ opacity: 1, scale: 1, transition: { duration: 0.22, ease: EASE_OUT, opacity: { duration: 0.1 } } }}
                        exit={{ opacity: 0, scale: reduced ? 1 : 0.9, transition: { duration: 0.22, ease: EASE_OUT } }}
                        style={{ transformOrigin: 'top right' }}
                        className="absolute right-0 top-full z-50 mt-2 max-h-[70vh] w-72 overflow-y-auto rounded-2xl border border-[#E8EEF8] bg-white p-2 shadow-xl"
                    >
                        <div className="relative">
                            {highlight && (
                                <motion.span
                                    aria-hidden
                                    className="absolute inset-x-0 top-0 rounded-xl bg-[#EEF4FF]"
                                    initial={{ opacity: 0, y: highlight.top, height: highlight.height }}
                                    animate={{ opacity: 1, y: highlight.top, height: highlight.height }}
                                    transition={reduced ? { y: { duration: 0 }, height: { duration: 0 } } : { type: 'spring', stiffness: 500, damping: 40, opacity: { duration: 0.2, ease: 'easeInOut' } }}
                                />
                            )}
                            {shown.map((g) => (
                                <div key={g.title} role="group" aria-label={g.title} className="border-t border-gray-100 py-1 first:border-t-0">
                                    <motion.p {...enter()} className="px-3 pb-1 pt-1.5 text-[11px] font-bold uppercase tracking-wide text-gray-400">{g.title}</motion.p>
                                    {g.items.map((item) => (
                                        <motion.button {...enter()} key={item.label} role="menuitem" type="button" data-tour-target={item.tour} onClick={() => choose(item)}
                                            onPointerEnter={(e) => mark(e.currentTarget)} onFocus={(e) => mark(e.currentTarget)}
                                            className="relative flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left outline-none">
                                            <item.icon size={17} className="shrink-0 text-[#111827]" />
                                            <span className="min-w-0">
                                                <span className="block text-sm font-semibold text-gray-900">{item.label}</span>
                                                <span className="block text-xs text-gray-500">{item.hint}</span>
                                            </span>
                                        </motion.button>
                                    ))}
                                </div>
                            ))}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
            {journalOpen && <JournalEntryModal isOpen onClose={() => setJournalOpen(false)} />}
        </div>
    );
};
