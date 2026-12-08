import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import {
    BUSINESS_STEPS, ONBOARDING_TASKS, answersFromSteps, businessFlow, businessFocus, isStepRequired, tasksForSteps,
    type BusinessStepKey, type OnboardingTaskKey, type BusinessStepsMap, type BusinessStepState,
} from 'core';
import { useAuth } from '../context/AuthContext';
import { onboardingService, OnboardingState, BusinessProfile } from '../services/onboarding.service';
import { LegacyOnboarding } from './LegacyOnboarding';
import { OnboardingShell } from '../components/onboarding/v2/OnboardingShell';
import { StepBusinessName, StepGoals, StepCustomerChannels, StepPainPoints, StepTeamSize, StepRecords, StepMoneyFlows, StepPaymentConfirmations } from '../components/onboarding/v2/QuestionSteps';
import { StepSources, StepImport, StepTeam } from '../components/onboarding/v2/ActionSteps';
import { StepConnectSocial, StepProfile, StepFirstFindings, StepStoreShare, StepRecurring, StepFirstWin } from '../components/onboarding/v2/StartSteps';
import { TaskStep } from '../components/onboarding/v2/TaskSteps';
import { FinishScreen } from '../components/onboarding/v2/FinishScreen';
import { WelcomeScreen } from '../components/onboarding/v2/WelcomeScreen';
import { StepCategories } from '../components/onboarding/StepCategories';
import { StepProducts } from '../components/onboarding/StepProducts';
import { StepChartOfAccounts } from '../components/onboarding/StepChartOfAccounts';
import { StepWalletActivation } from '../components/onboarding/StepWalletActivation';
import {
    trackOnboardingStarted, trackStepViewed, trackStepCompleted, trackStepSkipped, trackStepBack, trackStepError,
    trackHelpOpened, trackAnswers, trackFlowResolved, trackOnboardingCompleted, trackTaskShown, trackTaskSkipped, trackWelcome,
} from '../lib/onboardingAnalytics';

const TASK_STEPS = { task_books: 'books', task_paid: 'paid', task_control: 'control' } as const;
type TaskStepKey = keyof typeof TASK_STEPS;
const isTaskStep = (k: BusinessStepKey | null): k is TaskStepKey => !!k && k in TASK_STEPS;

/**
 * Business onboarding (/onboarding, admins only) — flow BUSINESS_V2.
 *
 * Questions first (name, goals, pain points, team size, existing records, how they get paid); then Facebook connect so
 * the one profile screen fills itself; then money data (at least one source is required), what it found, imports and
 * accounts; the store with its share link; regular costs and the team; the wallet; and the phone app. Up to three
 * guided tasks (books, getting paid, control) sit straight after the steps that make them possible, so the owner
 * learns by doing and arrives on a dashboard with their own data (packages/core businessTasks.ts).
 * The answers decide the order and which steps show (packages/core businessSteps.ts). Progress is saved per step key,
 * so the person can leave and resume, and reordering never loses anything.
 * Only businesses created with flow BUSINESS_V2 (new sign-ups while the API's BUSINESS_ONBOARDING_V2=1) see this;
 * every other workspace keeps the wizard it started on (LegacyOnboarding).
 */
export const Onboarding: React.FC = () => {
    const { user, userName, userRole, organizationId, signOut, loading: authLoading } = useAuth();
    const navigate = useNavigate();

    const [state, setState] = useState<OnboardingState | null>(null);
    const [legacy, setLegacy] = useState(false);
    const [steps, setSteps] = useState<BusinessStepsMap>({});
    const [cursor, setCursor] = useState<BusinessStepKey | null>(null);
    const [direction, setDirection] = useState<1 | -1>(1);
    const [saving, setSaving] = useState(false);
    const [skipping, setSkipping] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [done, setDone] = useState(false);
    /** A business starting fresh sees the welcome screen first; anyone resuming goes straight back to their step. */
    const [welcome, setWelcome] = useState(false);
    const resolvedTracked = useRef(false);

    const flow = useMemo(() => businessFlow(steps), [steps]);
    const answers = useMemo(() => answersFromSteps(steps), [steps]);
    const focus = useMemo(() => businessFocus(answers), [answers]);
    const tasks = useMemo(() => tasksForSteps(steps), [steps]);
    const taskFor = useCallback((k: TaskStepKey): OnboardingTaskKey | undefined => tasks[TASK_STEPS[k]], [tasks]);

    // ── Load + resume ──
    useEffect(() => {
        if (authLoading) return;
        if (!user) { navigate('/login', { replace: true }); return; }
        if (userRole && userRole !== 'ADMIN') { navigate('/', { replace: true }); return; }
        onboardingService.getState()
            .then((s) => {
                if (s.progress.status === 'COMPLETED') { navigate('/', { replace: true }); return; }
                // Existing businesses (and personal workspaces) keep the wizard they started on.
                if (s.flow !== 'BUSINESS_V2') { setLegacy(true); return; }
                const saved: BusinessStepsMap = { ...(s.steps || {}) };
                const order = businessFlow(saved);
                const first = order.find((k) => !saved[k]) ?? order[order.length - 1];
                setSteps(saved);
                setState(s);
                setCursor(first);
                if (Object.keys(saved).length === 0) { setWelcome(true); trackWelcome('viewed'); }
                trackOnboardingStarted('BUSINESS_V2', Object.keys(saved).length > 0, first, Object.keys(saved).length);
            })
            .catch(() => setLoadError('We couldn’t load your setup. Please refresh the page.'));
    }, [authLoading, user, userRole, navigate]);

    const stepProps = useCallback((key: BusinessStepKey) => ({
        flow: 'BUSINESS_V2' as const,
        step_key: key,
        chapter: BUSINESS_STEPS[key].chapter,
        step_index: flow.indexOf(key) + 1,
        step_count: flow.length,
        focus,
    }), [flow, focus]);

    // Fire one "viewed" per step shown (the first step counts once the welcome screen is gone).
    useEffect(() => {
        if (welcome) return;
        if (cursor) trackStepViewed(stepProps(cursor));
        if (isTaskStep(cursor)) { const t = taskFor(cursor); if (t) trackTaskShown(t, ONBOARDING_TASKS[t].kind); }
        setError(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cursor, welcome]);

    const goTo = useCallback((key: BusinessStepKey, dir: 1 | -1) => {
        setDirection(dir);
        setCursor(key);
    }, []);

    const finish = useCallback(async (finalSteps: BusinessStepsMap) => {
        try {
            await onboardingService.complete();
        } catch (e: any) {
            // The server refuses to finish with no money source; send them back to that step.
            if (!finalSteps.sources) { setDirection(-1); setCursor('sources'); }
            throw e;
        }
        const entries = Object.entries(finalSteps) as [BusinessStepKey, { state: BusinessStepState; data?: Record<string, unknown> }][];
        const sources = finalSteps.sources?.data;
        trackOnboardingCompleted('BUSINESS_V2', {
            done: entries.filter(([, v]) => v.state === 'done').map(([k]) => k),
            skipped: entries.filter(([, v]) => v.state === 'skipped').map(([k]) => k),
            focus: businessFocus(answersFromSteps(finalSteps)),
            sourcesConnected: Array.isArray(sources?.connected) ? (sources!.connected as string[]) : [],
        });
        setDone(true);
    }, []);

    /** Record a step and move on to the next step not yet finished (or finish). */
    const record = useCallback(async (key: BusinessStepKey, stepState: BusinessStepState, data?: Record<string, unknown>) => {
        const setBusy = stepState === 'skipped' ? setSkipping : setSaving;
        setBusy(true);
        setError(null);
        try {
            const res = await onboardingService.saveBusinessStep(key, stepState, data);
            const next = res.steps;
            setSteps(next);
            if (stepState === 'skipped') trackStepSkipped(stepProps(key));
            else trackStepCompleted(stepProps(key), data ? { answer_keys: Object.keys(data) } : {});
            if (data && BUSINESS_STEPS[key].chapter === 'about' && key !== 'business_name') trackAnswers(key, data, organizationId);
            // The marketing question sits on the last step; send just that answer (onb_referral).
            if (key === 'first_win' && data && typeof data.referral === 'string') trackAnswers(key, { referral: data.referral }, organizationId);

            const order = businessFlow(next);
            const at = order.indexOf(key);
            const after = order.slice(at + 1);
            const target = after.find((k) => !next[k]) ?? order.find((k) => !next[k]);

            // The questions are over: report which way the flow went.
            if (!resolvedTracked.current && target && BUSINESS_STEPS[target].chapter !== 'about' && BUSINESS_STEPS[key].chapter === 'about') {
                resolvedTracked.current = true;
                trackFlowResolved('BUSINESS_V2', businessFocus(answersFromSteps(next)), order, organizationId);
            }

            if (target) goTo(target, 1);
            else await finish(next);
        } catch (e: any) {
            const msg = e?.message || 'Something went wrong. Please try again.';
            setError(msg);
            trackStepError(stepProps(key), msg);
        } finally {
            setBusy(false);
        }
    }, [stepProps, organizationId, goTo, finish]);

    const back = useCallback(() => {
        if (!cursor) return;
        const i = flow.indexOf(cursor);
        if (i <= 0) return;
        trackStepBack(stepProps(cursor), flow[i - 1]);
        goTo(flow[i - 1], -1);
    }, [cursor, flow, stepProps, goTo]);

    /** Save a business-profile patch, then record the step. */
    const saveProfile = useCallback(async (key: BusinessStepKey, patch: Partial<BusinessProfile>) => {
        setSaving(true);
        setError(null);
        try {
            const profile = await onboardingService.saveProfile(patch);
            setState((s) => (s ? { ...s, profile } : s));
        } catch (e: any) {
            setError(e?.message || 'Could not save. Please try again.');
            setSaving(false);
            return;
        }
        setSaving(false);
        await record(key, 'done');
    }, [record]);

    const saveName = useCallback(async (name: string) => {
        if (!state) return;
        if (name !== state.organization.name) {
            setSaving(true);
            setError(null);
            try {
                await onboardingService.updateOrganizationName(name);
                setState((s) => (s ? { ...s, organization: { ...s.organization, name } } : s));
            } catch (e: any) {
                const msg = e?.message || 'Could not save the name.';
                setError(msg);
                trackStepError(stepProps('business_name'), msg);
                setSaving(false);
                return;
            }
            setSaving(false);
        }
        await record('business_name', 'done');
    }, [state, record, stepProps]);

    if (legacy) return <LegacyOnboarding />;
    if (done) return <FinishScreen businessName={state?.organization.name || 'Your business'} answers={answers} industries={state?.profile?.industries || []} steps={steps} />;

    if (loadError) {
        return (
            <div className="mw-font-figtree flex min-h-screen items-center justify-center bg-[#F4F5F7] p-6">
                <div className="text-center">
                    <p className="mb-4 text-sm font-bold text-red-600">{loadError}</p>
                    <button onClick={() => window.location.reload()} className="rounded-full bg-black px-5 py-2.5 text-sm font-medium text-white">Reload</button>
                </div>
            </div>
        );
    }

    if (welcome && state) {
        return <WelcomeScreen onStart={() => { trackWelcome('started'); setDirection(1); setWelcome(false); }} />;
    }

    if (!state || !cursor) {
        return (
            <div className="flex min-h-screen items-center justify-center bg-[#F4F5F7]">
                <Loader2 className="h-8 w-8 animate-spin text-gray-900" />
            </div>
        );
    }

    const onBack = flow.indexOf(cursor) > 0 ? back : undefined;
    const data = (steps[cursor]?.data || {}) as Record<string, any>;
    const profile = state.profile;

    let body: React.ReactNode = null;
    switch (cursor) {
        case 'business_name':
            body = <StepBusinessName currentName={state.organization.name} onSave={saveName} saving={saving} error={error} />;
            break;
        case 'goals':
            body = <StepGoals initial={data} onBack={onBack} saving={saving} onSave={(a) => record('goals', 'done', { ...a })} />;
            break;
        case 'customer_channels':
            body = <StepCustomerChannels initial={data} onBack={onBack} saving={saving} onSave={(a) => record('customer_channels', 'done', { ...a })} />;
            break;
        case 'pain_points':
            body = <StepPainPoints initial={data} onBack={onBack} saving={saving} onSave={(a) => record('pain_points', 'done', { ...a })} />;
            break;
        case 'team_size':
            body = <StepTeamSize initial={data} onBack={onBack} saving={saving} onSave={(a) => record('team_size', 'done', { ...a })} />;
            break;
        case 'records':
            body = <StepRecords initial={data} onBack={onBack} saving={saving} onSave={(a) => record('records', 'done', { ...a })} />;
            break;
        case 'money_flows':
            body = <StepMoneyFlows initial={data} onBack={onBack} saving={saving} onSave={(a) => record('money_flows', 'done', { ...a })} />;
            break;
        case 'payment_confirmations':
            // Asked on money_flows before it got its own page: start from that answer.
            body = (
                <StepPaymentConfirmations
                    initial={steps.payment_confirmations ? data : { confirmations: (steps.money_flows?.data as Record<string, any> | undefined)?.confirmations }}
                    onBack={onBack}
                    saving={saving}
                    onSave={(a) => record('payment_confirmations', 'done', { ...a })}
                />
            );
            break;
        case 'connect_social':
            body = <StepConnectSocial onBack={onBack} saving={saving} onSave={(d) => record('connect_social', d.connected ? 'done' : 'skipped', d)} />;
            break;
        case 'profile':
            body = (
                <StepProfile
                    organizationId={state.organization.id}
                    organizationName={state.organization.name}
                    logoUrl={state.organization.logoUrl}
                    profile={profile}
                    onLogoChanged={(logoUrl) => setState((s) => (s ? { ...s, organization: { ...s.organization, logoUrl } } : s))}
                    onNameChanged={async (name) => {
                        await onboardingService.updateOrganizationName(name);
                        setState((s) => (s ? { ...s, organization: { ...s.organization, name } } : s));
                    }}
                    onSave={(patch) => saveProfile('profile', patch)}
                    onBack={onBack}
                    saving={saving}
                />
            );
            break;
        case 'sources':
            body = <StepSources answers={answers} industries={profile?.industries || []} onBack={onBack} saving={saving} onSave={(d) => record('sources', 'done', d)} />;
            break;
        case 'first_findings':
            body = <StepFirstFindings onBack={onBack} saving={saving} onSave={(d) => record('first_findings', 'done', d)} />;
            break;
        case 'import':
            body = <StepImport answers={answers} onBack={onBack} saving={saving} onSave={(d) => record('import', d.started.length || d.imported ? 'done' : 'skipped', d)} />;
            break;
        case 'accounts':
            body = <StepChartOfAccounts onBack={onBack ?? (() => undefined)} onSaved={() => record('accounts', 'done')} saving={saving} />;
            break;
        case 'categories':
            body = (
                <StepCategories
                    initial={profile?.store_categories || []}
                    industries={profile?.industries || []}
                    onSave={(store_categories) => saveProfile('categories', { store_categories })}
                    onBack={onBack ?? (() => undefined)}
                    saving={saving}
                />
            );
            break;
        case 'products':
            body = (
                <StepProducts
                    organizationId={state.organization.id}
                    industries={profile?.industries || []}
                    storeCategories={profile?.store_categories || []}
                    onBack={onBack ?? (() => undefined)}
                    onContinue={(count) => { setState((s) => (s ? { ...s, productCount: count } : s)); void record('products', count > 0 ? 'done' : 'skipped', { count }); }}
                    saving={saving}
                />
            );
            break;
        case 'store_share':
            body = <StepStoreShare businessName={state.organization.name} onBack={onBack} saving={saving} onSave={(d) => record('store_share', d.shared.length ? 'done' : 'skipped', d)} />;
            break;
        case 'recurring':
            body = <StepRecurring answers={answers} industries={profile?.industries || []} foundBills={Array.isArray((steps.first_findings?.data as any)?.billKeys) ? (steps.first_findings?.data as any).billKeys : undefined} onBack={onBack} saving={saving} onSave={(d) => record('recurring', d.added ? 'done' : 'skipped', d)} />;
            break;
        case 'team':
            body = <StepTeam onBack={onBack} saving={saving} onSave={(d) => record('team', d.invited > 0 || d.approvalAbove ? 'done' : 'skipped', d)} />;
            break;
        case 'task_books':
        case 'task_paid':
        case 'task_control': {
            const t = taskFor(cursor);
            const key = cursor;
            body = t ? (
                <TaskStep
                    key={`${key}:${t}`}
                    task={t}
                    answers={answers}
                    businessName={state.organization.name}
                    userName={userName || ''}
                    businessPhone={profile?.phone || ''}
                    onBack={onBack}
                    saving={saving}
                    onSave={(r) => {
                        if (!r) trackTaskSkipped(t);
                        void record(key, r ? 'done' : 'skipped', r ? { ...r } : { task: t });
                    }}
                />
            ) : null;
            break;
        }
        case 'first_win':
            body = (
                <StepFirstWin
                    initialReferral={answers.referral}
                    onBack={onBack}
                    saving={saving}
                    onSave={(d) => record('first_win', 'done', d)}
                />
            );
            break;
        case 'wallet':
            body = (
                <StepWalletActivation
                    organizationId={state.organization.id}
                    organizationName={state.organization.name}
                    logoUrl={state.organization.logoUrl}
                    userName={userName}
                    onBack={onBack ?? (() => undefined)}
                    onProceed={() => record('wallet', 'done')}
                    saving={saving}
                />
            );
            break;
    }

    return (
        <OnboardingShell
            stepKey={cursor}
            flow={flow}
            steps={steps}
            businessName={state.organization.name}
            logoUrl={state.organization.logoUrl}
            direction={direction}
            // A task step offers "Skip for now" in its own footer (and Continue once it's done).
            onSkip={isStepRequired(cursor, steps) || isTaskStep(cursor) ? undefined : () => record(cursor, 'skipped')}
            skipping={skipping}
            error={cursor === 'business_name' ? null : error}
            selfHeaded={cursor === 'wallet'}
            onHelpOpened={() => trackHelpOpened(stepProps(cursor))}
            onSignOut={() => { void signOut(); }}
        >
            {body}
        </OnboardingShell>
    );
};
