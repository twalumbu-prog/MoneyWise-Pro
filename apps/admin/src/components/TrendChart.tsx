import { useEffect, useRef, useState } from 'react';
import type { Chart } from './MetricsView';

const H = 180;
const PAD = { top: 16, right: 36, bottom: 22, left: 34 };
const BLUE = '#006AFF';

/** A clean axis maximum: 1, 2 or 5 times a power of ten, split into even whole-number steps. */
function scale(max: number) {
    const raw = Math.max(1, max) / 4;
    const power = 10 ** Math.floor(Math.log10(raw));
    const step = Math.max(1, [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw)!);
    const top = Math.ceil(Math.max(1, max) / step) * step;
    return { top, ticks: Array.from({ length: top / step + 1 }, (_, i) => i * step) };
}

/** One series over time, as a line (running total) or bars (per period). The title names it, so there is no legend. */
export function TrendChart({ chart }: { chart: Chart }) {
    const box = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(480);
    const [hover, setHover] = useState<number | null>(null);
    useEffect(() => {
        if (!box.current) return;
        const watch = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
        watch.observe(box.current);
        return () => watch.disconnect();
    }, []);

    const { labels, values, type, title } = chart;
    const n = values.length;
    const { top, ticks } = scale(Math.max(0, ...values));
    const w = Math.max(1, width - PAD.left - PAD.right), h = H - PAD.top - PAD.bottom;
    const slot = w / Math.max(1, n);
    // Bars sit in the middle of their slot; a line runs from edge to edge.
    const x = (i: number) => PAD.left + (type === 'bar' ? slot * (i + 0.5) : n > 1 ? (w * i) / (n - 1) : w / 2);
    const y = (v: number) => PAD.top + h - (h * v) / top;
    const bar = Math.max(1, Math.min(24, slot - 2));
    const column = (i: number) => {
        const height = y(0) - y(values[i]), r = Math.min(4, bar / 2, height), left = x(i) - bar / 2;
        return `M${left},${y(0)} v${-(height - r)} q0,${-r} ${r},${-r} h${bar - 2 * r} q${r},0 ${r},${r} v${height - r} z`;
    };
    const move = (clientX: number) => {
        const at = clientX - (box.current?.getBoundingClientRect().left ?? 0) - PAD.left;
        const i = type === 'bar' ? Math.floor(at / slot) : Math.round((at / w) * (n - 1));
        setHover(Math.min(n - 1, Math.max(0, i)));
    };
    const xLabels = [...new Set([0, Math.floor((n - 1) / 2), n - 1])];

    return (
        <figure className="min-w-0 rounded-lg border border-slate-100 p-3">
            <figcaption className="text-xs font-semibold text-brand-navy">{title}</figcaption>
            <div ref={box} className="relative" onPointerMove={(e) => move(e.clientX)} onPointerLeave={() => setHover(null)}>
                {n === 0 ? <p className="py-6 text-sm text-slate-400">No data yet.</p> : (
                    <svg width="100%" height={H} role="img" aria-label={`${title}: ${values[n - 1]} in the week of ${labels[n - 1]}`} className="block overflow-visible">
                        {ticks.map((t) => (
                            <g key={t}>
                                <line x1={PAD.left} x2={PAD.left + w} y1={y(t)} y2={y(t)} stroke={t ? '#eef2f6' : '#cbd5e1'} />
                                <text x={PAD.left - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill="#94a3b8">{t}</text>
                            </g>
                        ))}
                        {xLabels.map((i) => (
                            <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'} fontSize="10" fill="#94a3b8">{labels[i]}</text>
                        ))}
                        {type === 'line' ? (
                            <>
                                <polyline fill="none" stroke={BLUE} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" points={values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />
                                <circle cx={x(n - 1)} cy={y(values[n - 1])} r="4" fill={BLUE} stroke="#fff" strokeWidth="2" />
                                <text x={x(n - 1) + 8} y={y(values[n - 1]) + 4} fontSize="11" fontWeight="600" fill="#002E3B">{values[n - 1]}</text>
                            </>
                        ) : values.map((v, i) => (v ? <path key={i} d={column(i)} fill={BLUE} opacity={hover === null || hover === i ? 1 : 0.45} /> : null))}
                        {hover !== null && type === 'line' && (
                            <>
                                <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={y(0)} stroke="#94a3b8" />
                                <circle cx={x(hover)} cy={y(values[hover])} r="4" fill={BLUE} stroke="#fff" strokeWidth="2" />
                            </>
                        )}
                    </svg>
                )}
                {hover !== null && (
                    <div
                        className="pointer-events-none absolute top-0 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2 py-1 text-xs shadow-sm"
                        style={{ left: x(hover), transform: `translateX(${x(hover) > width / 2 ? 'calc(-100% - 8px)' : '8px'})` }}
                    >
                        <span className="font-semibold text-brand-navy">{values[hover]}</span>
                        <span className="text-slate-500"> · week of {labels[hover]}</span>
                    </div>
                )}
            </div>
        </figure>
    );
}
