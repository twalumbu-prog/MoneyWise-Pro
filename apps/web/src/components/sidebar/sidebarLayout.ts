/**
 * The order and visibility of the business sidebar's items, as the person arranged them. Pure rules (no React, no
 * storage) so they can be tested on their own. A saved arrangement is never trusted: unknown and repeated items are
 * dropped, anything new to the app slots in where it belongs by default, and locked items can't be hidden.
 */

export const SECTION_IDS = ['general', 'services', 'support'] as const;
export type SectionId = (typeof SECTION_IDS)[number];
export const SECTION_TITLES: Record<SectionId, string> = { general: 'General', services: 'Services', support: 'Support' };

export interface CatalogEntry {
    id: string;
    section: SectionId;
    /** Off until the person ticks it (the apps). */
    defaultHidden?: boolean;
    /** Always shown: hiding it would strand the person. */
    locked?: boolean;
}

export interface SidebarLayout {
    sections: Record<SectionId, string[]>;
    hidden: string[];
}

export function resolveLayout(saved: unknown, catalog: CatalogEntry[]): SidebarLayout {
    const byId = new Map(catalog.map((c) => [c.id, c]));
    const raw = (saved && typeof saved === 'object' ? saved : {}) as { sections?: Record<string, unknown>; hidden?: unknown };
    const seen = new Set<string>();
    const sections = { general: [], services: [], support: [] } as Record<SectionId, string[]>;

    for (const s of SECTION_IDS) {
        const list = raw.sections?.[s];
        if (!Array.isArray(list)) continue;
        for (const id of list) {
            if (typeof id !== 'string' || !byId.has(id) || seen.has(id)) continue;
            seen.add(id);
            sections[s].push(id);
        }
    }

    const hidden = new Set((Array.isArray(raw.hidden) ? raw.hidden : []).filter((id): id is string => typeof id === 'string' && seen.has(id)));

    // Anything the arrangement doesn't mention goes after its nearest earlier default neighbour, else at the top.
    catalog.forEach((entry, index) => {
        if (seen.has(entry.id)) return;
        const list = sections[entry.section];
        let at = 0;
        for (let i = index - 1; i >= 0; i--) {
            const found = list.indexOf(catalog[i].id);
            if (found >= 0) { at = found + 1; break; }
        }
        list.splice(at, 0, entry.id);
        seen.add(entry.id);
        if (entry.defaultHidden) hidden.add(entry.id);
    });

    for (const entry of catalog) if (entry.locked) hidden.delete(entry.id);
    return { sections, hidden: [...hidden] };
}

/** Headings and items in one list, which is what dragging between sections works on. */
export const headerKey = (s: SectionId) => `section:${s}`;
export const toFlat = (layout: SidebarLayout): string[] => SECTION_IDS.flatMap((s) => [headerKey(s), ...layout.sections[s]]);

export function fromFlat(flat: string[], hidden: string[]): SidebarLayout {
    const sections = { general: [], services: [], support: [] } as Record<SectionId, string[]>;
    // Anything dragged above the first heading belongs to the first section.
    let current: SectionId = 'general';
    for (const key of flat) {
        const header = SECTION_IDS.find((s) => headerKey(s) === key);
        if (header) current = header;
        else sections[current].push(key);
    }
    return { sections, hidden };
}

/** One step up or down (the keyboard's version of dragging), crossing into the next section at an edge. */
export function moveByStep(layout: SidebarLayout, id: string, step: -1 | 1): SidebarLayout {
    const flat = toFlat(layout);
    const from = flat.indexOf(id);
    const to = from + step;
    // Index 0 is the first heading: nothing goes above it.
    if (from < 0 || to < 1 || to >= flat.length) return layout;
    [flat[from], flat[to]] = [flat[to], flat[from]];
    return fromFlat(flat, layout.hidden);
}

export function toggleHidden(layout: SidebarLayout, id: string, catalog: CatalogEntry[]): SidebarLayout {
    if (catalog.find((c) => c.id === id)?.locked) return layout;
    const hidden = layout.hidden.includes(id) ? layout.hidden.filter((h) => h !== id) : [...layout.hidden, id];
    return { sections: layout.sections, hidden };
}
