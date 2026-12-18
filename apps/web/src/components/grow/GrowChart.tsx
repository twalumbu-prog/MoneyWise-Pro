import React, { memo, useEffect, useId, useMemo, useRef } from 'react';
import { animate } from 'framer-motion';
import { CalendarClock, CheckCircle2, Clock3, XCircle } from 'lucide-react';
import { monthName, monthRange } from 'core';
import type { GrowHistoryMonth, GrowMonthResult, GrowProjection } from 'core';
import { GROW_COLORS, formatK } from './growUi';

/*
 * A web port of the phone app's Skia chart (apps/mobile/src/components/grow/GrowChart.tsx), same numbers and behaviour:
 * a fixed y-scale, the whole drawing easing down as the line climbs (keyed to the scroll position), the actual line
 * drawing in left → current month while the "camera" scrolls with the pen, then the markers and cards fading in,
 * and tapping a card centres that month. The lead-up before the plan began sits to the left of Month 1.
 */
const PLOT_BOTTOM = 34;
const PAD_RIGHT = 36;
const VISIBLE_MONTHS = 2;
const CALLOUT_W = 132, CALLOUT_H = 66;
const STEM = 18;
const FADE_H = 90;
const TOP_ROOM = CALLOUT_H + STEM + 14;
const FLOOR_GAP = 14;
const MAX_DROP = 290;
const CARD_TOP_TARGET = 104;
/** Extra drop at the far left, where the lead-up starts low. */
const DROP_CAP = 140;
const LEFT_EXTRA_DROP = 170;
export const DRAW_MS = 1900;

type Pt = { x: number; y: number };

/** Smooth line through points that never overshoots (monotone cubic, Fritsch–Carlson). */
function smoothPath(pts: Pt[]): string {
    if (pts.length === 0) return '';
    if (pts.length === 1) return `M${pts[0].x},${pts[0].y}`;
    const n = pts.length;
    const dx: number[] = [], m: number[] = [];
    for (let i = 0; i < n - 1; i++) { dx.push(pts[i + 1].x - pts[i].x); m.push(dx[i] === 0 ? 0 : (pts[i + 1].y - pts[i].y) / dx[i]); }
    const t: number[] = [m[0]];
    for (let i = 1; i < n - 1; i++) t.push(m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2);
    t.push(m[n - 2]);
    for (let i = 0; i < n - 1; i++) {
        if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
        const a = t[i] / m[i], b = t[i + 1] / m[i], h = a * a + b * b;
        if (h > 9) { const k = 3 / Math.sqrt(h); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
    }
    let d = `M${pts[0].x.toFixed(2)},${pts[0].y.toFixed(2)}`;
    for (let i = 0; i < n - 1; i++) {
        d += ` C${(pts[i].x + dx[i] / 3).toFixed(2)},${(pts[i].y + (t[i] * dx[i]) / 3).toFixed(2)} ${(pts[i + 1].x - dx[i] / 3).toFixed(2)},${(pts[i + 1].y - (t[i + 1] * dx[i]) / 3).toFixed(2)} ${pts[i + 1].x.toFixed(2)},${pts[i + 1].y.toFixed(2)}`;
    }
    return d;
}
const areaOf = (line: string, pts: Pt[], baseY: number) =>
    pts.length < 2 ? '' : `${line} L${pts[pts.length - 1].x.toFixed(2)},${baseY} L${pts[0].x.toFixed(2)},${baseY} Z`;

/** Piecewise-linear lookup, clamped at both ends. */
function lerpAt(x: number, xs: number[], ys: number[]) {
    if (x <= xs[0]) return ys[0];
    for (let i = 1; i < xs.length; i++) if (x <= xs[i]) return ys[i - 1] + ((x - xs[i - 1]) / (xs[i] - xs[i - 1] || 1)) * (ys[i] - ys[i - 1]);
    return ys[ys.length - 1];
}

interface Card {
    i: number; // plan index, or -1 for history
    hist?: GrowHistoryMonth;
    r?: GrowMonthResult;
    px: number; py: number; left: number;
    planX: number; planY: number; actualY: number | null;
}

export interface GrowChartProps {
    width: number;
    height: number;
    projection: GrowProjection;
    results: GrowMonthResult[];
    history: GrowHistoryMonth[];
    baseline: number;
    selected: number;
    header?: React.ReactNode;
    onSelect: (index: number) => void;
}

export const GrowChart = memo(function GrowChart({ width, height, header, projection, results, history, baseline, selected, onSelect }: GrowChartProps) {
    const uid = useId().replace(/:/g, '');
    const n = results.length, H = history.length;
    const colW = Math.round(Math.max(CALLOUT_W + 12, (width - PAD_RIGHT) / Math.min(VISIBLE_MONTHS, n + H)));
    const contentW = Math.max(width, colW * (n + H) + PAD_RIGHT);
    const layerH = height + MAX_DROP;
    const baseY = height - PLOT_BOTTOM;
    const top = TOP_ROOM;
    const bottom = baseY - FLOOR_GAP;

    const geo = useMemo(() => {
        const xAt = (i: number) => colW * (i + 1 + H); // end of plan month i (i = -1 → start of Month 1)
        const histX = (j: number) => xAt(-1) - (H - 1 - j) * colW; // end of history month j
        const today = new Date();

        const markers: { i: number; x: number; v: number }[] = [];
        results.forEach((r, i) => {
            if (!r.actuals) return;
            let frac = 1;
            if (r.status === 'IN_PROGRESS') frac = Math.min(1, Math.max(0.12, today.getDate() / monthRange(r.plan.key).days));
            markers.push({ i, x: xAt(i - 1) + colW * frac, v: r.actuals.netWorth });
        });
        // The month before Month 1 is the baseline itself, so the line is continuous through the join.
        const lead = history.map((h, j) => ({ j, x: histX(j), v: j === H - 1 ? baseline : h.actuals.netWorth, h }));

        const values = [baseline, projection.goal, ...projection.months.map((m) => m.targetNetWorth), ...markers.map((m) => m.v), ...lead.map((l) => l.v)];
        let lo = Math.min(...values), hi = Math.max(...values);
        if (hi - lo < 1) { hi += 1; lo -= 1; }
        const yOf = (v: number) => top + (1 - (v - lo) / (hi - lo)) * (bottom - top);

        const planPts: Pt[] = [{ x: xAt(-1), y: yOf(baseline) }, ...projection.months.map((m, i) => ({ x: xAt(i), y: yOf(m.targetNetWorth) }))];
        const actualPts: Pt[] = [
            ...lead.filter((l) => l.j < H - 1).map((l) => ({ x: l.x, y: yOf(l.v) })),
            { x: xAt(-1), y: yOf(baseline) },
            ...markers.map((m) => ({ x: m.x, y: yOf(m.v) })),
        ];
        const planLine = smoothPath(planPts);
        const actualLine = smoothPath(actualPts);
        const last = markers[markers.length - 1];

        function interpPlan(x: number) {
            for (let i = 0; i < planPts.length - 1; i++) {
                if (x <= planPts[i + 1].x) {
                    const f = (x - planPts[i].x) / (planPts[i + 1].x - planPts[i].x || 1);
                    const v0 = i === 0 ? baseline : projection.months[i - 1].targetNetWorth;
                    return v0 + (projection.months[i].targetNetWorth - v0) * f;
                }
            }
            return projection.months[projection.months.length - 1].targetNetWorth;
        }
        const ahead = !last || last.v + 0.005 >= interpPlan(last.x);

        let prevRight = -Infinity;
        const cards: Card[] = [
            ...lead.map((l): Card => {
                const left = Math.max(l.x - CALLOUT_W / 2, prevRight + 8, 4);
                prevRight = left + CALLOUT_W;
                return { i: -1, hist: l.h, px: l.x, py: yOf(l.v), left, planX: l.x, planY: yOf(l.v), actualY: yOf(l.v) };
            }),
            ...results.map((r, i): Card => {
                const m = markers.find((k) => k.i === i);
                const px = m ? m.x : xAt(i);
                const py = yOf(m ? m.v : r.plan.targetNetWorth);
                const left = Math.max(px - CALLOUT_W / 2, prevRight + 8, 4);
                prevRight = left + CALLOUT_W;
                return { i, r, px, py, left, planX: xAt(i), planY: yOf(r.plan.targetNetWorth), actualY: m ? yOf(m.v) : null };
            }),
        ];

        return {
            xAt, histX, cards, ahead, hasActual: actualPts.length > 1,
            planLine, planArea: areaOf(planLine, planPts, layerH),
            actualLine, actualArea: areaOf(actualLine, actualPts, layerH),
            planTop: Math.min(...planPts.map((p) => p.y)),
            actualTop: Math.min(...actualPts.map((p) => p.y)),
            lastX: last ? last.x : xAt(-1),
            goalY: yOf(projection.goal),
        };
    }, [results, history, projection, baseline, colW, top, bottom, layerH, H]);

    const lineColor = geo.ahead ? GROW_COLORS.success : GROW_COLORS.danger;
    const maxShift = Math.max(0, contentW - width);
    const offsetFor = (cardIdx: number) => {
        const c = geo.cards[cardIdx];
        return Math.min(maxShift, Math.max(0, (c ? c.left + CALLOUT_W / 2 : 0) - width / 2));
    };

    // The content eases down as the line climbs, keyed to the scroll position.
    const { dropX, dropY } = useMemo(() => {
        const xs: number[] = [], ys: number[] = [];
        geo.cards.forEach((_c, i) => {
            const win = geo.cards.slice(Math.max(0, i - 1), i + 2);
            const minTop = Math.min(...win.map((k) => k.py)) - 6 - STEM - CALLOUT_H;
            const maxPy = Math.max(...win.map((k) => k.py));
            // The far left (the lead-up) sits well lower, tapering off over the first three months, so the plot
            // keeps its distance from the net-worth figure up in the corner (never below the month labels).
            const x = offsetFor(i);
            const base = Math.max(0, Math.min(DROP_CAP, CARD_TOP_TARGET - minTop, bottom - maxPy));
            const left = Math.max(0, 1 - x / (colW * 3));
            const drop = Math.max(base, Math.min(base + LEFT_EXTRA_DROP * left, baseY - 10 - maxPy));
            if (xs.length && x <= xs[xs.length - 1]) { ys[ys.length - 1] = Math.max(ys[ys.length - 1], drop); return; }
            xs.push(x); ys.push(drop);
        });
        if (xs.length === 0) { xs.push(0, 1); ys.push(0, 0); }
        else if (xs.length === 1) { xs.push(xs[0] + 1); ys.push(ys[0]); }
        return { dropX: xs, dropY: ys };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [geo, contentW, width]);

    const scrollRef = useRef<HTMLDivElement>(null);
    const layerRef = useRef<HTMLDivElement>(null);
    const fillGRef = useRef<SVGGElement>(null);
    const lineGRef = useRef<SVGGElement>(null);
    const clipRef = useRef<SVGRectElement>(null);
    const cardsRef = useRef<HTMLDivElement>(null);
    const readyRef = useRef(false);
    const applyDrop = () => {
        const el = scrollRef.current;
        if (!el || !layerRef.current) return;
        // The canvases stay put; their drawing follows the scroll and the drop (as the phone's Skia canvas does).
        const dy = lerpAt(el.scrollLeft, dropX, dropY);
        layerRef.current.style.transform = `translateY(${dy}px)`;
        const t = `translate(${-el.scrollLeft} ${dy})`;
        fillGRef.current?.setAttribute('transform', t);
        lineGRef.current?.setAttribute('transform', t);
    };

    // Opening animation: the pen draws left → current month while the camera travels with it, then the cards fade in.
    const selCard = H + selected;
    const startOffset = offsetFor(selCard);
    const revealW = Math.min(contentW, geo.lastX + 24);
    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        const setReveal = (v: number) => {
            clipRef.current?.setAttribute('width', String(Math.max(0.01, v * revealW)));
            if (v < 1) { el.scrollLeft = startOffset * v; applyDrop(); }
        };
        if (cardsRef.current) cardsRef.current.style.opacity = '0';
        el.style.overflowX = 'hidden';
        const finish = () => { el.style.overflowX = 'auto'; el.scrollLeft = startOffset; applyDrop(); readyRef.current = true; };
        if (reduce) { setReveal(1); finish(); if (cardsRef.current) cardsRef.current.style.opacity = '1'; return; }
        const draw = animate(0, 1, { duration: DRAW_MS / 1000, ease: [0.65, 0, 0.35, 1], onUpdate: setReveal, onComplete: finish });
        const fade = animate(0, 1, { delay: (DRAW_MS - 100) / 1000, duration: 0.52, ease: 'easeOut', onUpdate: (v) => { if (cardsRef.current) cardsRef.current.style.opacity = String(v); } });
        return () => { draw.stop(); fade.stop(); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Centre the selected month's card when it changes.
    const first = useRef(true);
    useEffect(() => {
        if (first.current) { first.current = false; return; }
        scrollRef.current?.scrollTo({ left: offsetFor(selCard), behavior: 'smooth' });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selected]);

    // Drag to scroll with the mouse (a trackpad or touch already scrolls natively).
    const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null);
    const onPointerDown = (e: React.PointerEvent) => {
        if (e.pointerType !== 'mouse' || !scrollRef.current) return;
        drag.current = { x: e.clientX, left: scrollRef.current.scrollLeft, moved: false };
    };
    const onPointerMove = (e: React.PointerEvent) => {
        const d = drag.current;
        if (!d || !scrollRef.current) return;
        const dx = e.clientX - d.x;
        if (!d.moved && Math.abs(dx) > 5) { d.moved = true; scrollRef.current.style.cursor = 'grabbing'; }
        if (d.moved) scrollRef.current.scrollLeft = d.left - dx;
    };
    const endDrag = () => { if (scrollRef.current) scrollRef.current.style.cursor = ''; setTimeout(() => { drag.current = null; }, 0); };

    const stop = (c: string) => ({ ahead: lineColor, off: GROW_COLORS.danger, plan: GROW_COLORS.plan }[c]!);

    const clipUrl = `url(#cl${uid})`;
    return (
        <div className="relative select-none overflow-hidden" style={{ width, height }}>
            {/* Fills: one canvas the size of the chart, behind everything */}
            <svg width={width} height={height} className="pointer-events-none absolute left-0 top-0 overflow-hidden" aria-hidden>
                <defs>
                    <linearGradient id={`pf${uid}`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={geo.planTop} y2={layerH}>
                        <stop offset="0" stopColor={GROW_COLORS.plan} stopOpacity="0.14" /><stop offset="1" stopColor={GROW_COLORS.plan} stopOpacity="0" />
                    </linearGradient>
                    <linearGradient id={`af${uid}`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={geo.actualTop} y2={layerH}>
                        <stop offset="0" stopColor={lineColor} stopOpacity="0.5" /><stop offset="0.55" stopColor={lineColor} stopOpacity="0.1" /><stop offset="1" stopColor={lineColor} stopOpacity="0" />
                    </linearGradient>
                    {/* The wash melts out toward the latest point (no cliff) */}
                    <linearGradient id={`am${uid}`} gradientUnits="userSpaceOnUse" x1={Math.max(0, geo.lastX - 60)} x2={geo.lastX} y1="0" y2="0">
                        <stop offset="0" stopColor="#fff" /><stop offset="1" stopColor="#000" />
                    </linearGradient>
                    <mask id={`mk${uid}`} maskUnits="userSpaceOnUse" x="0" y="0" width={contentW} height={layerH}>
                        <rect x="0" y="0" width={Math.max(0, geo.lastX - 60)} height={layerH} fill="#fff" />
                        <rect x={Math.max(0, geo.lastX - 60)} y="0" width={60} height={layerH} fill={`url(#am${uid})`} />
                    </mask>
                    <clipPath id={`cl${uid}`}><rect ref={clipRef} x="0" y={-MAX_DROP} width="0.01" height={layerH + MAX_DROP * 2} /></clipPath>
                </defs>
                <g ref={fillGRef}>
                    <path d={geo.planArea} fill={`url(#pf${uid})`} />
                    {geo.hasActual && <g clipPath={clipUrl}><path d={geo.actualArea} fill={`url(#af${uid})`} mask={`url(#mk${uid})`} /></g>}
                </g>
            </svg>

            {/* Soft fade so the wash melts into the page (fixed, full width) */}
            <div className="pointer-events-none absolute inset-x-0 bottom-0" style={{ height: FADE_H + PLOT_BOTTOM, background: 'linear-gradient(to bottom, rgba(255,255,255,0), rgba(255,255,255,0.55) 38%, #fff 61%, #fff)' }} />

            {/* Lines sit above the fade, so the lead-up stays legible however low it starts */}
            <svg width={width} height={height} className="pointer-events-none absolute left-0 top-0 overflow-hidden" aria-hidden>
                <g ref={lineGRef}>
                    <path d={geo.planLine} fill="none" stroke={GROW_COLORS.plan} strokeWidth={1.25} strokeLinecap="round" strokeDasharray="5 6" />
                    {geo.hasActual && (
                        <g clipPath={clipUrl}>
                            <path d={geo.actualLine} fill="none" stroke={lineColor} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
                        </g>
                    )}
                </g>
            </svg>

            <div
                ref={scrollRef}
                className="absolute inset-0 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden cursor-grab"
                onScroll={() => { applyDrop(); }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerLeave={endDrag}
                onClickCapture={(e) => { if (drag.current?.moved) { e.stopPropagation(); e.preventDefault(); } }}
            >
                <div className="relative" style={{ width: contentW, height }}>
                    <div ref={layerRef} className="absolute left-0 top-0" style={{ width: contentW, height: layerH, willChange: 'transform' }}>
                        {/* Markers, trophy and cards fade in once the line has arrived; click a card to jump to that month */}
                        <div ref={cardsRef} className="absolute left-0 top-0" style={{ width: contentW, height: layerH }}>
                            {geo.cards.map((c, k) => {
                                const active = c.i === selected && !c.hist;
                                const ring = c.r?.status === 'OFF_TRACK' ? GROW_COLORS.danger : c.r?.status === 'IN_PROGRESS' ? lineColor : GROW_COLORS.success;
                                return (
                                    <React.Fragment key={`d${k}`}>
                                        {c.hist ? (
                                            <Dot x={c.px} y={c.py} r={3.5} fill="#FFFFFF" stroke={lineColor} width={2} />
                                        ) : (
                                            <>
                                                <Dot x={c.planX} y={c.planY} r={active ? 4.5 : 3.5} fill="#FFFFFF" stroke={GROW_COLORS.planInk} width={2} />
                                                {c.actualY != null && <Dot x={c.px} y={c.actualY} r={active ? 6 : 4.5} fill={GROW_COLORS.successBg} stroke={ring} width={active ? 3 : 2.5} halo={active ? `${ring}26` : undefined} />}
                                            </>
                                        )}
                                    </React.Fragment>
                                );
                            })}
                            <span className="absolute text-[22px] leading-none" style={{ left: geo.xAt(n - 1) + 8, top: geo.goalY - 14 }}>🏆</span>
                            {geo.cards.map((c, k) => {
                                const active = c.i === selected && !c.hist;
                                const stemColor = c.hist ? stop('ahead') : c.r!.status === 'OFF_TRACK' ? stop('off') : c.r!.status === 'UPCOMING' ? stop('plan') : stop('ahead');
                                return (
                                    <React.Fragment key={`c${k}`}>
                                        <span className="absolute w-[2px] rounded-sm" style={{ left: c.px - 1, top: c.py - 6 - STEM, height: STEM, background: stemColor, opacity: active ? 1 : 0.45 }} />
                                        <button
                                            type="button"
                                            disabled={!!c.hist}
                                            onClick={() => onSelect(c.i)}
                                            aria-label={c.hist ? `${monthName(c.hist.key)}, before your plan` : `Show ${monthName(c.r!.plan.key)}`}
                                            className="absolute text-left disabled:cursor-default"
                                            style={{ left: c.left, top: c.py - 6 - STEM - CALLOUT_H, width: CALLOUT_W, zIndex: active ? 2 : 1 }}
                                        >
                                            <Callout card={c} active={active} />
                                        </button>
                                    </React.Fragment>
                                );
                            })}
                        </div>
                    </div>

                    {/* Month labels along the bottom (they don't drop) */}
                    {[...history.map((h, j) => ({ key: h.key, left: geo.histX(j) - colW, active: false, idx: -1, hist: true })),
                      ...results.map((r, i) => ({ key: r.plan.key, left: geo.xAt(i - 1), active: i === selected, idx: i, hist: false }))].map((m) => (
                        <button
                            key={`${m.hist ? 'h' : 'p'}${m.key}`}
                            type="button"
                            disabled={m.hist}
                            onClick={() => onSelect(m.idx)}
                            className={`absolute bottom-0 flex items-end justify-center pb-2 text-[11px] disabled:cursor-default ${m.active ? 'font-bold text-gray-900' : 'font-medium text-gray-400'}`}
                            style={{ left: m.left, width: colW, height: PLOT_BOTTOM + 6 }}
                        >
                            {monthName(m.key, 'short')}
                        </button>
                    ))}
                </div>
            </div>

            {header && <div className="pointer-events-none absolute left-5 right-5 top-3">{header}</div>}
        </div>
    );
});

function Dot({ x, y, r, fill, stroke, width: bw, halo }: { x: number; y: number; r: number; fill: string; stroke: string; width: number; halo?: string }) {
    return (
        <>
            {halo && <span className="pointer-events-none absolute rounded-full" style={{ left: x - 11, top: y - 11, width: 22, height: 22, background: halo }} />}
            <span className="pointer-events-none absolute rounded-full box-border" style={{ left: x - r, top: y - r, width: r * 2, height: r * 2, background: fill, border: `${bw}px solid ${stroke}` }} />
        </>
    );
}

function Callout({ card, active }: { card: Card; active: boolean }) {
    const mute = active ? '' : 'text-[#A1A1AA]';
    const shell = `flex flex-col justify-center rounded-2xl border bg-white px-3 leading-none ${active ? 'border-[#E4E4E7] shadow-[0_4px_10px_rgba(0,0,0,0.12)]' : 'border-[#EFEFF1]'}`;
    if (card.hist) {
        return (
            <div className={shell} style={{ height: CALLOUT_H }}>
                <div className="mb-1 flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full border-[1.5px]" style={{ background: GROW_COLORS.successBg, borderColor: GROW_COLORS.success }} />
                    <span className="flex-1 truncate text-[11px] font-bold text-[#A1A1AA]">{monthName(card.hist.key)}</span>
                </div>
                <div className="mb-1 truncate text-[15px] font-bold text-[#A1A1AA]">{formatK(card.hist.actuals.netWorth)} <span className="text-[10px] font-medium">closed</span></div>
                <div className="truncate text-[10px] font-medium text-[#A1A1AA]">before your plan</div>
            </div>
        );
    }
    const { status, plan, actuals } = card.r!;
    const dot = status === 'OFF_TRACK' ? ['dangerBg', 'danger'] : status === 'UPCOMING' ? ['planBg', 'planInk'] : ['successBg', 'success'];
    const Icon = status === 'ON_TRACK' ? CheckCircle2 : status === 'OFF_TRACK' ? XCircle : status === 'IN_PROGRESS' ? Clock3 : CalendarClock;
    return (
        <div className={shell} style={{ height: CALLOUT_H }}>
            <div className="mb-1 flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full border-[1.5px]" style={{ background: (GROW_COLORS as any)[dot[0]], borderColor: (GROW_COLORS as any)[dot[1]] }} />
                <span className={`flex-1 truncate text-[11px] font-bold ${active ? 'text-[#27272A]' : mute}`}>{monthName(plan.key)}</span>
                <Icon size={13} color={active ? '#1F1F1F' : '#A1A1AA'} />
            </div>
            <div className={`mb-1 truncate text-[15px] font-bold ${active ? 'text-[#27272A]' : mute}`}>
                {actuals ? <>{formatK(actuals.netWorth)} <span className="text-[10px] font-medium text-[#52525B]">{status === 'IN_PROGRESS' ? 'so far' : 'closed'}</span></> : formatK(plan.targetNetWorth)}
            </div>
            <div className={`truncate text-[10px] font-medium ${active ? 'text-[#52525B]' : mute}`}>
                {actuals ? `– – ${formatK(plan.targetNetWorth)} target` : 'planned net worth'}
            </div>
        </div>
    );
}
