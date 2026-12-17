import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';

interface Box { x: number; y: number; width: number; height: number }

/**
 * Animate UI's sidebar highlight: the buttons inside (marked `data-nav`) share one surface. It fades in under the first
 * one hovered or focused, glides to the next on a spring, and fades out where it is once the pointer leaves.
 * `resetKey` drops it when the buttons move under a resting pointer.
 */
export const HoverHighlight: React.FC<{ resetKey: string; children: React.ReactNode }> = ({ resetKey, children }) => {
    const [box, setBox] = useState<Box | null>(null);
    const reduced = useReducedMotion();
    const area = useRef<HTMLDivElement>(null);
    const lit = useRef<HTMLElement | null>(null);
    useEffect(() => { lit.current = null; setBox(null); }, [resetKey]);

    const measure = useCallback(() => {
        const el = lit.current;
        if (!el?.isConnected || !area.current) return;
        const a = area.current.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        setBox({ x: r.left - a.left, y: r.top - a.top, width: r.width, height: r.height });
    }, []);
    // The sidebar widening or a row folding changes the buttons under a lit surface: keep it on its button.
    useEffect(() => {
        if (!area.current || typeof ResizeObserver === 'undefined') return;
        const watch = new ResizeObserver(measure);
        watch.observe(area.current);
        return () => watch.disconnect();
    }, [measure]);
    const clear = () => { lit.current = null; setBox(null); };

    const light = (target: EventTarget) => {
        const el = (target as Element).closest<HTMLElement>('[data-nav]');
        // Between buttons (a gap, a heading) the surface stays put, ready to glide on.
        if (!el) return;
        lit.current = el;
        measure();
    };

    return (
        <div
            ref={area}
            className="relative isolate"
            onPointerOver={(e) => light(e.target)}
            onPointerLeave={clear}
            onFocus={(e) => { if ((e.target as Element).matches(':focus-visible')) light(e.target); }}
            onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) clear(); }}
        >
            <AnimatePresence>
                {box && (
                    <motion.span
                        aria-hidden="true"
                        data-highlight
                        className="pointer-events-none absolute left-0 top-0 rounded-full bg-[#1F1F1F]/[0.07]"
                        initial={{ opacity: 0, ...box }}
                        animate={{ opacity: 1, ...box }}
                        exit={{ opacity: 0 }}
                        transition={{
                            ...(reduced ? { duration: 0 } : { type: 'spring', stiffness: 500, damping: 40 }),
                            opacity: { duration: 0.2, ease: [0.25, 0.1, 0.25, 1] },
                        }}
                    />
                )}
            </AnimatePresence>
            {children}
        </div>
    );
};
