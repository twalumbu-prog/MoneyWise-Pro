import React, { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, FileText, ReceiptText, ShieldCheck, Wallet } from 'lucide-react';

/**
 * What a new business sees after "Create account", before the first step. Two pages in the same landscape card as the
 * onboarding steps (desktop):
 *  1. Intro — the MoneyWise mark draws itself in (the stroke paths of /logo-mark.svg), then "Welcome to" and the
 *     "Moneywise Pro" wordmark fade in below it, in Advercase Regular like the dashboard's sidebar.
 *  2. Overview — what MoneyWise does for them, and "Set up my business" into the first step.
 * Continue swipes the intro off to the left and the overview in from the right.
 */

const EASE = [0.22, 1, 0.36, 1] as const;
/** The page swipe: both pages move together, like turning a page. */
const SWIPE = { duration: 0.55, ease: [0.65, 0, 0.35, 1] as const };

const POINTS = [
    { icon: ReceiptText, title: 'Your books keep themselves', body: 'Mobile money SMS, bank alerts and WhatsApp payment proofs become recorded, categorised transactions. No typing.' },
    { icon: Wallet, title: 'Get paid faster', body: 'A store, payment links and invoices that customers pay by mobile money or card, and that chase late payers for you.' },
    { icon: ShieldCheck, title: 'Stay in control of spending', body: 'Staff ask, you approve with one tap, and every kwacha comes back with a receipt. Payroll included.' },
    { icon: FileText, title: 'Know your profit, any day', body: 'Live reports that are ready for the bank, investors and ZRA, instead of a shoebox at year end.' },
];

/** The MoneyWise mark, drawn stroke by stroke: the wave first, then the two dashes either side. */
const DrawnMark: React.FC<{ reduce: boolean }> = ({ reduce }) => {
    const draw = (delay: number, duration: number) => ({
        initial: reduce ? false : { pathLength: 0, opacity: 0 },
        animate: { pathLength: 1, opacity: 1 },
        transition: { pathLength: { delay, duration, ease: 'easeInOut' as const }, opacity: { delay, duration: 0.01 } },
    });
    return (
        <svg viewBox="0 0 26 18" fill="none" aria-hidden className="h-auto w-[120px] overflow-visible sm:w-[150px]">
            <motion.path
                d="M2.85474 12.4959L6.10299 4.53705C6.78008 2.87804 9.12932 2.87804 9.80642 4.53705L11.203 7.95881C11.88 9.61782 14.2293 9.61782 14.9064 7.95881L16.3029 4.53705C16.98 2.87804 19.3293 2.87804 20.0063 4.53705L23.2546 12.4959"
                stroke="#111111" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" {...draw(0.3, 1.2)}
            />
            <motion.path d="M6.5636 9.4707H1" stroke="#111111" strokeWidth={2} strokeLinecap="round" {...draw(1.3, 0.3)} />
            <motion.path d="M25 9.46973L19.3273 9.46973" stroke="#111111" strokeWidth={2} strokeLinecap="round" {...draw(1.4, 0.3)} />
        </svg>
    );
};

const primaryButton = 'group inline-flex w-full items-center justify-center gap-2 rounded-full bg-black px-8 py-3.5 text-[15px] font-medium text-white transition-colors hover:bg-gray-800 sm:w-auto';

export const WelcomeScreen: React.FC<{ onStart: () => void }> = ({ onStart }) => {
    const reduce = !!useReducedMotion();
    const [page, setPage] = useState<'intro' | 'overview'>('intro');
    const fadeIn = (delay: number, y = 10) => ({
        initial: reduce ? false : { opacity: 0, y },
        animate: { opacity: 1, y: 0 },
        transition: { delay: reduce ? 0 : delay, duration: 0.6, ease: EASE },
    });

    return (
        <div className="mw-font-figtree min-h-screen bg-[#F4F5F7] lg:flex lg:items-center lg:justify-center lg:p-8">
            {/* The same landscape card as the onboarding steps (OnboardingShell). */}
            <motion.div
                initial={reduce ? false : { opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.5, ease: EASE }}
                className="relative flex h-[100dvh] w-full overflow-hidden bg-white lg:h-[min(780px,calc(100vh-4rem))] lg:max-w-[1120px] lg:rounded-[28px] lg:shadow-[0_24px_64px_-24px_rgba(17,24,39,0.25)] lg:ring-1 lg:ring-black/5"
            >
                <AnimatePresence initial={false}>
                    {page === 'intro' ? (
                        <motion.div key="intro" exit={reduce ? { opacity: 0 } : { x: '-100%' }} transition={SWIPE}
                            className="absolute inset-0 flex flex-col items-center justify-center bg-white px-6 text-center">
                            <DrawnMark reduce={reduce} />
                            <motion.p {...fadeIn(1.6, 6)} className="mt-8 text-[20px] font-medium text-gray-500 sm:text-[22px]">
                                Welcome to
                            </motion.p>
                            <motion.p {...fadeIn(1.9, 6)} className="mt-2 flex items-baseline justify-center gap-3 leading-none" aria-label="Moneywise Pro">
                                <span className="font-advercase text-[44px] font-normal text-[#1F1F1F] sm:text-[56px]">Moneywise</span>
                                {/* "PRO" pairs a clean, spaced-out sans in the brand blue with the serif wordmark. */}
                                <span className="mw-font-dmsans text-[18px] font-bold uppercase tracking-[0.22em] text-[#0B57D0] sm:text-[22px]">Pro</span>
                            </motion.p>
                            <motion.div {...fadeIn(2.5)} className="mt-12 w-full max-w-[320px] sm:w-auto">
                                <button type="button" autoFocus onClick={() => setPage('overview')} className={primaryButton}>
                                    Continue <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                                </button>
                            </motion.div>
                        </motion.div>
                    ) : (
                        <motion.div key="overview" initial={reduce ? { opacity: 0 } : { x: '100%' }} animate={{ x: 0, opacity: 1 }} transition={SWIPE}
                            className="absolute inset-0 flex flex-col overflow-y-auto bg-white lg:flex-row">
                            {/* Left: the promise and the button. */}
                            <div className="flex flex-col px-6 pt-10 sm:px-10 lg:w-[44%] lg:justify-center lg:border-r lg:border-[#F0F1F5] lg:px-14 lg:py-12">
                                <div className="flex items-center gap-2">
                                    <img src="/logo-mark.svg" alt="" className="h-5 w-auto" />
                                    <span className="font-advercase text-[17px] font-normal text-[#1F1F1F]">Moneywise</span>
                                    <span className="mw-font-dmsans text-[10px] font-bold uppercase tracking-[0.2em] text-[#0B57D0]">Pro</span>
                                </div>
                                <h1 className="mt-8 text-[28px] font-bold leading-tight text-gray-900 sm:text-[34px]">Take the money stress out of your business.</h1>
                                <p className="mw-font-dmsans mt-4 text-[15px] leading-6 text-gray-500">
                                    MoneyWise records every kwacha in and out, gets you paid, and keeps your books ready, so you can run the business instead of the paperwork.
                                </p>
                                <div className="mt-10 hidden lg:block">
                                    <button type="button" onClick={onStart} className={primaryButton}>
                                        Set up my business <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                                    </button>
                                    <p className="mw-font-dmsans mt-3 text-[13px] text-gray-400">Takes about 5 minutes. You can stop and pick up where you left off.</p>
                                </div>
                            </div>

                            {/* Right: what it does. */}
                            <div className="px-6 pt-8 sm:px-10 lg:flex lg:flex-1 lg:items-center lg:bg-[#FAFAFB] lg:px-12 lg:py-12">
                                <div className="grid gap-5 sm:grid-cols-2 sm:gap-4">
                                    {POINTS.map((p, i) => (
                                        <motion.div key={p.title} {...fadeIn(0.45 + i * 0.08)}
                                            className="flex gap-3 sm:block sm:rounded-[20px] sm:border sm:border-[#ECEDF1] sm:bg-white sm:p-5">
                                            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F0F1F5] text-gray-900"><p.icon className="h-5 w-5" /></span>
                                            <div>
                                                <p className="text-[15px] font-bold text-gray-900 sm:mt-4">{p.title}</p>
                                                <p className="mw-font-dmsans mt-0.5 text-[13px] leading-5 text-gray-500 sm:mt-1.5">{p.body}</p>
                                            </div>
                                        </motion.div>
                                    ))}
                                </div>
                            </div>

                            {/* Phone and tablet: the button stays in reach at the bottom. */}
                            <div className="sticky bottom-0 mt-auto bg-white px-6 pb-[max(1rem,env(safe-area-inset-bottom))] pt-6 sm:px-10 lg:hidden">
                                <button type="button" onClick={onStart} className={`${primaryButton} sm:w-full`}>
                                    Set up my business <ArrowRight className="h-4 w-4" />
                                </button>
                                <p className="mw-font-dmsans mt-3 text-center text-[13px] text-gray-400">Takes about 5 minutes. You can stop and pick up where you left off.</p>
                            </div>
                        </motion.div>
                    )}
                </AnimatePresence>
            </motion.div>
        </div>
    );
};
