/**
 * Moved to `core` (packages/core/src/api/apiFetch.ts) so the native app shares
 * the same token-refresh and retry behaviour. Re-exported here so existing
 * call sites keep their import path.
 */
import axios from 'axios';
import { getActiveOrganizationId } from 'core';

export { apiFetch, apiJson, setActiveOrganizationId, getActiveOrganizationId } from 'core';

/**
 * The workspace this tab has open, as the header the API uses to pick the organization. Any request that
 * builds its own headers instead of going through apiFetch must include this, or the server falls back to
 * the user's stored default workspace and the request acts on the wrong organization.
 */
export function workspaceHeader(): Record<string, string> {
    const id = getActiveOrganizationId();
    return id ? { 'x-organization-id': id } : {};
}

// axios calls to our API (New Sale, recipient lookups, …) carry the open workspace too.
const API_BASE = (import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/$/, '');
axios.interceptors.request.use((config) => {
    const id = getActiveOrganizationId();
    const url = String(config.url || '');
    const isOurApi = url.startsWith(API_BASE) || (!/^https?:\/\//i.test(url) && !config.baseURL);
    if (id && isOurApi) {
        config.headers = config.headers ?? ({} as any);
        if (!(config.headers as any)['x-organization-id']) (config.headers as any)['x-organization-id'] = id;
    }
    return config;
});
