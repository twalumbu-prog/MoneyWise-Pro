import React from 'react';

/**
 * Gmail, WhatsApp, Facebook and Instagram as solid 3D blocks: a brand-coloured face with a raised logo, real depth
 * behind it (layers stepped back in Z) and a white sticker outline so they stand out on the navy card.
 */

const SIZE = 64;
const DEPTH = 14;

const mask = (file: string): React.CSSProperties => ({
    WebkitMask: `url(/integration-logos/${file}) center / contain no-repeat`,
    mask: `url(/integration-logos/${file}) center / contain no-repeat`,
});

const BLOCKS: { name: string; face: string; side: string; x: number; y: number; glyph: React.ReactNode }[] = [
    {
        name: 'Gmail', face: 'linear-gradient(145deg,#FFFFFF,#E4EAF5)', side: '#AEB9CF', x: 0, y: 40,
        glyph: <img src="/integration-logos/gmail.svg" alt="" className="h-10 w-10 object-contain" />,
    },
    {
        name: 'WhatsApp', face: 'linear-gradient(145deg,#4BE07C,#1DAA61)', side: '#0F7A43', x: 46, y: 6,
        glyph: <span className="h-10 w-10 bg-white" style={mask('whatsapp.svg')} />,
    },
    {
        name: 'Facebook', face: 'linear-gradient(145deg,#3B7BFF,#0A4FD6)', side: '#0730A8', x: 92, y: 40,
        glyph: <svg viewBox="28 8 48 80" className="h-11 w-7" fill="#fff"><path d="M57 86V55h11l2-14H57v-8c0-5 2-8 9-8h5V13c-2-.3-5-.7-9-.7-12 0-18 7-18 19V41H33v14h11v31z" /></svg>,
    },
    {
        name: 'Instagram', face: 'linear-gradient(45deg,#FEDA75 0%,#FA7E1E 25%,#D62976 55%,#962FBF 80%,#4F5BD5 100%)', side: '#7A1F86', x: 138, y: 6,
        glyph: <span className="h-9 w-9 bg-white" style={mask('instagram.svg')} />,
    },
];

const outline = ['2px 0', '-2px 0', '0 2px', '0 -2px'].map((o) => `drop-shadow(${o} 0 #fff)`).join(' ') + ' drop-shadow(-4px 10px 10px rgba(0,0,0,0.35))';

export const LogoBlocks: React.FC<{ className?: string }> = ({ className = '' }) => (
    <div role="img" aria-label={BLOCKS.map((b) => b.name).join(', ')} className={`relative h-[118px] w-[214px] shrink-0 xl:[zoom:1.2] ${className}`}>
        {BLOCKS.map((b, n) => (
            // The filter sits outside the 3D element: on it, it would flatten the depth.
            <span key={b.name} className="absolute block" style={{ left: b.x, top: b.y, width: SIZE, height: SIZE, zIndex: BLOCKS.length - n, filter: outline }}>
                <span className="block h-full w-full [perspective:500px]">
                    <span className="relative block h-full w-full [transform-style:preserve-3d]" style={{ transform: `rotateX(14deg) rotateY(-28deg) rotateZ(${n % 2 ? 8 : -10}deg)` }}>
                        {Array.from({ length: DEPTH }, (_, i) => (
                            <span key={i} className="absolute inset-0 rounded-[18px]" style={{ background: b.side, transform: `translateZ(${-(i + 1)}px)` }} />
                        ))}
                        <span className="absolute inset-0 rounded-[18px] shadow-[inset_0_2px_3px_rgba(255,255,255,0.55)]" style={{ background: b.face }} />
                        <span className="absolute inset-0 flex items-center justify-center [filter:drop-shadow(-1px_3px_2px_rgba(0,0,0,0.3))]" style={{ transform: 'translateZ(6px)' }}>{b.glyph}</span>
                    </span>
                </span>
            </span>
        ))}
    </div>
);
