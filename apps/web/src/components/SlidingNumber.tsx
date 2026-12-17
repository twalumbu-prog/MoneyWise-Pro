import React, { useState } from 'react';
import { motion, useMotionValueEvent, useSpring, useTransform, type MotionValue } from 'framer-motion';

/**
 * Animate UI's sliding number (the mobile app has the same one on Grow): each digit is a wheel that springs to its
 * value, straight through the digits in between. Drive `value` to count; whole, non-negative numbers only.
 */
export const SlidingNumber: React.FC<{ value: MotionValue<number>; max: number }> = ({ value, max }) => {
    const places = String(Math.max(0, Math.round(max))).length;
    return (
        <span className="inline-flex h-[1em] overflow-hidden leading-none tabular-nums">
            {Array.from({ length: places }, (_, i) => <Digit key={places - i} value={value} place={10 ** (places - 1 - i)} />)}
        </span>
    );
};

const Digit: React.FC<{ value: MotionValue<number>; place: number }> = ({ value, place }) => {
    const digit = useTransform(value, (v) => Math.floor(Math.round(v) / place) % 10);
    const wheel = useSpring(digit, { stiffness: 200, damping: 20, mass: 0.4 });
    const y = useTransform(wheel, (w) => `${-w}em`);
    // A leading position takes no room until the count reaches it.
    const reached = (v: number) => place === 1 || Math.round(v) >= place;
    const [shown, setShown] = useState(() => reached(value.get()));
    useMotionValueEvent(value, 'change', (v) => setShown(reached(v)));

    return (
        <span className={`relative h-[1em] w-[1ch] ${shown ? '' : 'hidden'}`}>
            <motion.span className="absolute left-0 top-0 flex w-full flex-col items-center" style={{ y }}>
                {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => <span key={d} className="h-[1em]">{d}</span>)}
            </motion.span>
        </span>
    );
};
