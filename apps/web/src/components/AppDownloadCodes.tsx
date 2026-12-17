import React from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { APP_LINKS } from '../lib/appLinks';

const STORES = [
    { key: 'ios', label: 'iPhone (TestFlight)', href: APP_LINKS.ios },
    { key: 'android', label: 'Android (Google Play)', href: APP_LINKS.android },
];

/** A QR code and link for each phone, side by side. On a narrow screen (already on a phone) only the links show. */
export const AppDownloadCodes: React.FC<{ size?: number; onOpen?: () => void }> = ({ size = 112, onOpen }) => (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {STORES.map((s) => (
            <div key={s.key} className="flex flex-col items-center gap-2">
                <div className="hidden rounded-xl bg-white p-2 ring-1 ring-black/5 sm:block"><QRCodeSVG value={s.href} size={size} /></div>
                <a href={s.href} target="_blank" rel="noreferrer" onClick={onOpen} className="text-center text-sm font-medium text-gray-900 underline">{s.label}</a>
            </div>
        ))}
    </div>
);
