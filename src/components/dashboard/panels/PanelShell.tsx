import { TimerContext, type Timer } from './panelTimer';
import { useMemo, useState, useRef, useInsertionEffect, type ComponentType, type ReactNode } from 'react';
import { useOverlapTimeout } from '@/hooks/useOverlapTimeout';
import { ChartThemeBackgroundColor, ChartThemeTextColor, DARK_CHART_THEMES } from '@/utils/constants';
import type { ChartTheme } from '@/type/eChart';
import type { BoardEnv } from '@/dashboardRuntime/boardEnv';
import './Panel.scss';

// The shell survives a preview type switch. Only the body owns the active callback.
export function PanelTimer({ children, onTick }: { children: ReactNode; onTick?: () => void }) {
    const [delay, setDelay] = useState<number | null>(null);
    const timer = useMemo<Timer>(() => ({ setDelay }), []);
    useOverlapTimeout(() => {
        if (!timer.tick) return;
        onTick?.();
        timer.tick();
    }, delay);
    return <TimerContext.Provider value={timer}>{children}</TimerContext.Provider>;
}

export type PanelChrome = { theme?: ChartTheme; extension?: boolean; refresh?: boolean };
export type PanelContribution = {
    Body: ComponentType<any>;
    chrome: (facts: { panel: any; resolvedTheme?: ChartTheme }) => PanelChrome;
};

interface ShellProps {
    contribution: PanelContribution;
    env: BoardEnv;
    header: (facts: any) => ReactNode;
    bodyProps: any;
}

export default function PanelShell({ contribution: { Body, chrome }, env, header, bodyProps }: ShellProps) {
    const [cycle, advance] = useState(0);
    const panel = bodyProps.pPanelInfo;
    const owner = useMemo(() => ({ id: panel.id, type: panel.type }), [panel.id, panel.type]);
    const active = useRef<object>();
    useInsertionEffect(() => {
        active.current = owner;
        return () => { active.current = undefined; };
    }, [owner]);
    const [result, setResult] = useState<{ owner: object; theme?: ChartTheme }>();
    const resolve = (theme?: ChartTheme) => {
        if (active.current === owner) setResult(previous => previous?.owner === owner && previous.theme === theme ? previous : { owner, theme });
    };
    const facts = chrome({ panel, resolvedTheme: result?.owner === owner ? result.theme : undefined });
    const dark = !!facts.theme && DARK_CHART_THEMES.has(facts.theme);
    const background = facts.theme && ChartThemeBackgroundColor[facts.theme];
    return (
        <div className={`panel-wrap${dark ? ' neo-dark-island' : ''}`} data-testid="wrap" data-chart-theme={facts.theme} style={{
            backgroundColor: background || (env.surface === 'public' && !facts.extension ? 'transparent' : 'var(--neo-bg-secondary, #252525)'),
            color: facts.extension && facts.theme ? ChartThemeTextColor[facts.theme] : undefined,
        }}>
            {header({ ...facts, dark, pResolvedTheme: facts.theme, pRefreshCycleId: cycle })}
            <PanelTimer onTick={() => advance(n => n + 1)}>
                <Body key={panel.id} {...bodyProps} env={env} pOnResolveTheme={resolve} />
            </PanelTimer>
        </div>
    );
}
