import './PkgPlanDialog.scss';
import { Fragment, useRef, useState, type ReactNode } from 'react';
import { Button, Modal } from '@/design-system/components';
import type { APP_INFO } from '@/api/repository/appStore';
import { planPackageChange, type Plan, type PlanRequest, type PlanState } from './pkgPlan';
import { andList, blockText, dependentWhy, shortName, ver } from './pkgPlanText';
import { satisfiesPkgRange } from '@/utils/version/utils';
import { usePlanState } from './usePlanState';
import { usePkgPlanRunner, type PlanRunOutcome } from './pkgLifecycle/usePkgCommand';
import { phaseLabels, segmentsOf, type StepProgress } from './pkgLifecycle/runProgress';

// issue #1587 — THE ONE WINDOW for install, update and uninstall: what changes
// (now → after, with a reason per package), then, in the same window, the run.
//
// The same window serves a plain install, an install that brings dependencies, an
// update that moves a shared package, and an uninstall that others depend on — only
// the rows differ. The plan comes from `planPackageChange`, never from here.

type Props = {
    request: PlanRequest;
    /** The card that asked — it takes part in the plan even before the catalog lists it. */
    card?: APP_INFO;
    onClose: () => void;
    /** The run's outcome, for a caller that shows its log. */
    onFinished?: (outcome: PlanRunOutcome) => void;
};

type Phase = 'confirm' | 'running' | 'done' | 'failed';

const KIND_LABEL = { install: 'Install', update: 'Update', uninstall: 'Remove' } as const;

const titleOf = (request: PlanRequest, plan: Plan): string => {
    if (request.kind === 'uninstall') return `Uninstall ${request.name}`;
    if (request.kind === 'repair') return `Repair ${request.name}`;
    const v = plan.target?.version ?? request.version;
    return request.kind === 'install' ? `Install ${request.name}${v ? ` ${ver(v)}` : ''}` : `Update ${request.name}${v ? ` to ${ver(v)}` : ''}`;
};

const BLOCKED_LEAD = "This can't be done right now.";

const leadOf = (plan: Plan): string => {
    if (plan.blocked) return BLOCKED_LEAD;
    if (plan.request.kind === 'uninstall') {
        const n = plan.dependents.length;
        if (n === 0) return 'No installed package needs it.';
        return n > 1 ? `${n} installed packages need it. They stay installed but won't run without it.` : "1 installed package needs it. It stays installed but won't run without it.";
    }
    const others = plan.steps.filter((s) => s.name !== plan.request.name).length;
    if (others === 0) return 'Only this package changes.';
    return `${others} other package${others > 1 ? 's also change' : ' also changes'}. Dependencies are installed first.`;
};

/**
 * Why a step failed. The two refusals the runner makes before the first step carry a
 * code, not a sentence; anything else is the server's own reason, shown as it came.
 */
const failText = (failed: { name: string; reason: string }): string => {
    if (failed.reason === 'services_running') return `${failed.name} still has services running. Stop them first, then try again.`;
    if (failed.reason === 'hub_unreachable') return `${failed.name} comes from the hub, which is unreachable. Try again online, or put its archive in /public.`;
    return `${failed.name}: ${failed.reason}`;
};

type Dot = 'ok' | 'bad' | 'add';
/** "Now" / "After" of a package that is not there — words, not a version: drawn in the text face, dimmed. */
const NONE = 'Not installed';
type Row = {
    key: string;
    tone: 'change' | 'remove' | 'affect' | 'check' | 'fix';
    kind: string;
    name: string;
    now: string;
    after: string;
    why: string;
    nowDot?: Dot;
    afterDot?: Dot;
    /** A package the repaired one needs — drawn under it, indented. */
    indent?: boolean;
    /** Shown as Done once the run is over (a dependency an earlier attempt already brought in). */
    changed?: boolean;
    /** A package that uses something the plan changes: that something. */
    uses?: string;
};

/** What `name`'s package.json asks of each package it needs, and whether that holds now. */
const needsOf = (state: PlanState, name: string) =>
    Object.entries(state.packages[name]?.installed?.neoDependencies ?? {}).map(([dep, range]) => {
        const have = state.packages[dep]?.installed?.version;
        return { dep, range, have, ok: !!have && satisfiesPkgRange(have, range) };
    });

/** The sentence over a repair: what is wrong with `name` (names in bold), and what the run does about it. */
const fixLeadOf = (state: PlanState, name: string, plan: Plan): ReactNode => {
    if (plan.blocked) return BLOCKED_LEAD;
    const wrong = needsOf(state, name).filter((n) => !n.ok);
    if (wrong.length === 0) return `${name} has everything it needs.`;
    // as the card's tooltip: the missing ones in one clause, then each one out of range
    const missing = wrong.filter((n) => !n.have);
    const off = wrong.filter((n) => n.have);
    const bold = (n: (typeof wrong)[number]) => (
        <b>
            {n.dep} {n.range}
        </b>
    );
    const verb = off.length === 0 ? 'Installing' : missing.length === 0 ? 'Updating' : 'Getting';
    return (
        <>
            <b>{name}</b> needs{' '}
            {missing.length > 0 && (
                <>
                    {missing.map((n, i) => (
                        <Fragment key={n.dep}>
                            {i > 0 && (i === missing.length - 1 ? ' and ' : ', ')}
                            {bold(n)}
                        </Fragment>
                    ))}
                    {`, which ${missing.length > 1 ? 'are' : 'is'} not installed`}
                </>
            )}
            {off.map((n, i) => (
                <Fragment key={n.dep}>
                    {(missing.length > 0 || i > 0) && (i === off.length - 1 ? ', and ' : ', ')}
                    {bold(n)}
                    {` — ${ver(n.have)} is installed`}
                </Fragment>
            ))}
            . {verb} {wrong.length > 1 ? 'them' : 'it'} makes {name} work again.
        </>
    );
};

/**
 * The rows of a repair (final design B): the package being repaired on top — now
 * broken, after working — and under it every package it needs, with what the run does
 * to each. `opened` is the state when the window opened (the "Now" column keeps saying
 * what was wrong); `current` gives the versions a retry already brought in.
 */
const fixRowsOf = (plan: Plan, opened: PlanState, current: PlanState, name: string): Row[] => {
    const rows: Row[] = [];
    const needs = needsOf(opened, name);
    const afterOf = (dep: string) => plan.steps.find((s) => s.name === dep)?.to ?? current.packages[dep]?.installed?.version;
    const worksAfter = needs.every((n) => {
        const v = afterOf(n.dep);
        return !!v && satisfiesPkgRange(v, n.range);
    });
    const version = opened.packages[name]?.installed?.version;
    rows.push({
        key: `fix-${name}`,
        tone: 'fix',
        kind: '',
        name,
        now: ver(version),
        after: ver(version),
        nowDot: needs.every((n) => n.ok) ? 'ok' : 'bad',
        afterDot: worksAfter ? 'ok' : 'bad',
        why: worksAfter ? 'Works again' : `Still needs ${andList(needs.filter((n) => !n.ok).map((n) => shortName(n.dep)))}`,
    });
    for (const n of needs) {
        const step = plan.steps.find((s) => s.name === n.dep);
        const after = afterOf(n.dep);
        rows.push({
            key: step ? `step-${n.dep}` : `need-${n.dep}`,
            tone: step ? 'change' : 'check',
            kind: '',
            name: n.dep,
            indent: true,
            now: n.have ? ver(n.have) : NONE,
            nowDot: n.have ? (n.ok ? 'ok' : 'bad') : undefined,
            after: after ? ver(after) : NONE,
            afterDot: step ? 'add' : undefined,
            // no step for one that is wrong: the plan is blocked — it is what can't be done
            why: step ? (step.kind === 'install' ? 'Will be installed' : 'Will be updated') : n.ok ? 'No change' : n.have ? "Can't be updated" : "Can't be installed",
            changed: !step && after !== n.have,
        });
    }
    // Anything else the run changes — a package one of those needs in turn.
    for (const s of plan.steps) {
        if (needs.some((n) => n.dep === s.name)) continue;
        rows.push({
            key: `step-${s.name}`,
            tone: 'change',
            kind: '',
            name: s.name,
            indent: true,
            now: s.from ? ver(s.from) : NONE,
            after: ver(s.to),
            afterDot: 'add',
            why: `${s.kind === 'install' ? 'Will be installed' : 'Will be updated'} — ${s.neededBy.map((r) => `${r.by} needs ${r.range}`).join(', ')}`,
        });
    }
    // Other installed packages that use what the run changes.
    for (const d of plan.dependents) {
        if (d.name === name) continue;
        rows.push({
            key: `dep-${d.name}-${d.uses}`,
            uses: d.uses,
            tone: d.ok ? 'check' : 'affect',
            kind: '',
            name: d.name,
            now: ver(d.version),
            after: ver(d.version),
            why: dependentWhy(d, opened),
        });
    }
    return rows;
};

/** A repair's button: what it does when that is one thing ("Install mailer 1.1.0"), a count otherwise. */
const repairLabel = (plan: Plan): string => {
    const steps = plan.steps;
    if (steps.length === 1) return `${steps[0].kind === 'install' ? 'Install' : 'Update'} ${shortName(steps[0].name)} ${steps[0].to ?? ''}`.trim();
    if (steps.length > 1 && steps.every((s) => s.kind === 'install')) return `Install ${steps.length} packages`;
    if (steps.length > 1 && steps.every((s) => s.kind === 'update')) return `Update ${steps.length} packages`;
    return 'Repair';
};

/** The rows of the table: what changes, what is kept, who is affected. */
const rowsOf = (plan: Plan, opened: PlanState): Row[] => {
    const rows: Row[] = [];
    for (const s of plan.steps) {
        // What will happen to it — and, for a package the user did not pick, who needs it.
        const will = s.kind === 'install' ? 'Will be installed' : s.kind === 'update' ? 'Will be updated' : 'Will be removed';
        const needs = s.neededBy.map((r) => `${shortName(r.by)} needs ${r.range}`).join(', ');
        const why = s.reason === 'requested' || !needs ? will : `${will} — ${needs}`;
        rows.push({
            key: `step-${s.name}`,
            tone: s.kind === 'uninstall' ? 'remove' : 'change',
            kind: KIND_LABEL[s.kind],
            name: s.name,
            now: s.from ? ver(s.from) : '—',
            after: s.kind === 'uninstall' ? '—' : ver(s.to),
            why,
        });
    }
    for (const k of plan.keeps) {
        rows.push({
            key: `keep-${k.name}`,
            tone: 'check',
            kind: 'No change',
            name: k.name,
            now: ver(k.version),
            after: ver(k.version),
            why: 'Installed version already fits',
        });
    }
    for (const d of plan.dependents) {
        rows.push({
            key: `dep-${d.name}-${d.uses}`,
            uses: d.uses,
            tone: d.ok ? 'check' : 'affect',
            kind: d.ok ? 'Uses it' : 'Stops working',
            name: d.name,
            now: ver(d.version),
            after: ver(d.version),
            why: dependentWhy(d, opened),
        });
    }
    return rows;
};

export const PkgPlanDialog = ({ request, card, onClose, onFinished }: Props) => {
    const state = usePlanState(card);
    // A repair keeps describing what was wrong when it opened, whatever the run changes.
    const [opened] = useState<PlanState>(state);
    const runPlan = usePkgPlanRunner();
    // The plan is fixed when the window opens: the catalog is rebuilt during the run,
    // and the rows must keep describing what is being done.
    const [plan, setPlan] = useState<Plan>(() => planPackageChange(state, request));
    const [phase, setPhase] = useState<Phase>('confirm');
    const [progress, setProgress] = useState<StepProgress[]>([]);
    const [outcome, setOutcome] = useState<PlanRunOutcome | null>(null);
    const stateRef = useRef(state);
    stateRef.current = state;

    const start = async (p: Plan) => {
        setPlan(p);
        setPhase('running');
        setProgress([]);
        const result = await runPlan(p, setProgress);
        if (!result) {
            setPhase('confirm');
            return;
        }
        setOutcome(result);
        setPhase(result.ok ? 'done' : 'failed');
        onFinished?.(result);
    };

    /** Plan again from what is installed NOW: the steps that finished drop out. */
    /**
     * Retry = the steps the user confirmed, from the one that failed. NOT a fresh plan:
     * a step that failed half way (files copied, install script failed) leaves the
     * package's directory behind, and a fresh plan would read it as installed and skip
     * it. That step runs again as a forced reinstall (the update path, which copies
     * over what is there and runs the install script again).
     */
    const retry = () => {
        const failedAt = progress.findIndex((p) => p.state === 'failed');
        const from = failedAt >= 0 ? failedAt : Math.max(0, progress.findIndex((p) => p.state !== 'done'));
        const now = stateRef.current;
        const rest = plan.steps.slice(from).map((s, i) => {
            const there = now.packages[s.name]?.installed?.version;
            return i === 0 && s.kind === 'install' && there ? { ...s, kind: 'update' as const, from: there } : s;
        });
        if (rest.length === 0) {
            setPhase('done');
            return;
        }
        void start({ ...plan, steps: rest });
    };

    const running = phase === 'running';
    // A repair (the card's and the detail page's Repair) is about the package being
    // repaired: "Repair <name>", it on top, the packages it needs under it.
    const fixing = request.kind === 'repair' && !!opened.packages[request.name]?.installed;
    const fixFor = request.name;
    const allRows = fixing ? fixRowsOf(plan, opened, state, fixFor) : rowsOf(plan, opened);
    // A repair, once it runs (final design B): what changes first, then the repaired
    // package — flat, without the dots; the packages it needs that stay as they are drop out.
    const rows =
        fixing && phase !== 'confirm'
            ? [
                  // in the order they run — the order of the bar above
                  ...allRows
                      .filter((r) => r.key.startsWith('step-') || r.changed)
                      .sort((a, b) => plan.steps.findIndex((s) => `step-${s.name}` === a.key) - plan.steps.findIndex((s) => `step-${s.name}` === b.key)),
                  ...allRows.filter((r) => r.tone === 'fix'),
                  ...allRows.filter((r) => r.key.startsWith('dep-')),
              ].map((r) => ({ ...r, indent: false, nowDot: undefined, afterDot: undefined }))
            : allRows;
    const VERB_ING = { install: 'Installing', update: 'Updating', uninstall: 'Removing' } as const;
    const blocked = plan.blocked ? blockText(plan.blocked, state.serverVersion) : null;
    const forced = plan.request.kind === 'uninstall' && plan.dependents.length > 0;
    const segments = segmentsOf(progress);
    const doneCount = segments.filter((s) => s === 'done').length;
    const current = progress.find((p) => p.state === 'running' || p.state === 'failed');
    /** A step's phase names — "Unpack" instead of "Download" for a server archive. */
    const labelsOf = (p: StepProgress) => phaseLabels(p.kind, plan.steps.find((s) => s.name === p.name)?.source);
    const stepIndex = current ? progress.indexOf(current) : progress.length;

    return (
        <Modal.Root
            isOpen={true}
            onClose={() => {
                if (!running) onClose();
            }}
            // Escape and a click on the backdrop close it like any dialog — but not while
            // it runs: the run cannot be called off half way.
            closeOnEscape={!running}
            size="fit"
            data-testid="pkg-plan-dialog"
            style={{ minWidth: '360px', width: '600px', maxWidth: '92vw', height: 'auto', maxHeight: '86vh' }}
        >
            <Modal.Header>
                <Modal.Title>{fixing ? `Repair ${fixFor}` : titleOf(request, plan)}</Modal.Title>
                {!running && <Modal.Close />}
            </Modal.Header>
            <Modal.Body>
                <Modal.Content>
                    <div className="pkg-plan" onClick={(e) => e.stopPropagation()}>
                        {phase === 'confirm' && <p className="pkg-plan-lead">{fixing ? fixLeadOf(opened, fixFor, plan) : leadOf(plan)}</p>}
                        {phase === 'confirm' && blocked && (
                            <div className="pkg-plan-blocked" role="alert">
                                <div>{blocked.text}</div>
                                {blocked.hint && <div className="pkg-plan-blocked-hint">{blocked.hint}</div>}
                            </div>
                        )}
                        {phase !== 'confirm' && progress.length > 0 && (
                            <div className="pkg-plan-progress" data-testid="pkg-plan-progress">
                                <div className="pkg-plan-progress-top">
                                    <span>
                                        {phase === 'done'
                                            ? 'Done'
                                            : current
                                              ? current.state === 'failed'
                                                  ? `${current.name} failed — ${labelsOf(current)[current.phase]}`
                                                  : `${VERB_ING[current.kind]} ${current.name} — ${labelsOf(current)[current.phase]}`
                                              : 'Starting'}
                                    </span>
                                    <span className="pkg-plan-progress-count">
                                        {Math.min(stepIndex + 1, progress.length)} of {progress.length}
                                        {!fixing && ` · ${Math.round((doneCount / Math.max(segments.length, 1)) * 100)}%`}
                                    </span>
                                </div>
                                <div className="pkg-plan-bar" role="progressbar" aria-valuemin={0} aria-valuemax={segments.length} aria-valuenow={doneCount}>
                                    {segments.map((s, i) => (
                                        <span key={i} className={`pkg-plan-seg pkg-plan-seg--${s}`} />
                                    ))}
                                </div>
                                {/* Which package each run of segments belongs to — one segment per phase. */}
                                <div className="pkg-plan-bar-names">
                                    {progress.map((p) => (
                                        <span key={p.name} style={{ flex: labelsOf(p).length }}>
                                            {p.name}
                                        </span>
                                    ))}
                                </div>
                                {phase === 'failed' && outcome?.failed && (
                                    <div className="pkg-plan-blocked" role="alert">
                                        <div>{failText(outcome.failed)}</div>
                                        <div className="pkg-plan-blocked-hint">
                                            {outcome.completed > 0 ? 'Packages that finished before it stay installed. ' : ''}Retry picks up from this step.
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                        {/* A run refused before its first step (services still running, hub
                            unreachable) has no progress to sit under — say why here. */}
                        {phase === 'failed' && outcome?.failed && progress.length === 0 && (
                            <div className="pkg-plan-blocked" role="alert">
                                <div>{failText(outcome.failed)}</div>
                            </div>
                        )}
                        {rows.length > 0 && (
                            <table className={`pkg-plan-table${fixing ? ' pkg-plan-table--fix' : ''}`}>
                                <thead>
                                    <tr>
                                        {!fixing && <th />}
                                        <th>Package</th>
                                        <th>Now</th>
                                        <th>After</th>
                                        <th>Status</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map((r) => {
                                        const p = progress.find((x) => `step-${x.name}` === r.key);
                                        // The repaired package itself while the run goes, and a dependency an
                                        // earlier attempt already brought in.
                                        const fixStatus =
                                            r.tone === 'fix' && phase === 'running'
                                                ? `Waits for ${plan.steps.map((s) => shortName(s.name)).join(', ')}`
                                                : r.tone === 'fix' && phase === 'failed'
                                                  ? 'Still not working'
                                                  : r.changed && phase !== 'confirm'
                                                    ? // an earlier attempt brought it in: the same word as a step of this run
                                                      r.now === NONE
                                                        ? 'Installed'
                                                        : 'Updated'
                                                    : // a package that uses what the run changes: what the plan says holds
                                                      // only once that package is done ("Also gets mailer" is not true yet)
                                                      r.uses && phase !== 'confirm' && progress.find((x) => x.name === r.uses)?.state !== 'done'
                                                      ? phase === 'failed'
                                                          ? 'Not changed'
                                                          : 'Waiting'
                                                      : r.why;
                                        const doneWord = fixing ? (p?.kind === 'update' ? 'Updated' : p?.kind === 'uninstall' ? 'Removed' : 'Installed') : 'Done';
                                        const status = !p
                                            ? fixStatus
                                            : p.state === 'done'
                                              ? doneWord
                                              : p.state === 'running'
                                                ? labelsOf(p)[p.phase]
                                                : p.state === 'failed'
                                                  ? `Failed — ${p.reason ?? ''}`
                                                  : 'Waiting';
                                        return (
                                            <tr
                                                key={r.key}
                                                className={`pkg-plan-row pkg-plan-row--${r.tone}${p ? ` pkg-plan-row--${p.state}` : ''}${r.tone === 'fix' ? ` pkg-plan-row--fix-${r.afterDot === 'bad' ? 'failed' : phase}` : ''}`}
                                            >
                                                {!fixing && <td className="pkg-plan-kind">{r.kind}</td>}
                                                <td className={`pkg-plan-name${r.indent ? ' pkg-plan-name--indent' : ''}`} title={r.name}>
                                                    <span className="pkg-plan-clip">{r.name}</span>
                                                </td>
                                                <td className="pkg-plan-ver" title={r.now}>
                                                    {r.nowDot && <span className={`pkg-plan-dot pkg-plan-dot--${r.nowDot}`} />}
                                                    {r.now === NONE ? <span className="pkg-plan-none">{NONE}</span> : <span className="pkg-plan-clip pkg-plan-clip--scroll">{r.now}</span>}
                                                </td>
                                                <td className="pkg-plan-ver" title={r.after}>
                                                    {r.afterDot && <span className={`pkg-plan-dot pkg-plan-dot--${r.afterDot}`} />}
                                                    {r.after === NONE ? <span className="pkg-plan-none">{NONE}</span> : <span className="pkg-plan-clip pkg-plan-clip--scroll">{r.after}</span>}
                                                </td>
                                                <td className="pkg-plan-why">{phase === 'confirm' ? r.why : status}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        )}
                    </div>
                </Modal.Content>
            </Modal.Body>
            <Modal.Footer>
                {phase === 'confirm' && (
                    <>
                        <Modal.Cancel onClick={onClose} />
                        {forced ? (
                            <Button variant="danger" onClick={() => void start(plan)} autoFocus>
                                Uninstall anyway
                            </Button>
                        ) : (
                            <Modal.Confirm onClick={() => void start(plan)} disabled={!!plan.blocked || plan.steps.length === 0} autoFocus>
                                {fixing
                                    ? repairLabel(plan)
                                    : request.kind === 'install'
                                      ? 'Install'
                                      : request.kind === 'update'
                                        ? 'Update'
                                        : 'Uninstall'}
                            </Modal.Confirm>
                        )}
                    </>
                )}
                {running && (
                    <Button variant="secondary" disabled>
                        Working…
                    </Button>
                )}
                {phase === 'done' && <Modal.Confirm onClick={onClose}>Close</Modal.Confirm>}
                {phase === 'failed' && (
                    <>
                        <Button variant="secondary" onClick={onClose}>
                            Close
                        </Button>
                        <Modal.Confirm onClick={retry}>Retry</Modal.Confirm>
                    </>
                )}
            </Modal.Footer>
        </Modal.Root>
    );
};
