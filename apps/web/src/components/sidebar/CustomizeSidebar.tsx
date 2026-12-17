import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, Reorder, useDragControls, useReducedMotion } from 'framer-motion';
import { GripVertical, Lock, RotateCcw } from 'lucide-react';
import { PIN_SPRING } from './motion';
import { SECTION_IDS, SECTION_TITLES, fromFlat, headerKey, moveByStep, toFlat, toggleHidden, type CatalogEntry, type SidebarLayout } from './sidebarLayout';

const EASE_OUT: [number, number, number, number] = [0.215, 0.61, 0.355, 1];
const WIDTH = 288;

export interface CustomizeItem extends CatalogEntry {
    label: string;
    icon: React.ComponentType<any>;
}

interface Props {
    /** The button it opens from: the menu cascades out beside it. */
    anchor: HTMLElement;
    items: CustomizeItem[];
    layout: SidebarLayout;
    onChange: (next: SidebarLayout) => void;
    onReset: () => void;
    onClose: () => void;
    /** The item being dragged or stepped, so the sidebar can draw it above the rest. */
    onMoving?: (id: string | null) => void;
}

/**
 * "Customize sidebar": tick what shows (right), drag to reorder, within a section or into another (handle, left).
 * Every change applies to the sidebar straight away. It moves like the New menu on Home.
 */
export const CustomizeSidebar: React.FC<Props> = ({ anchor, items, layout, onChange, onReset, onClose, onMoving }) => {
    const reduced = useReducedMotion();
    const box = useRef<HTMLDivElement>(null);
    const [place, setPlace] = useState<{ left: number; top: number; originY: number } | null>(null);
    const byId = new Map(items.map((i) => [i.id, i]));
    const flat = toFlat(layout);
    const gap = 0.055 * Math.min(1, Math.sqrt(10 / flat.length));

    useLayoutEffect(() => {
        const a = anchor.getBoundingClientRect();
        const height = box.current?.offsetHeight ?? 0;
        const top = Math.max(8, Math.min(a.top - 12, window.innerHeight - height - 8));
        setPlace({ left: Math.min(a.right + 12, window.innerWidth - WIDTH - 8), top, originY: a.top + a.height / 2 - top });
    }, [anchor]);

    useEffect(() => {
        box.current?.focus({ preventScroll: true });
        const away = (e: PointerEvent) => {
            const target = e.target as Node;
            if (!box.current?.contains(target) && !anchor.contains(target)) onClose();
        };
        const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { onClose(); anchor.focus(); } };
        document.addEventListener('pointerdown', away);
        document.addEventListener('keydown', key);
        window.addEventListener('resize', onClose);
        return () => {
            document.removeEventListener('pointerdown', away);
            document.removeEventListener('keydown', key);
            window.removeEventListener('resize', onClose);
        };
    }, [anchor, onClose]);

    // Rows come in one after another as the menu opens. They stay mounted while reordering, so it plays once.
    const enter = (index: number) => (reduced ? {} : {
        initial: { opacity: 0, x: 8, filter: 'blur(4px)' },
        animate: { opacity: 1, x: 0, filter: 'blur(0px)' },
        transition: { duration: 0.5, ease: EASE_OUT, delay: 0.1 + index * gap },
    });

    return createPortal(
        <motion.div
            ref={box}
            role="dialog"
            aria-label="Customize sidebar"
            tabIndex={-1}
            initial={{ opacity: 0, scale: reduced ? 1 : 0.9 }}
            animate={place ? { opacity: 1, scale: 1 } : undefined}
            exit={{ opacity: 0, scale: reduced ? 1 : 0.9 }}
            transition={{ duration: 0.32, ease: EASE_OUT }}
            style={{ position: 'fixed', width: WIDTH, left: place?.left ?? -9999, top: place?.top ?? 8, transformOrigin: `0 ${place?.originY ?? 0}px` }}
            className="z-[200] flex max-h-[calc(100vh-16px)] flex-col overflow-hidden rounded-2xl border border-[#E8EEF8] bg-white font-sans shadow-xl outline-none"
        >
            <div className="flex-shrink-0 border-b border-gray-100 px-4 pb-2.5 pt-3">
                <h2 className="text-[13px] font-bold text-gray-900">Customize sidebar</h2>
                <p className="text-[11px] text-gray-500">Tick what to show. Drag to reorder or move.</p>
            </div>

            <motion.div layoutScroll className="min-h-0 flex-1 overflow-y-auto p-2">
                <Reorder.Group as="div" axis="y" values={flat} onReorder={(next: string[]) => onChange(fromFlat(next, layout.hidden))}>
                    {flat.map((key, index) => {
                        const section = SECTION_IDS.find((s) => headerKey(s) === key);
                        if (section) {
                            return (
                                // Headings stay put; they only shift as items pass them.
                                <Reorder.Item as="div" key={key} value={key} drag={false} layout="position" transition={{ layout: PIN_SPRING }}>
                                    <motion.p {...enter(index)} className={`px-2 pb-1 text-[10px] font-bold uppercase tracking-widest text-gray-400 ${index ? 'mt-1 border-t border-gray-100 pt-2.5' : 'pt-1'}`}>
                                        {SECTION_TITLES[section]}
                                        {!layout.sections[section].length && <span className="ml-2 font-medium normal-case tracking-normal text-gray-300">drag items here</span>}
                                    </motion.p>
                                </Reorder.Item>
                            );
                        }
                        const item = byId.get(key);
                        if (!item) return null;
                        return (
                            <Row key={key} item={item} shown={!layout.hidden.includes(key)} motionProps={enter(index)} reduced={!!reduced}
                                onToggle={() => onChange(toggleHidden(layout, key, items))}
                                onStep={(step) => { onMoving?.(key); onChange(moveByStep(layout, key, step)); }}
                                onDragging={(on) => { if (on) onMoving?.(key); }} />
                        );
                    })}
                </Reorder.Group>
            </motion.div>

            <button type="button" onClick={onReset} className="flex flex-shrink-0 items-center gap-2 border-t border-gray-100 px-4 py-2.5 text-[12px] font-semibold text-gray-500 hover:bg-[#F8FAFD] hover:text-gray-900">
                <RotateCcw size={13} /> Reset to default
            </button>
        </motion.div>,
        document.body,
    );
};

/**
 * The tick box, with Animate UI's checkbox motion as on the mobile app's account chooser: ticking grows the fill from
 * 70% while it fades in, then after 0.2s the tick draws itself (0.3s); unticking erases it as the fill shrinks away.
 * A box already ticked when the menu opens is at rest. Under reduced motion it only fades.
 */
const Tick: React.FC<{ checked: boolean; reduced: boolean }> = ({ checked, reduced }) => (
    <span className="relative flex h-[18px] w-[18px] flex-shrink-0 items-center justify-center rounded-md border border-gray-300 bg-white transition-transform duration-150 group-active/tick:scale-90">
        <motion.span
            className="absolute -inset-px rounded-md bg-[#0B57D0]"
            initial={false}
            animate={{ opacity: checked ? 1 : 0, scale: checked || reduced ? 1 : 0.7 }}
            transition={{ duration: 0.3, opacity: { duration: checked ? 0.12 : 0.3, ease: 'easeOut' } }}
        />
        <svg viewBox="0 0 24 24" className="relative h-3 w-3" fill="none" stroke="#FFFFFF" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <motion.path
                d="M5 12.5 L10 17.5 L19 7.5"
                initial={false}
                animate={{ pathLength: checked || reduced ? 1 : 0, opacity: checked ? 1 : 0 }}
                transition={{ duration: 0.3, ease: 'easeOut', delay: checked && !reduced ? 0.2 : 0 }}
            />
        </svg>
    </span>
);

const Row: React.FC<{ item: CustomizeItem; shown: boolean; reduced: boolean; motionProps: object; onToggle: () => void; onStep: (step: -1 | 1) => void; onDragging: (on: boolean) => void }> = ({ item, shown, reduced, motionProps, onToggle, onStep, onDragging }) => {
    const controls = useDragControls();
    const [dragging, setDragging] = useState(false);
    const handle = useRef<HTMLButtonElement>(null);
    const Icon = item.icon;

    return (
        <Reorder.Item
            as="div"
            value={item.id}
            dragListener={false}
            dragControls={controls}
            onDragStart={() => { setDragging(true); onDragging(true); }}
            onDragEnd={() => setDragging(false)}
            transition={reduced ? { layout: { duration: 0 } } : { layout: PIN_SPRING }}
            whileDrag={reduced ? undefined : { scale: 1.03 }}
            className="relative focus-within:z-10"
        >
            <motion.div {...motionProps} className={`flex items-center gap-1.5 rounded-xl pr-1.5 transition-[background-color,box-shadow] ${dragging ? 'bg-white shadow-lg ring-1 ring-[#E8EEF8]' : 'hover:bg-[#F4F7FE]'}`}>
                <button
                    ref={handle}
                    type="button"
                    aria-label={`Move ${item.label}. Use the up and down arrow keys, or drag.`}
                    onPointerDown={(e) => { e.preventDefault(); controls.start(e); }}
                    onKeyDown={(e) => {
                        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                        e.preventDefault();
                        onStep(e.key === 'ArrowUp' ? -1 : 1);
                        // Moving the row drops focus in some browsers: take it back so the next press works.
                        requestAnimationFrame(() => handle.current?.focus());
                    }}
                    className="flex h-8 w-6 flex-shrink-0 cursor-grab touch-none items-center justify-center text-gray-300 hover:text-gray-600 active:cursor-grabbing"
                >
                    <GripVertical size={14} />
                </button>
                <button
                    type="button"
                    role="checkbox"
                    aria-checked={shown}
                    aria-disabled={item.locked || undefined}
                    title={item.locked ? `${item.label} is always shown` : shown ? `Hide ${item.label}` : `Show ${item.label}`}
                    onClick={onToggle}
                    className={`group/tick flex min-w-0 flex-1 items-center gap-2.5 py-1.5 text-left ${item.locked ? 'cursor-default' : ''}`}
                >
                    <Icon size={15} className={shown ? 'flex-shrink-0 text-[#5F6368]' : 'flex-shrink-0 text-gray-300'} />
                    <span className={`min-w-0 flex-1 truncate text-[13px] font-medium ${shown ? 'text-[#1F1F1F]' : 'text-gray-400'}`}>{item.label}</span>
                    {item.locked ? (
                        <Lock size={12} className="mx-[3px] flex-shrink-0 text-gray-300" />
                    ) : (
                        <Tick checked={shown} reduced={reduced} />
                    )}
                </button>
            </motion.div>
        </Reorder.Item>
    );
};
