import { useCallback, useState } from 'react';
import { resolveLayout, type CatalogEntry, type SidebarLayout } from './sidebarLayout';

const read = (key: string | null): unknown => {
    if (!key) return null;
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
};

/** The person's arrangement for this workspace, kept in this browser. A null key means it can't be customised. */
export function useSidebarLayout(key: string | null, catalog: CatalogEntry[]) {
    const [state, setState] = useState(() => ({ key, saved: read(key) }));
    // Another workspace or person: read theirs before drawing anything.
    if (state.key !== key) setState({ key, saved: read(key) });
    const layout = resolveLayout(state.key === key ? state.saved : read(key), catalog);

    const save = useCallback((next: SidebarLayout) => {
        setState({ key, saved: next });
        if (key) try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* storage blocked: kept until reload */ }
    }, [key]);
    const reset = useCallback(() => {
        setState({ key, saved: null });
        if (key) try { localStorage.removeItem(key); } catch { /* nothing to remove */ }
    }, [key]);

    return { layout, save, reset };
}
