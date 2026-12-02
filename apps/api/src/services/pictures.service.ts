import { supabase } from '../lib/supabase';
import { currentStorageUrl } from '../lib/storageUrl';

/**
 * A person's picture is theirs, whichever workspace they happen to be in. It is the one on their own personal workspace (what Home
 * shows them), else the one they chose in their profile. A business's logo is never used as a person's picture.
 */
interface Workspace { id: string; logo_url: string | null; is_personal: boolean | null; name: string | null; created_at?: string | null }

/** Older personal workspaces carry no flag: the same name test the apps use, and only theirs if nobody else is in it. */
const looksPersonal = (name: string | null) => /workspace|personal|individual|private/i.test(name ?? '');

/** Which of a person's workspaces is their own: a flagged personal one first, else a personal-sounding one that only they are in. */
export function ownWorkspace(workspaces: Workspace[], memberCounts: Map<string, number>): Workspace | null {
    const oldest = (list: Workspace[]) => [...list].sort((a, b) => Number(!!b.logo_url) - Number(!!a.logo_url) || String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')))[0] ?? null;
    return oldest(workspaces.filter((w) => w.is_personal === true))
        ?? oldest(workspaces.filter((w) => looksPersonal(w.name) && (memberCounts.get(w.id) ?? 0) <= 1));
}

const chunks = <T>(list: T[], n = 200) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

export interface OwnPicture { url: string | null; hasWorkspace: boolean }

/** user id → their picture. Never throws: no picture (initials) is the safe answer. */
export async function ownPictures(userIds: string[]): Promise<Map<string, OwnPicture>> {
    const out = new Map<string, OwnPicture>();
    for (const ids of chunks(Array.from(new Set(userIds.filter(Boolean))))) {
        const [{ data: users }, { data: memberships }] = await Promise.all([
            supabase.from('users').select('id, avatar_url, organization_id').in('id', ids),
            supabase.from('user_organizations').select('user_id, organization_id').in('user_id', ids).limit(1000),
        ]);
        const orgsOf = new Map<string, Set<string>>();
        const add = (user: string, org: string | null) => { if (org) orgsOf.set(user, (orgsOf.get(user) ?? new Set()).add(org)); };
        for (const m of (memberships ?? []) as any[]) add(m.user_id, m.organization_id);
        for (const u of (users ?? []) as any[]) add(u.id, u.organization_id);

        const orgIds = Array.from(new Set([...orgsOf.values()].flatMap((s) => [...s])));
        const orgs: Workspace[] = [];
        for (const part of chunks(orgIds)) {
            const { data } = await supabase.from('organizations').select('id, name, logo_url, is_personal, created_at').in('id', part);
            orgs.push(...((data ?? []) as Workspace[]));
        }
        // Only the unflagged, personal-sounding ones need a head count.
        const unsure = orgs.filter((o) => !o.is_personal && looksPersonal(o.name)).map((o) => o.id);
        const counts = new Map<string, number>();
        for (const part of chunks(unsure)) {
            const { data } = await supabase.from('user_organizations').select('organization_id').in('organization_id', part).limit(1000);
            for (const m of (data ?? []) as any[]) counts.set(m.organization_id, (counts.get(m.organization_id) ?? 0) + 1);
        }
        const byId = new Map(orgs.map((o) => [o.id, o]));
        for (const u of (users ?? []) as any[]) {
            const own = ownWorkspace([...(orgsOf.get(u.id) ?? [])].map((id) => byId.get(id)).filter((o): o is Workspace => !!o), counts);
            out.set(u.id, { url: currentStorageUrl(own?.logo_url) ?? currentStorageUrl(u.avatar_url), hasWorkspace: !!own });
        }
    }
    return out;
}

/** The person's own (personal) workspace, or null. */
export async function ownWorkspaceId(userId: string): Promise<string | null> {
    const [{ data: user }, { data: memberships }] = await Promise.all([
        supabase.from('users').select('organization_id').eq('id', userId).maybeSingle(),
        supabase.from('user_organizations').select('organization_id').eq('user_id', userId),
    ]);
    const ids = Array.from(new Set([(user as any)?.organization_id, ...(memberships ?? []).map((m: any) => m.organization_id)].filter(Boolean)));
    if (!ids.length) return null;
    const [{ data: orgs }, { data: members }] = await Promise.all([
        supabase.from('organizations').select('id, name, logo_url, is_personal, created_at').in('id', ids),
        supabase.from('user_organizations').select('organization_id').in('organization_id', ids).limit(1000),
    ]);
    const counts = new Map<string, number>();
    for (const m of (members ?? []) as any[]) counts.set(m.organization_id, (counts.get(m.organization_id) ?? 0) + 1);
    return ownWorkspace((orgs ?? []) as Workspace[], counts)?.id ?? null;
}
