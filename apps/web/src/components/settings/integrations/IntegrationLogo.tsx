import React from 'react';

export type IntegrationLogoKey = 'quickbooks' | 'sage' | 'lenco' | 'masterfees' | 'whatsapp' | 'facebook' | 'instagram' | 'gmail' | 'moneywise_app';

const SRC: Record<IntegrationLogoKey, string> = {
    quickbooks: '/integration-logos/quickbooks.svg',
    sage: '/integration-logos/sage.svg',
    lenco: '/integration-logos/lenco.png',
    masterfees: '/integration-logos/masterfees.png',
    // Brand logos from Composio's logo service (logos.composio.dev), kept here; the same ones onboarding uses.
    whatsapp: '/integration-logos/whatsapp-color.svg',
    facebook: '/integration-logos/facebook-color.svg',
    instagram: '/integration-logos/instagram-color.svg',
    gmail: '/integration-logos/gmail.svg',
    // The phone app's own icon (apps/mobile/assets/icon.png).
    moneywise_app: '/integration-logos/moneywise-app.png',
};

const ALT: Record<IntegrationLogoKey, string> = {
    quickbooks: 'QuickBooks', sage: 'Sage', lenco: 'Lenco', masterfees: 'Master Fees',
    whatsapp: 'WhatsApp', facebook: 'Facebook', instagram: 'Instagram', gmail: 'Gmail', moneywise_app: 'MoneyWise app',
};

/** Logos that are already a full app-icon tile: shown edge to edge, not as a mark on a white tile. */
const FULL_TILE: IntegrationLogoKey[] = ['moneywise_app'];

/** Brand mark on a white tile. `wide` is for wordmarks (Lenco), which would be unreadable squeezed into a square. */
export const IntegrationLogo: React.FC<{ name: IntegrationLogoKey; size?: number; wide?: boolean; className?: string }> = ({ name, size = 48, wide, className = '' }) => (
    FULL_TILE.includes(name) ? (
        <img src={SRC[name]} alt={ALT[name]} draggable={false} className={`rounded-xl shrink-0 shadow-sm ${className}`} style={{ height: size, width: size }} />
    ) : <div
        className={`rounded-xl bg-white border border-gray-100 flex items-center justify-center shrink-0 shadow-sm ${className}`}
        style={{ height: size, width: wide ? size * 2 : size }}
    >
        <img
            src={SRC[name]}
            alt={ALT[name]}
            draggable={false}
            style={wide ? { width: '75%' } : { width: size * 0.58, height: size * 0.58 }}
            className="object-contain"
        />
    </div>
);
