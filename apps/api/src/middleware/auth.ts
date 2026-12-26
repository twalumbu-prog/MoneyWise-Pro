import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { supabase } from '../lib/supabase';

// Simplified for direct ANY access to bypass Vercel TS environment issues
export type AuthRequest = any;

// Supabase signs access tokens with this project secret (HS256). Verifying
// the signature locally skips the network round-trip to GoTrue's /user
// endpoint, which was previously hit on every single API request. Falls
// back to the remote getUser() check below when this isn't configured, so
// deployments that haven't set it yet don't hard-break.
//
// Set it to "disabled" to force the remote check. Vercel won't store an empty
// value, so that is how a preview branch overrides an inherited secret when its
// Supabase project signs tokens with asymmetric keys (ES256), which the HS256
// check below can never verify.
const SUPABASE_JWT_SECRET =
    process.env.SUPABASE_JWT_SECRET && process.env.SUPABASE_JWT_SECRET.trim().toLowerCase() !== 'disabled'
        ? process.env.SUPABASE_JWT_SECRET
        : undefined;

// Decoded shape of a Supabase access token payload (subset we use).
interface SupabaseAccessTokenPayload {
    sub: string;
    email?: string;
    phone?: string;
    role?: string; // Postgres role claim (e.g. "authenticated"), not our app role
    app_metadata?: Record<string, any>;
    user_metadata?: Record<string, any>;
    exp: number;
}

function verifyTokenLocally(token: string): { id: string; email?: string; phone?: string; app_metadata?: Record<string, any>; user_metadata?: Record<string, any> } {
    const decoded = jwt.verify(token, SUPABASE_JWT_SECRET as string, {
        algorithms: ['HS256'],
    }) as SupabaseAccessTokenPayload;

    if (!decoded.sub) {
        throw new Error('Token missing sub claim');
    }

    return {
        id: decoded.sub,
        email: decoded.email,
        phone: decoded.phone,
        app_metadata: decoded.app_metadata,
        user_metadata: decoded.user_metadata,
    };
}

/**
 * Loads role + organization_id for an authenticated user.
 *
 * Distinguishes two cases the old inline version collapsed into one:
 *   • `ok: false` — the lookup itself failed. The user's membership is unknown,
 *     so the request must not proceed: continuing with organization_id
 *     undefined makes every downstream controller report "User does not belong
 *     to an organization", which is both wrong and, for any query that forgets
 *     to scope, unsafe.
 *   • `ok: true` with a null organization_id — the row exists and the user
 *     genuinely has no org yet (freshly registered, pre-onboarding). That is a
 *     valid state and must keep working.
 *
 * Retries once, mirroring the client-side lookup in AuthContext.tsx: this query
 * races token refresh and brief Supabase blips, and a single failure was
 * previously enough to break an otherwise healthy session.
 */
async function loadUserProfile(
    userId: string
): Promise<{ ok: true; profile: { role: string; organization_id: string | null } | null } | { ok: false }> {
    for (let attempt = 0; attempt < 2; attempt++) {
        const { data, error } = await supabase
            .from('users')
            .select('role, organization_id')
            .eq('id', userId)
            .maybeSingle();

        if (!error) return { ok: true, profile: data ?? null };

        console.warn(`[Auth] Profile lookup failed for ${userId} (attempt ${attempt + 1}): ${error.message}`);
        if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 250));
    }
    return { ok: false };
}

/**
 * Per-device active organization.
 *
 * `users.organization_id` is ONE value per person, so using it as "the" active organization made a
 * switch on one device (phone, laptop) change it for every other device signed in as the same user.
 * Clients now send the organization THEY are working in as `x-organization-id`; if the user really is
 * an ACTIVE member of it, that organization (and their role/employee id in it) is used for this request
 * instead of the shared default. Anything else — no header, a malformed one, or an organization the
 * user doesn't belong to — falls back to the stored default, so this can never grant access to an
 * organization the user isn't a member of (membership is checked server-side every time).
 */
const ORG_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const membershipCache = new Map<string, { at: number; value: { role: string; employee_id: string | null } | null }>();
const MEMBERSHIP_TTL_MS = 30_000;

async function applyOrganizationOverride(req: any, user: any): Promise<void> {
    const wanted = String(req.headers['x-organization-id'] || '').trim();
    if (!wanted || !ORG_UUID.test(wanted) || wanted === user.organization_id) return;
    await actInOrganization(user, wanted);
}

/** Switches this request to `wanted` (organization, role, employee id) if the user is an ACTIVE member of it; false, and unchanged, if not. */
export async function actInOrganization(user: any, wanted: string): Promise<boolean> {
    const key = `${user.id}:${wanted}`;
    const hit = membershipCache.get(key);
    let membership = hit && Date.now() - hit.at < MEMBERSHIP_TTL_MS ? hit.value : undefined;
    if (membership === undefined) {
        const { data, error } = await supabase
            .from('user_organizations')
            .select('role, employee_id, status')
            .eq('user_id', user.id)
            .eq('organization_id', wanted)
            .maybeSingle();
        if (error) return false; // can't verify → keep the default rather than guess
        membership = data && data.status === 'ACTIVE' ? { role: data.role, employee_id: data.employee_id ?? null } : null;
        membershipCache.set(key, { at: Date.now(), value: membership });
        if (membershipCache.size > 2000) membershipCache.clear();
    }
    if (!membership) return false;
    user.organization_id = wanted;
    user.role = membership.role;
    user.employee_id = membership.employee_id;
    return true;
}

export const requireAuth = async (req: any, res: any, next: any) => {
    const authHeader = req.headers.authorization;
    console.log(`[Auth] Incoming request: ${req.method} ${req.path}`);

    if (!authHeader) {
        console.log('[Auth] Missing authorization header');
        return res.status(401).json({ error: 'Missing authorization header' });
    }

    const token = authHeader.split(' ')[1];

    // Testing/Admin bypass: Allow service role key directly
    if (token === process.env.SUPABASE_SERVICE_ROLE_KEY) {
        console.log('[Auth] Authenticated via Service Role Key (Bypass)');
        req.user = {
            id: 'service-role-admin',
            role: 'ADMIN',
            organization_id: '00000000-0000-0000-0000-000000000000' // Provide a dummy UUID for bypass
        };
        (next as any)();
        return;
    }

    try {
        console.log(`[Auth] Verifying token (prefix): ${token?.substring(0, 10)}...`);

        let user: any = null;
        let authError: any = null;

        // Fast path: verify the JWT signature locally instead of round-tripping
        // to Supabase's Auth server. This is the same signature Supabase's own
        // getUser() validates, so it's equally secure but removes the network
        // dependency for the common case (every authenticated request).
        if (SUPABASE_JWT_SECRET) {
            try {
                user = verifyTokenLocally(token);
            } catch (verifyErr: any) {
                console.error('[Auth] Local JWT verification failed:', verifyErr.message);
                const isExpired = verifyErr.name === 'TokenExpiredError';
                return res.status(401).json({
                    error: isExpired ? 'Token expired' : 'Invalid token',
                    details: verifyErr.message,
                });
            }

            console.log(`[Auth] User authenticated locally: ${user.id}`);
            const lookup = await loadUserProfile(user.id);

            // Role and organization come ONLY from public.users. Never from the token's metadata (user_metadata is
            // editable by the signed-in person) and never from a default — a failed lookup must refuse, not guess.
            if (!lookup.ok) {
                console.warn(`[Auth] Profile lookup failed for ${user.id}. Refusing with 503 rather than guessing.`);
                return res.status(503).json({
                    error: 'Could not load your account context. Please try again.',
                });
            } else if (!lookup.profile) {
                // Same as the remote path below: no role, no organization. Controllers that need one refuse.
                console.warn(`[Auth] User profile not found for ${user.id}. Continuing with no role or organization.`);
                user.role = undefined;
                user.organization_id = undefined;
            } else {
                user.role = lookup.profile.role;
                user.organization_id = lookup.profile.organization_id;
                await applyOrganizationOverride(req, user);
            }

            req.user = user;
            (next as any)();
            return;
        }

        // Fallback: no local secret configured, use Supabase's remote getUser().
        let retries = 3;

        while (retries > 0) {
            try {
                const result = await (supabase.auth as any).getUser(token);
                user = result.data.user;
                authError = result.error;

                if (!authError && user) break;

                // Supabase's auth-js throws a distinct AuthRetryableFetchError (name)
                // for anything transient: real network failures (status 0) AND any
                // 502/503/504 from Supabase's own Auth servers. The old check here
                // only matched status 0 / a Node fetch-failure message, so a brief
                // 5xx blip from Supabase Auth was treated as "invalid token" and
                // surfaced as an immediate 401 - which the frontend reacts to by
                // force-signing the user out, even though their session was fine.
                if (authError && authError.name === 'AuthRetryableFetchError') {
                    console.warn(`[Auth] Transient error (status=${authError.status}), retrying... (${retries} left)`);
                    retries--;
                    await new Promise(resolve => setTimeout(resolve, 1000));
                    continue;
                }
                break;
            } catch (fetchErr: any) {
                console.warn(`[Auth] Fetch error, retrying... (${retries} left):`, fetchErr.message);
                retries--;
                if (retries === 0) throw fetchErr;
                await new Promise(resolve => setTimeout(resolve, 1000));
            }
        }

        if (authError || !user) {
            console.error('[Auth] Token verification failed:', authError);
            return res.status(401).json({
                error: 'Invalid token',
                details: authError?.message || 'User not found'
            });
        }

        console.log(`[Auth] User authenticated: ${user.id}`);

        // Fetch user profile (role, organization_id)
        const lookup = await loadUserProfile(user.id);

        if (!lookup.ok) {
            return res.status(503).json({
                error: 'Could not load your account context. Please try again.',
            });
        }
        if (!lookup.profile) {
            console.warn(`[Auth] User profile not found for ${user.id}. Tables might be out of sync.`);
            // Not blocked: a user can legitimately exist without an organization
            // before onboarding. Controllers requiring one still check.
        } else {
            user.role = lookup.profile.role;
            user.organization_id = lookup.profile.organization_id;
            await applyOrganizationOverride(req, user);
        }

        req.user = user;
        (next as any)();
    } catch (err: any) {
        console.error('[Auth] Internal error:', err);
        return res.status(500).json({
            error: 'Internal server error during authentication',
            details: err.message
        });
    }
};

/**
 * Attach req.user when the caller presents a valid Supabase session, but never
 * reject the request.
 *
 * For endpoints that accept EITHER a signed-in user OR a machine caller holding
 * a shared secret (the weekly-highlights cron, for example). The handler itself
 * decides what's acceptable — this middleware only makes the user context
 * available when there is one. A bearer token that isn't a valid session (such
 * as the cron secret) simply passes through unauthenticated.
 */
export const optionalAuth = async (req: any, _res: any, next: any) => {
    const authHeader = req.headers.authorization;
    if (!authHeader) return (next as any)();

    const token = authHeader.split(' ')[1];
    if (!token) return (next as any)();

    if (token === process.env.SUPABASE_SERVICE_ROLE_KEY) {
        req.user = {
            id: 'service-role-admin',
            role: 'ADMIN',
            organization_id: '00000000-0000-0000-0000-000000000000',
        };
        return (next as any)();
    }

    try {
        let user: any = null;

        if (SUPABASE_JWT_SECRET) {
            user = verifyTokenLocally(token);
        } else {
            const result = await (supabase.auth as any).getUser(token);
            user = result.data?.user;
        }

        if (user?.id) {
            const { data: profile } = await supabase
                .from('users')
                .select('role, organization_id')
                .eq('id', user.id)
                .single();

            if (profile) {
                user.role = profile.role;
                user.organization_id = profile.organization_id;
            }
            req.user = user;
        }
    } catch {
        // Not a user session (or an expired one) — carry on unauthenticated.
    }

    (next as any)();
};

export const requireRole = (allowedRoles: string[]) => {
    return async (req: any, res: any, next: any) => {
        if (!req.user) {
            console.log('[Auth] requireRole: No user on request');
            return res.status(401).json({ error: 'Authentication required' });
        }

        try {
            // Service role bypass
            if (req.user.id === 'service-role-admin') {
                console.log('[Auth] requireRole: Service role bypass');
                (next as any)();
                return;
            }

            // Use already attached role if available
            let userRole = req.user.role;

            if (!userRole) {
                console.log(`[Auth] requireRole: Checking role for User ${req.user.id} from DB fallback...`);
                // Fetch user role from database
                const { data, error } = await supabase
                    .from('users')
                    .select('role')
                    .eq('id', req.user.id)
                    .single();

                if (error || !data) {
                    console.error(`[Auth] requireRole: ❌ Error fetching user role for ${req.user.id}:`, error?.message || 'Not found');
                    return res.status(403).json({ error: 'User profile not found' });
                }
                userRole = data.role;
            }

            console.log(`[Auth] requireRole: ✅ User ${req.user.id} has role ${userRole}. Allowed: ${allowedRoles.join(', ')}`);

            if (!userRole || !allowedRoles.includes(userRole)) {
                console.warn(`[Auth] requireRole: ⛔ Access denied for role: ${userRole}. Required: ${allowedRoles.join(', ')}`);
                return res.status(403).json({ error: 'Permission denied', details: `Required one of: ${allowedRoles.join(', ')}` });
            }

            // Attach role to user object for downstream use
            req.user.role = userRole;
            (next as any)();
        } catch (err: any) {
            console.error('[Auth] requireRole: ❌ Internal error:', err);
            return res.status(500).json({ error: 'Internal server error during role verification' });
        }
    };
};

