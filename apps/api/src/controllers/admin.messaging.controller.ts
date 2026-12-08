import { Request, Response } from 'express';
import { supabase } from '../lib/supabase';
import { graphVersion, saveConnection } from '../services/meta.service';

/**
 * POST /admin/messaging/whatsapp-attach — super-admin only.
 *
 * Attaches a WhatsApp number to a workspace using a long-lived token (a Meta system-user token) instead of Embedded
 * Signup. For numbers Embedded Signup can't offer, such as the app's own developer test number used in App Review.
 * The token is checked against the number, the app is subscribed to the account's webhooks, and the token is stored
 * encrypted exactly as the normal connect flow stores it.
 *
 * Body: { organizationId, wabaId, phoneNumberId, accessToken, force? }
 * `force` moves the number from another workspace; without it a number live elsewhere is refused.
 */
export const attachWhatsAppNumber = async (req: Request, res: Response) => {
    const { organizationId, wabaId, phoneNumberId, accessToken, force } = req.body || {};
    for (const [k, v] of Object.entries({ organizationId, wabaId, phoneNumberId, accessToken })) {
        if (typeof v !== 'string' || !v.trim()) return res.status(400).json({ error: `${k} is required` });
    }

    const { data: org } = await supabase.from('organizations').select('id, name').eq('id', organizationId).maybeSingle();
    if (!org) return res.status(404).json({ error: 'Workspace not found' });

    const { data: existing } = await supabase.from('messaging_connections')
        .select('id, organization_id, status').eq('platform', 'WHATSAPP').eq('external_id', phoneNumberId).maybeSingle();
    if (existing && existing.organization_id !== organizationId && existing.status !== 'DISCONNECTED' && force !== true) {
        return res.status(409).json({ error: 'This number is live in another workspace. Send force: true to move it.', organizationId: existing.organization_id });
    }

    const graph = async (path: string, method = 'GET', query: Record<string, string> = {}) => {
        const url = new URL(`https://graph.facebook.com/${graphVersion()}/${path}`);
        for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
        const resp = await fetch(url, { method, headers: { Authorization: `Bearer ${accessToken}` } });
        const body: any = await resp.json().catch(() => ({}));
        if (!resp.ok || body?.error) {
            const e = body?.error;
            throw new Error(`Meta refused ${method} ${path} (${resp.status}, code ${e?.code ?? '?'}): ${e?.message ?? 'no message'}`);
        }
        return body;
    };

    try {
        // The token must really control this number.
        const numbers = await graph(`${encodeURIComponent(wabaId)}/phone_numbers`, 'GET', { fields: 'id,verified_name,display_phone_number,platform_type,status' });
        const number = (numbers.data || []).find((n: any) => String(n.id) === phoneNumberId);
        if (!number) return res.status(400).json({ error: 'That number is not in this WhatsApp Business account for this token' });

        await graph(`${encodeURIComponent(wabaId)}/subscribed_apps`, 'POST');

        const userId = (req as any).user?.id;
        const { data, error } = await saveConnection({
            organizationId, userId: userId === 'service-role-admin' ? undefined : userId, platform: 'WHATSAPP',
            externalId: phoneNumberId, parentExternalId: wabaId, displayName: number.verified_name, displayPhone: number.display_phone_number,
            accessToken, expiresAt: null,
        });
        if (error || !data) return res.status(500).json({ error: error?.message || 'Could not save the connection' });

        await supabase.from('audit_logs').insert({
            entity_type: 'MESSAGING_CONNECTION', entity_id: data.id, action: 'MESSAGING_CONNECTED_BY_ADMIN',
            user_id: userId === 'service-role-admin' ? null : userId,
            changes: { organization_id: organizationId, platform: 'WHATSAPP', display_phone: number.display_phone_number, moved_from: existing?.organization_id ?? null },
        }).then(() => undefined, () => undefined);

        res.json({
            success: true, connectionId: data.id, workspace: org.name, displayPhone: number.display_phone_number,
            verifiedName: number.verified_name, platformType: number.platform_type, numberStatus: number.status,
        });
    } catch (e: any) {
        console.error('[Admin] WhatsApp attach failed:', e?.message);
        res.status(500).json({ error: e?.message || 'Attach failed' });
    }
};
