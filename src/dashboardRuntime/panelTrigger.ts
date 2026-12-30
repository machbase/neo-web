export type Intent = Readonly<{
    // Stable identity for applied settings, source, selection and required rollup snapshot.
    plan: object;
    force: number;
    retriggerSeq: number;
}>;
export type TriggerInput = Readonly<{
    wanted: Intent | null;
    visible: boolean;
    canStart: boolean;
    // Sequence of the active source only. Changing source also changes the plan.
    activeTick: number;
}>;
export type TriggerSnapshot = Readonly<{ seen: TriggerInput; started: Intent | null }>;
export type TriggerDecision = Readonly<{
    kind: 'none' | 'defer-hidden' | 'latest' | 'periodic';
    nextSnapshot: TriggerSnapshot;
}>;

/** Commit seen on every observation, but commit started only when schedule.start accepts. */
export function decidePanelTrigger(prev: TriggerSnapshot, next: TriggerInput): TriggerDecision {
    const { wanted } = next;
    const changed = wanted !== null && (prev.started?.plan !== wanted.plan ||
        prev.started.force !== wanted.force || prev.started.retriggerSeq !== wanted.retriggerSeq);
    const kind = !next.visible && changed ? 'defer-hidden'
        : !next.visible || !next.canStart || !wanted ? 'none'
        : changed ? 'latest'
        : next.activeTick !== prev.seen.activeTick ? 'periodic' : 'none';
    const started = kind === 'latest' || kind === 'periodic' ? wanted : prev.started;
    return { kind, nextSnapshot: { seen: next, started } };
}
