import React from 'react';
import { motion } from 'framer-motion';

/**
 * The Animate UI checkbox (animate-ui.com, primitives checkbox) — the same one the mobile app uses
 * (apps/mobile/src/components/onboarding/personal/AnimatedCheckbox.tsx): on check the box pops on a spring, fills,
 * and the tick draws itself in; on uncheck it all runs back. Display only; the row around it handles the click.
 * `round` draws a radio-style circle with the same tick.
 */
export const AnimatedCheckbox: React.FC<{ checked: boolean; size?: number; round?: boolean; className?: string }> = ({ checked, size = 24, round, className }) => (
    <motion.span
        aria-hidden
        className={`inline-flex shrink-0 items-center justify-center border-[1.5px] ${className || ''}`}
        style={{ width: size, height: size, borderRadius: round ? size : size * 0.3 }}
        initial={false}
        animate={{
            backgroundColor: checked ? '#111111' : '#FFFFFF',
            borderColor: checked ? '#111111' : '#D1D5DB',
            scale: checked ? [0.9, 1.1, 1] : [1, 0.95, 1],
        }}
        transition={{
            backgroundColor: { duration: checked ? 0.26 : 0.16 },
            borderColor: { duration: checked ? 0.26 : 0.16 },
            // Keyframes stand in for the mobile spring (0.9 → overshoot → 1): springs take only two keyframes.
            scale: { duration: checked ? 0.32 : 0.18, times: [0, 0.55, 1], ease: 'easeOut' },
        }}
    >
        <svg width={size * 0.72} height={size * 0.72} viewBox="0 0 24 24" fill="none">
            <motion.path
                d="M5 12.5 L10 17.5 L19 7.5"
                stroke="#FFFFFF"
                strokeWidth={3}
                strokeLinecap="round"
                strokeLinejoin="round"
                initial={false}
                animate={{ pathLength: checked ? 1 : 0, opacity: checked ? 1 : 0 }}
                transition={{ pathLength: { duration: checked ? 0.26 : 0.16, ease: 'easeOut', delay: checked ? 0.06 : 0 }, opacity: { duration: 0.05 } }}
            />
        </svg>
    </motion.span>
);
