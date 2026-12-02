/**
 * Pictures uploaded while the app used an earlier Supabase project still carry that project's address, and that project now refuses
 * to serve files (402), so those photos showed up broken. The same files exist in the current project's storage under the same path,
 * so a storage link pointing at any other Supabase host is rewritten to the current one.
 */
export const currentStorageUrl = (url: string | null | undefined): string | null => {
    if (!url || typeof url !== 'string') return null;
    const u = url.trim();
    if (!u) return null;
    try {
        const currentHost = new URL(process.env.SUPABASE_URL || '').host;
        const parsed = new URL(u);
        if (/\.supabase\.co$/i.test(parsed.host) && parsed.host !== currentHost && parsed.pathname.startsWith('/storage/')) {
            parsed.host = currentHost;
            return parsed.toString();
        }
    } catch { /* not an absolute URL: leave it */ }
    return u;
};
