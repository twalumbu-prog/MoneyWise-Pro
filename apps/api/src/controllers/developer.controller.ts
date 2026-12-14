import { randomBytes, createHash } from 'crypto';
import { supabase } from '../lib/supabase';
import { invalidateApiKeyCache } from '../middleware/apiKey';
import { revokeGrant } from '../services/oauth.service';
import { normalizeOrigin, getOrCreateCallbackSecret, generateCallbackSecret } from '../services/paymentLinkCallback.service';

const MAX_ACTIVE_KEYS = 10;

function generateApiKey(env: 'live' | 'test' = 'live'): { raw: string; hash: string; prefix: string } {
    const secret = randomBytes(24).toString('hex'); // 48 hex chars
    const raw = `mwp_${env}_${secret}`;
    const hash = createHash('sha256').update(raw).digest('hex');
    const prefix = raw.slice(0, 20); // e.g. "mwp_live_a1b2c3d4e5f6"
    return { raw, hash, prefix };
}

export const listApiKeys = async (req: any, res: any) => {
    const orgId = req.user.organization_id;

    const { data, error } = await supabase
        .from('api_keys')
        .select('id, name, key_prefix, scopes, last_used_at, created_at, revoked_at')
        .eq('organization_id', orgId)
        .order('created_at', { ascending: false });

    if (error) {
        console.error('[Developer] list keys:', error.message);
        return res.status(500).json({ error: 'Failed to fetch API keys' });
    }

    res.json(data ?? []);
};

export const createApiKey = async (req: any, res: any) => {
    const orgId = req.user.organization_id;
    const userId = req.user.id;
    const { name, scopes = ['read'] } = req.body;

    if (!name || typeof name !== 'string' || name.trim().length < 1 || name.trim().length > 60) {
        return res.status(400).json({ error: 'A name of 1–60 characters is required' });
    }

    const { count: activeCount } = await supabase
        .from('api_keys')
        .select('id', { count: 'exact', head: true })
        .eq('organization_id', orgId)
        .is('revoked_at', null);
    if ((activeCount ?? 0) >= MAX_ACTIVE_KEYS) {
        return res.status(400).json({ error: `You can have at most ${MAX_ACTIVE_KEYS} active API keys. Revoke one first.` });
    }

    const validScopes = ['read', 'write'];
    const cleanScopes = Array.isArray(scopes)
        ? [...new Set((scopes as string[]).filter(s => validScopes.includes(s)))]
        : [];
    if (cleanScopes.length === 0) {
        return res.status(400).json({ error: 'At least one valid scope (read, write) is required' });
    }

    const { raw, hash, prefix } = generateApiKey('live');

    const { data, error } = await supabase
        .from('api_keys')
        .insert({
            organization_id: orgId,
            created_by: userId.startsWith('api-key:') ? null : userId,
            name: name.trim(),
            key_hash: hash,
            key_prefix: prefix,
            scopes: cleanScopes,
        })
        .select('id, name, key_prefix, scopes, created_at')
        .single();

    if (error) {
        console.error('[Developer] create key:', error.message);
        return res.status(500).json({ error: 'Failed to create API key' });
    }

    res.status(201).json({
        ...data,
        // Return the raw key only here — it can never be retrieved again
        key: raw,
    });
};

export const revokeApiKey = async (req: any, res: any) => {
    const orgId = req.user.organization_id;
    const { id } = req.params;

    const { data, error } = await supabase
        .from('api_keys')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', id)
        .eq('organization_id', orgId)
        .select('id')
        .maybeSingle();

    if (error) {
        console.error('[Developer] revoke key:', error.message);
        return res.status(500).json({ error: 'Failed to revoke API key' });
    }
    if (!data) {
        return res.status(404).json({ error: 'API key not found' });
    }

    invalidateApiKeyCache(data.id);
    res.json({ message: 'API key revoked successfully' });
};

// ── Connected apps (OAuth grants) ────────────────────────────────────────────

export const listConnectedApps = async (req: any, res: any) => {
    const { data, error } = await supabase
        .from('oauth_grants')
        .select('id, scopes, created_at, last_used_at, oauth_clients(name, description, logo_url)')
        .eq('organization_id', req.user.organization_id)
        .is('revoked_at', null)
        .order('created_at', { ascending: false });

    if (error) {
        console.error('[Developer] list connected apps:', error.message);
        return res.status(500).json({ error: 'Failed to fetch connected apps' });
    }

    res.json(
        (data ?? []).map((g: any) => ({
            id: g.id,
            name: g.oauth_clients?.name ?? 'Unknown app',
            description: g.oauth_clients?.description ?? null,
            logo_url: g.oauth_clients?.logo_url ?? null,
            scopes: g.scopes,
            connected_at: g.created_at,
            last_used_at: g.last_used_at,
        }))
    );
};

export const revokeConnectedApp = async (req: any, res: any) => {
    const { data, error } = await supabase
        .from('oauth_grants')
        .select('id')
        .eq('id', req.params.id)
        .eq('organization_id', req.user.organization_id)
        .is('revoked_at', null)
        .maybeSingle();

    if (error) {
        console.error('[Developer] revoke connected app lookup:', error.message);
        return res.status(500).json({ error: 'Failed to disconnect app' });
    }
    if (!data) return res.status(404).json({ error: 'Connected app not found' });

    await revokeGrant(data.id);
    res.json({ message: 'App disconnected' });
};

// ── Payment-link return/callback settings (allowed origins + signing secret) ──

const MAX_ALLOWED_ORIGINS = 20;

export const getPaymentLinkSettings = async (req: any, res: any) => {
    const orgId = req.user.organization_id;
    const { data, error } = await supabase.from('organizations').select('link_allowed_origins').eq('id', orgId).maybeSingle();
    if (error) return res.status(500).json({ error: 'Failed to load settings' });
    const secret = await getOrCreateCallbackSecret(orgId);
    res.json({ allowed_origins: (data as any)?.link_allowed_origins ?? [], callback_secret: secret });
};

export const updatePaymentLinkSettings = async (req: any, res: any) => {
    const orgId = req.user.organization_id;
    const { allowed_origins, rotate_secret } = req.body ?? {};
    const patch: Record<string, any> = {};
    if (allowed_origins !== undefined) {
        if (!Array.isArray(allowed_origins) || allowed_origins.length > MAX_ALLOWED_ORIGINS) {
            return res.status(400).json({ error: `\`allowed_origins\` must be an array of at most ${MAX_ALLOWED_ORIGINS} origins` });
        }
        const origins: string[] = [];
        for (const raw of allowed_origins) {
            const n = normalizeOrigin(raw);
            if (!n.ok) return res.status(400).json({ error: n.error.replace('`origin`', `\`${String(raw).slice(0, 80)}\``) });
            if (!origins.includes(n.origin)) origins.push(n.origin);
        }
        patch.link_allowed_origins = origins;
    }
    if (rotate_secret === true) patch.link_callback_secret = generateCallbackSecret();
    if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nothing to update' });
    const { error } = await supabase.from('organizations').update(patch).eq('id', orgId);
    if (error) return res.status(500).json({ error: 'Failed to save settings' });
    return getPaymentLinkSettings(req, res);
};
