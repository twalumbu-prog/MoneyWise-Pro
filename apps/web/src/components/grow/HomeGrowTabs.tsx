import React, { useEffect, useRef, useState } from 'react';
import { monthKeyOf } from 'core';
import type { GrowMonthActuals } from 'core';
import { AnimatedTabContent, TabPillGroup } from '../AnimatedTabs';
import { GrowView } from './GrowView';
import { useGrowPlan, useGrowSeen, useGrowState } from '../../hooks/useGrow';

type Tab = 'home' | 'grow';

/**
 * The Home | Grow toggle at the top of Home (business and personal), like the phone app: a sliding pill, a blue dot on Grow
 * when this month's figures have moved since it was last opened, and a directional slide between the two views.
 */
export const HomeGrowTabs: React.FC<{ children: React.ReactNode; className?: string; /** Lays out the page header; `toggle` is the Home | Grow control to place beside the greeting. */ header: (toggle: React.ReactNode) => React.ReactNode }> = ({ children, className = '', header }) => {
    const [tab, setTab] = useState<Tab>('home');
    const { plan } = useGrowPlan();
    const { state } = useGrowState(plan);
    const month = monthKeyOf(new Date());
    const now = state?.results.find((r) => r.plan.key === month)?.actuals ?? null;
    const { before, hasNews, markSeen } = useGrowSeen(now, tab === 'grow');

    // The figures as they stood on the last visit stay fixed for this visit (that's what counts up).
    const [visitBefore, setVisitBefore] = useState<GrowMonthActuals | null>(null);
    const beforeRef = useRef(before);
    beforeRef.current = before;
    useEffect(() => {
        if (tab !== 'grow') return;
        setVisitBefore(beforeRef.current);
        const t = setTimeout(markSeen, 2500);
        return () => clearTimeout(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tab]);

    const tabClass = 'px-3.5 h-6 text-[11px] font-bold';
    const label = (text: string, active: boolean, dot?: boolean) => (
        <>
            {dot && <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-[#006AFF]" aria-label="New" />}
            <span className={active ? 'text-[#1F1F1F]' : 'text-[#5F6368]'}>{text}</span>
        </>
    );

    const toggle = (
        <TabPillGroup
            value={tab}
            onChange={(v) => setTab(v as Tab)}
            trackClassName="h-8 p-1 bg-[#F7F7F8] rounded-[10px] flex items-center gap-1"
            indicatorClassName="bg-white rounded-lg shadow-sm"
            tabs={[
                { value: 'home', buttonClassName: tabClass, activeButtonClassName: 'text-[#1F1F1F]', label: label('Home', tab === 'home') },
                { value: 'grow', buttonClassName: tabClass, activeButtonClassName: 'text-[#1F1F1F]', label: label('Grow', tab === 'grow', hasNews) },
            ]}
        />
    );

    return (
        <div className={className}>
            {header(toggle)}
            <AnimatedTabContent tabKey={tab} index={tab === 'home' ? 0 : 1}>
                {tab === 'home' ? children : <GrowView before={visitBefore} />}
            </AnimatedTabContent>
        </div>
    );
};
