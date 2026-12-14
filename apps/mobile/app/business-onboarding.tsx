import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator, BackHandler, Alert, LogBox } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import {
    onboardingService, BUSINESS_STEPS, BUSINESS_CHAPTERS, ONBOARDING_TASKS, answersFromSteps, businessFlow, businessFocus,
    isStepRequired, tasksForSteps,
    type BusinessStepKey, type BusinessStepState, type BusinessStepsMap, type BusinessProfile, type OnboardingState, type OnboardingTaskKey,
} from 'core';
import { useAuth } from '../src/context/AuthContext';
import { markOnboardingDone } from '../src/lib/onboardingDone';
import { colors, fonts, radius } from '../src/theme/tokens';
import { BizShell, type Shell } from '../src/components/onboarding/business/ui';
import { FinishScreen, WelcomeScreen } from '../src/components/onboarding/business/Bookends';
import {
    StepBusinessName, StepGoals, StepCustomerChannels, StepPainPoints, StepTeamSize, StepRecords, StepMoneyFlows, StepPaymentConfirmations,
} from '../src/components/onboarding/business/QuestionSteps';
import { StepSources } from '../src/components/onboarding/business/SourcesStep';
import { StepFirstFindings } from '../src/components/onboarding/business/FindingsStep';
import { StepProfile } from '../src/components/onboarding/business/ProfileStep';
import { StepImport } from '../src/components/onboarding/business/ImportStep';
import { StepTeam } from '../src/components/onboarding/business/TeamStep';
import { StepFirstWin, StepRecurring, StepStoreShare } from '../src/components/onboarding/business/MachineSteps';
import { TaskStep } from '../src/components/onboarding/business/TaskStep';
import { StepCategories } from '../src/components/onboarding/StepCategories';
import { StepProducts } from '../src/components/onboarding/StepProducts';
import { StepChartOfAccounts } from '../src/components/onboarding/StepChartOfAccounts';
import { StepWalletActivation } from '../src/components/onboarding/StepWalletActivation';
import * as analytics from '../src/components/onboarding/business/analytics';
import { previewState, previewSave } from '../src/components/onboarding/business/preview';

/**
 * MoneyWise Pro business onboarding (flow BUSINESS_V2) on a phone — the same steps, rules and saved progress as the
 * web app's /onboarding (packages/core businessSteps.ts), so a business can start on one and finish on the other.
 *
 *   /business-onboarding             the flow (from the gate in app/index.tsx)
 *   /business-onboarding?preview=1   dev builds only: walk the screens without saving anything
 */
const TASK_STEPS = { task_books: 'books', task_paid: 'paid', task_control: 'control' } as const;
type TaskStepKey = keyof typeof TASK_STEPS;
const isTaskStep = (k: BusinessStepKey): k is TaskStepKey => k in TASK_STEPS;

export default function BusinessOnboardingScreen() {
    const router = useRouter();
    const { user, userName, organizationId, signOut, refreshUserOrganizations } = useAuth();
    const params = useLocalSearchParams<{ preview?: string; step?: string }>();
    const preview = __DEV__ && params.preview === '1';

    const [state, setState] = useState<OnboardingState | null>(null);
    const [steps, setSteps] = useState<BusinessStepsMap>({});
    const [cursor, setCursor] = useState<BusinessStepKey | null>(null);
    const [saving, setSaving] = useState(false);
    const [skipping, setSkipping] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [done, setDone] = useState(false);
    const [welcome, setWelcome] = useState(false);
    const resolvedTracked = useRef(false);
    const inFlight = useRef(false);

    const flow = useMemo(() => businessFlow(steps), [steps]);
    const answers = useMemo(() => answersFromSteps(steps), [steps]);
    const focus = useMemo(() => businessFocus(answers), [answers]);
    const tasks = useMemo(() => tasksForSteps(steps), [steps]);

    const load = useCallback(async () => {
        setLoadError(null);
        try {
            const jump = preview && params.step && params.step in BUSINESS_STEPS ? (params.step as BusinessStepKey) : null;
            const end = preview && params.step === 'finish';
            const s = preview ? previewState(!!jump || end) : await onboardingService.getState();
            setDone(end);
            if (s.progress.status === 'COMPLETED') { router.replace('/'); return; }
            if (s.flow !== 'BUSINESS_V2') { router.replace('/onboarding'); return; }
            const saved: BusinessStepsMap = { ...(s.steps || {}) };
            const order = businessFlow(saved);
            const first = order.find((k) => !saved[k]) ?? order[order.length - 1];
            setSteps(saved);
            setState(s);
            setCursor(jump ?? first);
            const fresh = Object.keys(saved).length === 0;
            setWelcome(fresh && !jump && !end);
            if (fresh && !jump && !end) analytics.trackWelcome('viewed');
            analytics.trackStarted(!fresh, first, Object.keys(saved).length);
        } catch {
            setLoadError('We couldn’t load your setup. Check your connection and try again.');
        }
    }, [preview, params.step, router]);

    useEffect(() => { void load(); }, [load]);
    // The preview is for signed-out devices only: a signed-in one would mix sample screens with real data.
    useEffect(() => { if (preview && user) router.replace('/'); }, [preview, user, router]);
    // The preview runs signed out, so session errors from the rest of the app would cover the screens.
    useEffect(() => { if (preview) LogBox.ignoreAllLogs(true); }, [preview]);

    const stepProps = useCallback((key: BusinessStepKey) => ({
        step_key: key, chapter: BUSINESS_STEPS[key].chapter, step_index: flow.indexOf(key) + 1, step_count: flow.length, focus,
    }), [flow, focus]);

    useEffect(() => {
        if (!cursor || welcome) return;
        analytics.trackStepViewed(stepProps(cursor));
        if (isTaskStep(cursor)) { const t = tasks[TASK_STEPS[cursor]]; if (t) analytics.trackTaskShown(t, ONBOARDING_TASKS[t].kind); }
        setError(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cursor, welcome]);

    const finish = useCallback(async (finalSteps: BusinessStepsMap) => {
        try {
            if (!preview) await onboardingService.complete();
        } catch (e) {
            // The server refuses to finish with no money source; send them back to that step.
            if (!finalSteps.sources) setCursor('sources');
            throw e;
        }
        const entries = Object.entries(finalSteps) as [BusinessStepKey, { state: BusinessStepState }][];
        const connected = finalSteps.sources?.data?.connected;
        analytics.trackCompleted({
            done: entries.filter(([, v]) => v.state === 'done').map(([k]) => k),
            skipped: entries.filter(([, v]) => v.state === 'skipped').map(([k]) => k),
            focus: businessFocus(answersFromSteps(finalSteps)),
            sourcesConnected: Array.isArray(connected) ? (connected as string[]) : [],
        });
        if (organizationId) markOnboardingDone(organizationId);
        setDone(true);
    }, [preview, organizationId]);

    /** Record a step and move on to the next one not yet finished (or finish). */
    const record = useCallback(async (key: BusinessStepKey, stepState: BusinessStepState, data?: Record<string, unknown>) => {
        if (inFlight.current) return;
        inFlight.current = true;
        const setBusy = stepState === 'skipped' ? setSkipping : setSaving;
        setBusy(true);
        setError(null);
        try {
            const next = preview ? previewSave(steps, key, stepState, data) : (await onboardingService.saveBusinessStep(key, stepState, data)).steps;
            setSteps(next);
            if (stepState === 'skipped') analytics.trackStepSkipped(stepProps(key));
            else analytics.trackStepCompleted(stepProps(key), data ? { answer_keys: Object.keys(data) } : {});
            if (data && BUSINESS_STEPS[key].chapter === 'about' && key !== 'business_name') analytics.trackAnswers(key, data);
            if (key === 'first_win' && typeof data?.referral === 'string') analytics.trackAnswers(key, { referral: data.referral });

            const order = businessFlow(next);
            const target = order.slice(order.indexOf(key) + 1).find((k) => !next[k]) ?? order.find((k) => !next[k]);
            if (!resolvedTracked.current && target && BUSINESS_STEPS[target].chapter !== 'about' && BUSINESS_STEPS[key].chapter === 'about') {
                resolvedTracked.current = true;
                analytics.trackFlowResolved(businessFocus(answersFromSteps(next)), order);
            }
            if (target) setCursor(target);
            else await finish(next);
        } catch (e: any) {
            const msg = e?.message || 'Something went wrong. Please try again.';
            setError(msg);
            analytics.trackStepError(stepProps(key), msg);
        } finally {
            inFlight.current = false;
            setBusy(false);
        }
    }, [preview, steps, stepProps, finish]);

    const back = useCallback(() => {
        if (!cursor) return;
        const i = flow.indexOf(cursor);
        if (i <= 0) return;
        analytics.trackStepBack(stepProps(cursor), flow[i - 1]);
        setCursor(flow[i - 1]);
    }, [cursor, flow, stepProps]);

    // Android back follows the flow's Back instead of leaving the app mid-setup.
    useEffect(() => {
        const sub = BackHandler.addEventListener('hardwareBackPress', () => {
            if (done || welcome || !cursor) return false;
            back();
            return true;
        });
        return () => sub.remove();
    }, [back, done, welcome, cursor]);

    const leave = useCallback(() => {
        Alert.alert('Sign out?', 'Your progress is saved. Sign in again any time to finish setting up.', [
            { text: 'Stay', style: 'cancel' },
            { text: 'Sign out', style: 'destructive', onPress: () => { void signOut().then(() => router.replace('/(auth)/signin' as any)); } },
        ]);
    }, [signOut, router]);

    const rename = useCallback(async (name: string) => {
        if (!preview) await onboardingService.updateOrganizationName(name);
        setState((s) => (s ? { ...s, organization: { ...s.organization, name } } : s));
        if (!preview) void refreshUserOrganizations().catch(() => undefined);
    }, [preview, refreshUserOrganizations]);

    const saveName = useCallback(async (name: string) => {
        if (!state) return;
        if (name !== state.organization.name) {
            setSaving(true);
            setError(null);
            try { await rename(name); }
            catch (e: any) { setError(e?.message || 'Could not save the name.'); setSaving(false); return; }
            setSaving(false);
        }
        await record('business_name', 'done');
    }, [state, rename, record]);

    /** Save a business-profile patch, then record the step. */
    const saveProfile = useCallback(async (key: BusinessStepKey, patch: Partial<BusinessProfile>) => {
        setSaving(true);
        setError(null);
        try {
            if (!preview) {
                const profile = await onboardingService.saveProfile(patch);
                setState((s) => (s ? { ...s, profile } : s));
            }
        } catch (e: any) {
            setError(e?.message || 'Could not save. Please try again.');
            setSaving(false);
            return;
        }
        setSaving(false);
        await record(key, 'done');
    }, [preview, record]);

    const screen = <Stack.Screen options={{ headerShown: false, gestureEnabled: false }} />;

    if (loadError) {
        return (
            <View style={styles.centre}>
                {screen}
                <Text style={styles.loadError}>{loadError}</Text>
                <Pressable onPress={() => void load()} style={styles.retry} accessibilityRole="button"><Text style={styles.retryText}>Try again</Text></Pressable>
                <Pressable onPress={leave} style={{ marginTop: 16 }} accessibilityRole="button"><Text style={styles.loadError}>Sign out</Text></Pressable>
            </View>
        );
    }
    if (!state || !cursor) {
        return <View style={styles.centre}>{screen}<ActivityIndicator color={colors.blue} /></View>;
    }
    if (done) {
        return (
            <>
                {screen}
                <FinishScreen
                    businessName={state.organization.name}
                    answers={answers}
                    industries={state.profile?.industries || []}
                    steps={steps}
                    onGo={(route) => { router.replace('/(tabs)' as any); if (route && route !== '/(tabs)') router.push(route as any); }}
                />
            </>
        );
    }
    if (welcome) {
        return <>{screen}<WelcomeScreen onStart={() => { analytics.trackWelcome('started'); setWelcome(false); }} /></>;
    }

    const def = BUSINESS_STEPS[cursor];
    const taskKey: OnboardingTaskKey | undefined = isTaskStep(cursor) ? tasks[TASK_STEPS[cursor]] : undefined;
    const shell: Shell = {
        title: def.title,
        subtitle: def.subtitle,
        help: def.help,
        chapter: BUSINESS_CHAPTERS[def.chapter],
        progress: (flow.indexOf(cursor) + 1) / flow.length,
        onBack: flow.indexOf(cursor) > 0 ? back : undefined,
        onSkip: isStepRequired(cursor, steps) || isTaskStep(cursor) ? undefined : () => void record(cursor, 'skipped'),
        saving,
        skipping,
        error,
        onHelpOpened: () => analytics.trackHelpOpened(stepProps(cursor)),
        onSignOut: leave,
        ownSkip: cursor === 'wallet',
    };
    // They're already in the app, so the last step sets up message capture instead of asking them to get it.
    if (cursor === 'first_win') {
        shell.title = 'Keep your mobile money up to date automatically';
        shell.subtitle = 'Turn confirmation messages into records, with nothing to type.';
        shell.help = 'MoneyWise reads only mobile money confirmation messages on this phone and records each payment. You can change this any time in Settings.';
    }

    const data = (steps[cursor]?.data || {}) as Record<string, any>;
    const profile = state.profile;
    const industries = profile?.industries || [];
    const answer = (key: BusinessStepKey) => (a: Record<string, unknown>) => void record(key, 'done', a);
    const goBack = shell.onBack ?? (() => undefined);

    let body: React.ReactNode = null;
    switch (cursor) {
        case 'business_name':
            body = <StepBusinessName shell={shell} currentName={state.organization.name} onSave={(n) => void saveName(n)} />;
            break;
        case 'goals': body = <StepGoals shell={shell} initial={data} onSave={answer('goals')} />; break;
        case 'customer_channels': body = <StepCustomerChannels shell={shell} initial={data} onSave={answer('customer_channels')} />; break;
        case 'pain_points': body = <StepPainPoints shell={shell} initial={data} onSave={answer('pain_points')} />; break;
        case 'team_size': body = <StepTeamSize shell={shell} initial={data} onSave={answer('team_size')} />; break;
        case 'records': body = <StepRecords shell={shell} initial={data} onSave={answer('records')} />; break;
        case 'money_flows': body = <StepMoneyFlows shell={shell} initial={data} onSave={answer('money_flows')} />; break;
        case 'payment_confirmations':
            // Asked on money_flows before it got its own page: start from that answer.
            body = <StepPaymentConfirmations shell={shell} onSave={answer('payment_confirmations')}
                initial={steps.payment_confirmations ? data : { confirmations: (steps.money_flows?.data as Record<string, any> | undefined)?.confirmations }} />;
            break;
        case 'connect_social':
        case 'sources':
            body = <StepSources shell={shell} answers={answers} industries={industries} onSave={(d) => void record(cursor, 'done', d)} />;
            break;
        case 'first_findings': body = <StepFirstFindings shell={shell} onSave={(d) => void record('first_findings', 'done', d)} />; break;
        case 'profile':
            body = (
                <StepProfile
                    shell={shell}
                    organizationId={state.organization.id}
                    organizationName={state.organization.name}
                    logoUrl={state.organization.logoUrl}
                    profile={profile}
                    onLogoChanged={(logoUrl) => setState((s) => (s ? { ...s, organization: { ...s.organization, logoUrl } } : s))}
                    onNameChanged={rename}
                    onSave={(patch) => void saveProfile('profile', patch)}
                />
            );
            break;
        case 'import':
            body = <StepImport shell={shell} answers={answers} onSave={(d) => void record('import', d.started.length || d.imported ? 'done' : 'skipped', d)} />;
            break;
        case 'accounts':
            body = <BizShell shell={shell} raw><StepChartOfAccounts onBack={goBack} onSaved={() => record('accounts', 'done')} saving={saving} /></BizShell>;
            break;
        case 'categories':
            body = (
                <BizShell shell={shell} raw>
                    <StepCategories initial={profile?.store_categories || []} industries={industries} onBack={goBack} saving={saving}
                        onSave={async (store_categories) => { await saveProfile('categories', { store_categories }); }} />
                </BizShell>
            );
            break;
        case 'products':
            body = (
                <BizShell shell={shell} raw>
                    <StepProducts organizationId={state.organization.id} storeCategories={profile?.store_categories || []} onBack={goBack} saving={saving}
                        onContinue={(count) => void record('products', count > 0 ? 'done' : 'skipped', { count })} />
                </BizShell>
            );
            break;
        case 'store_share':
            body = <StepStoreShare shell={shell} businessName={state.organization.name} onSave={(d) => void record('store_share', d.shared.length ? 'done' : 'skipped', d)} />;
            break;
        case 'recurring':
            body = <StepRecurring shell={shell} answers={answers} industries={industries}
                foundBills={Array.isArray(steps.first_findings?.data?.billKeys) ? (steps.first_findings!.data!.billKeys as string[]) : undefined}
                onSave={(d) => void record('recurring', d.added ? 'done' : 'skipped', d)} />;
            break;
        case 'team': body = <StepTeam shell={shell} preview={preview} organizationId={state.organization.id} businessName={state.organization.name}
            onSave={(d) => void record('team', d.invited > 0 || d.linkShared ? 'done' : 'skipped', d)} />; break;
        case 'task_books':
        case 'task_paid':
        case 'task_control': {
            const key = cursor;
            body = taskKey ? (
                <TaskStep
                    key={`${key}:${taskKey}`}
                    shell={shell}
                    preview={preview}
                    task={taskKey}
                    answers={answers}
                    businessName={state.organization.name}
                    userName={userName || ''}
                    businessPhone={profile?.phone || ''}
                    onSave={(r) => {
                        if (!r) analytics.trackTaskSkipped(taskKey);
                        void record(key, r ? 'done' : 'skipped', r ? { ...r } : { task: taskKey });
                    }}
                />
            ) : <BizShell shell={shell} onContinue={() => void record(key, 'skipped')}>{null}</BizShell>;
            break;
        }
        case 'first_win':
            body = <StepFirstWin shell={shell} preview={preview} initialReferral={answers.referral} onSave={(d) => void record('first_win', 'done', d)} />;
            break;
        case 'wallet':
            body = (
                <BizShell shell={shell} raw>
                    <StepWalletActivation
                        organizationId={state.organization.id}
                        organizationName={state.organization.name}
                        logoUrl={state.organization.logoUrl}
                        userName={userName}
                        onBack={goBack}
                        onProceed={() => record('wallet', 'done')}
                        saving={saving}
                        required={!shell.onSkip}
                    />
                </BizShell>
            );
            break;
    }

    // Keyed by step: each page starts with its own fresh form.
    return <View key={cursor} style={{ flex: 1 }}>{screen}{body}</View>;
}

const styles = StyleSheet.create({
    centre: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, padding: 24 },
    loadError: { fontFamily: fonts.body, fontSize: 15, color: colors.textMuted, textAlign: 'center', marginBottom: 16 },
    retry: { paddingHorizontal: 24, minHeight: 48, borderRadius: radius.pill, backgroundColor: '#000000', alignItems: 'center', justifyContent: 'center' },
    retryText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#FFFFFF' },
});
