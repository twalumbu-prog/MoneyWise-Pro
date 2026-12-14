/**
 * BUSINESS_V2 onboarding has no chart-of-accounts step: the chart is built for the business in the background, before
 * anything needs categories (the first look / "Classify with AI"). A new business only has its balance-sheet accounts.
 * Built once; a chart that already has income or expense accounts is left exactly as it is.
 */
import { supabase } from '../../lib/supabase';
import { generateOnboardingCoa } from '../onboarding-coa.service';

const pending = new Map<string, Promise<void>>();

async function build(orgId: string): Promise<void> {
    const { data: existing, error } = await supabase.from('accounts').select('id').eq('organization_id', orgId).in('type', ['INCOME', 'EXPENSE']).limit(1);
    if (error) throw error;
    if (!existing?.length) {
        const [org, profile, products] = await Promise.all([
            supabase.from('organizations').select('name').eq('id', orgId).single(),
            supabase.from('business_profiles').select('industries, store_categories').eq('organization_id', orgId).maybeSingle(),
            supabase.from('products').select('name, product_type, category').eq('organization_id', orgId).limit(100),
        ]);
        const { accounts } = await generateOnboardingCoa({
            organizationName: org.data?.name || 'Business',
            industries: profile.data?.industries || [],
            storeCategories: profile.data?.store_categories || [],
            products: products.data || [],
        });
        const { error: writeError } = await supabase.from('accounts').upsert(accounts.map((a) => ({
            organization_id: orgId, code: a.code, name: a.name,
            type: a.subtype === 'Revenue' || a.subtype === 'Other Income' ? 'INCOME' : 'EXPENSE',
            subtype: a.subtype, description: a.description || null, is_active: true, updated_at: new Date().toISOString(),
        })), { onConflict: 'code,organization_id', ignoreDuplicates: true });
        if (writeError) throw writeError;
    }
    await supabase.from('onboarding_progress').update({ coa_saved: true, updated_at: new Date().toISOString() }).eq('organization_id', orgId);
}

/** Never throws: onboarding carries on, and completing onboarding tries again. */
export function ensureChartOfAccounts(orgId: string): Promise<void> {
    let run = pending.get(orgId);
    if (!run) {
        run = build(orgId).catch((e) => console.error(`[Onboarding] chart of accounts for ${orgId} failed:`, e?.message)).finally(() => pending.delete(orgId));
        pending.set(orgId, run);
    }
    return run;
}
