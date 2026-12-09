/**
 * Return-to-merchant link for payment links created with a `redirect_url` (set by an integrating app, and checked against
 * the organisation's allowed origins when the link was created). This is only a convenience for the payer: the integrator
 * must still verify the payment server-side with GET /v1/payment-links/:id.
 */
export function buildReturnUrl(redirectUrl: string | null | undefined, linkId: string | null | undefined): string | null {
    if (!redirectUrl || !linkId) return null;
    try {
        const u = new URL(redirectUrl);
        const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
        if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return null; // never javascript:, data:, etc.
        if (u.username || u.password) return null;
        u.searchParams.set('moneywise_link', linkId);
        u.searchParams.set('moneywise_status', 'paid');
        return u.toString();
    } catch { return null; }
}
