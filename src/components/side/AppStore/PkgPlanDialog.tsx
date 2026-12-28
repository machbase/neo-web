import { packageSession } from '@/extensions/packageSession';
import './PkgPlanDialog.scss';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Fragment, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { useRecoilValue } from 'recoil';
import { Button, Modal } from '@/design-system/components';
import type { APP_INFO } from '@/api/repository/appStore';
import { isRefused, planPackageChange, type Plan, type PlanRequest, type PlanState } from './pkgPlan';
import { andList, blockText, dependentWhy, planChanges, shortName, stepFailureText, ver } from './pkgPlanText';
import { gPkgBusy } from '@/recoil/appStore';
import { satisfiesPkgRange } from '@/utils/version/utils';
import { ignoreHeldEnter } from './heldKey';
import { usePlanState } from './usePlanState';
import { showPkgPlanNotice } from './pkgPlanNotice';
import { usePkgPlanRunner, type PlanRunOutcome } from './pkgLifecycle/usePkgCommand';
import type { Redo } from './pkgLifecycle/stillAsPlanned';
import { phaseId, RUN_PHASES, segmentsOf, type StepProgress } from './pkgLifecycle/runProgress';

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

/**
 * A run, from the button on. The plan it was started with and the state it was started
 * in stay with it: the catalog is rebuilt during the run, and the rows must keep
 * describing what is being done and what was wrong.
 */
type Run = {
    plan: Plan;
    opened: PlanState;
    phase: 'running' | 'done' | 'failed';
    progress: StepProgress[];
    outcome?: PlanRunOutcome;
    /**
     * The step this run does over. A run that is turned away before its first step (the hub or
     * the server did not answer) has no failed step of its own: what an earlier one left half
     * done is still there, and the next Retry has to know (issue #1587).
     */
    redo?: Redo;
};

const titleOf = (request: PlanRequest, plan: Plan, t: TFunction): string => {
    const { name, kind } = request;
    if (request.kind === 'uninstall' || request.kind === 'repair') return t(`pkg-plan.${kind}.title`, { name });
    const version = plan.target?.version ?? request.tag ?? request.version;
    return version ? t(`pkg-plan.${kind}-version.title`, { name, version: ver(version) }) : t(`pkg-plan.${kind}.title`, { name });
};

const unreadText = (plan: Plan, t: TFunction): string | undefined => {
    if (!plan.unread) return undefined;
    const names = andList(plan.unread, t);
    const count = plan.unread.length;
    if (plan.request.kind === 'uninstall') return t('pkg-plan.unread-users.message', { names, count, name: plan.request.name });
    const moved = plan.steps.filter((s) => s.kind === 'update').map((s) => `${s.name} ${ver(s.to ?? '')}`);
    return t('pkg-plan.unread-updates.message', { names, count, versions: andList(moved, t) });
};

const changesText = (changes: ReturnType<typeof planChanges>, t: TFunction): string => {
    const rest = changes.length - 3;
    const shown = rest > 1 ? changes.slice(0, 3) : changes;
    const descriptions = shown.map(describe => describe(t));
    if (rest > 1) descriptions.push(t('pkg-change.more.message', { amount: rest }));
    return descriptions.join('; ');
};

const leadOf = (plan: Plan, t: TFunction): string => {
    if (plan.blocked?.code === 'waiting') return blockText(plan.blocked, '', t).text;
    if (plan.blocked) return t('pkg-plan.blocked.message');
    if (plan.request.kind === 'uninstall') {
        const count = plan.dependents.length;
        if (count) return t('pkg-plan.dependents.message', { count });
        return plan.unread ? '' : t('pkg-plan.independent.message');
    }
    if (plan.unlisted) return t('pkg-plan.unlisted.message');
    const count = plan.steps.filter((s) => s.name !== plan.request.name).length;
    return count ? t('pkg-plan.related.message', { count }) : t('pkg-plan.single.message');
};

const refusalText = (failed: NonNullable<PlanRunOutcome['failed']>, t: TFunction): string => {
    if (failed.reason === 'Could not check package jobs.') return t('extension-ui.check-failed.label');
    if (failed.reason === 'pending_verification') return t('extension-ui.pending.label', { name: failed.name });
    if (failed.issue?.kind === 'services-running') return t('pkg-plan.running.warning', { name: failed.name });
    if (failed.issue?.kind === 'hub-unreachable') return t('pkg-plan.unreachable.warning', { name: failed.name });
    if (failed.issue?.kind === 'server-unread') return t('pkg-plan.server-unread.warning');
    return `${failed.name}: ${stepFailureText(failed, t)}`;
};

type Dot = 'ok' | 'bad' | 'add';
type Row = {
    key: string;
    tone: 'change' | 'remove' | 'affect' | 'check' | 'fix';
    kind: string;
    name: string;
    /** A missing version is displayed as a localized "Not installed". */
    now?: string;
    after?: string;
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
const fixLeadOf = (state: PlanState, name: string, plan: Plan, t: TFunction): ReactNode => {
    if (plan.blocked) return leadOf(plan, t);
    const wrong = needsOf(state, name).filter((n) => !n.ok);
    if (wrong.length === 0) return t('pkg-plan.ready.message', { name });
    // as the card's tooltip: the missing ones in one clause, then each one out of range
    const missing = wrong.filter((n) => !n.have);
    const off = wrong.filter((n) => n.have);
    const bold = (n: (typeof wrong)[number]) => (
        <b>
            {n.dep} {n.range}
        </b>
    );
    const action = off.length === 0 ? 'pkg-plan.add.message' : missing.length === 0 ? 'pkg-plan.upgrade.message' : 'pkg-plan.get.message';
    return (
        <>
            <b>{name}</b> {t('pkg-plan.needs.label')}{' '}
            {missing.length > 0 && (
                <>
                    {missing.map((n, i) => (
                        <Fragment key={n.dep}>
                            {i > 0 && (i === missing.length - 1 ? ` ${t('pkg-plan.and.label')} ` : ', ')}
                            {bold(n)}
                        </Fragment>
                    ))}
                    {t('pkg-plan.missing.label', { count: missing.length })}
                </>
            )}
            {off.map((n, i) => (
                <Fragment key={n.dep}>
                    {(missing.length > 0 || i > 0) && (i === off.length - 1 ? `, ${t('pkg-plan.and.label')} ` : ', ')}
                    {bold(n)} — {t('pkg-plan.have.label', { version: ver(n.have) })}
                </Fragment>
            ))}
            . {t(action, { count: wrong.length, name })}
        </>
    );
};

/**
 * The rows of a repair (final design B): the package being repaired on top — now
 * broken, after working — and under it every package it needs, with what the run does
 * to each. `opened` is the state the run started in (the "Now" column keeps saying what
 * was wrong); `current` gives the versions a retry already brought in.
 */
const fixRowsOf = (plan: Plan, opened: PlanState, current: PlanState, name: string, t: TFunction): Row[] => {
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
        why: worksAfter ? t('pkg-plan.restored.label') : t('pkg-plan.still-needs.label', { names: andList(needs.filter((n) => !n.ok).map((n) => shortName(n.dep)), t) }),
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
            now: n.have ? ver(n.have) : undefined,
            nowDot: n.have ? (n.ok ? 'ok' : 'bad') : undefined,
            after: after ? ver(after) : undefined,
            afterDot: step ? 'add' : undefined,
            // no step for one that is wrong: the plan is blocked — it is what can't be done
            why: step
                ? step.kind === 'install'
                    ? t('pkg-plan.will-install.label')
                    : t('pkg-plan.will-update.label')
                : n.ok
                  ? t('pkg-plan.unchanged.label')
                  : plan.blocked?.code === 'waiting'
                    ? t('pkg-plan.looking.hint')
                    : n.have
                      ? t('pkg-plan.cannot-update.label')
                      : t('pkg-plan.cannot-install.label'),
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
            now: s.from ? ver(s.from) : undefined,
            after: ver(s.to),
            afterDot: 'add',
            why: stepReason(s, t, false),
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
            why: dependentWhy(d, opened, t),
        });
    }
    return rows;
};

/** A repair's button: what it does when that is one thing ("Install mailer 1.1.0"), a count otherwise. */
const repairLabel = ({ steps }: Plan, t: TFunction): string => {
    if (steps.length === 1) {
        const { kind, name, to } = steps[0];
        const target = [shortName(name), to].filter(Boolean).join(' ');
        return t(kind === 'install' ? 'pkg-plan.install.title' : 'pkg-plan.update.title', { name: target });
    }
    if (steps.length > 1 && steps.every((s) => s.kind === 'install')) return t('pkg-plan.install-many.label', { count: steps.length });
    if (steps.length > 1 && steps.every((s) => s.kind === 'update')) return t('pkg-plan.update-many.label', { count: steps.length });
    return t('pkg-plan.repair.label');
};

const stepReason = (step: Plan['steps'][number], t: TFunction, abbreviate: boolean) => {
    const change = t(`pkg-plan.will-${step.kind}.label`);
    if (step.reason === 'requested' || !step.neededBy.length) return change;
    const needs = step.neededBy.map(({ by, range }) => t('pkg-plan.requires.label', { name: abbreviate ? shortName(by) : by, range }));
    return `${change} — ${needs.join(', ')}`;
};

/** The rows of the table: what changes, what is kept, who is affected. */
const rowsOf = (plan: Plan, opened: PlanState, t: TFunction): Row[] => {
    const rows: Row[] = [];
    for (const s of plan.steps) {
        rows.push({
            key: `step-${s.name}`,
            tone: s.kind === 'uninstall' ? 'remove' : 'change',
            kind: t(s.kind === 'uninstall' ? 'pkg-plan.remove.label' : s.kind === 'install' ? 'app-card.install.label' : 'app-card.update.label'),
            name: s.name,
            now: s.from ? ver(s.from) : '—',
            after: s.kind === 'uninstall' ? '—' : ver(s.to),
            why: stepReason(s, t, true),
        });
    }
    for (const k of plan.keeps) {
        rows.push({
            key: `keep-${k.name}`,
            tone: 'check',
            kind: t('pkg-plan.unchanged.label'),
            name: k.name,
            now: ver(k.version),
            after: ver(k.version),
            why: t('pkg-plan.fits.label'),
        });
    }
    for (const d of plan.dependents) {
        rows.push({
            key: `dep-${d.name}-${d.uses}`,
            uses: d.uses,
            tone: d.ok ? 'check' : 'affect',
            kind: t(d.ok ? 'pkg-plan.uses.label' : 'pkg-plan.stops.label'),
            name: d.name,
            now: ver(d.version),
            after: ver(d.version),
            why: dependentWhy(d, opened, t),
        });
    }
    return rows;
};

export const PkgPlanDialog = ({ request, card, onClose, onFinished }: Props) => {
    const { t } = useTranslation();
    const [session] = useState(packageSession);
    const state = usePlanState(card);
    const runPlan = usePkgPlanRunner(showPkgPlanNotice);
    const [run, setRun] = useState<Run | null>(null);
    // The button was pressed, but the server is not what the window said: it says what is
    // true now, and asks again (issue #1587).
    const [outdated, setOutdated] = useState(false);
    // Until it runs, the window says what holds NOW: a hub that answers while it is open
    // (or anything else that changes) is in the rows before the button is pressed.
    const live = useMemo(() => planPackageChange(state, request), [state, request]);
    // …but the button only runs what the user has seen (issue #1587). A version whose archive
    // was taken away, or a hub that answered with a newer one, turns it into a question: what
    // changed is said on top, and the first press only takes note of it.
    const [seen, setSeen] = useState<Plan | null>(live);
    const changes = seen && live.steps.length > 0 ? planChanges(seen, live) : [];
    // nothing could be run before, and what it promised still holds: this is what is seen first
    const firstToRun = !seen || (seen.steps.length === 0 && changes.length === 0 && (live.steps.length > 0 || (!seen.target && !!live.target)));
    if (!run && firstToRun && seen !== live) setSeen(live);
    const plan = run?.plan ?? live;
    const opened = run?.opened ?? state;
    const phase = run?.phase ?? 'confirm';
    const progress = run?.progress ?? [];
    const outcome = run?.outcome;

    /** Back to the question, about what holds now: the window has just turned to it, so that is what is seen. */
    const askAgain = () => {
        setRun(null);
        setSeen(null);
        setOutdated(true);
    };

    const start = async (p: Plan, redo?: Redo) => {
        if (packageSession() !== session) return onClose();
        const before = run;
        setOutdated(false);
        setRun({ plan: p, opened, phase: 'running', progress: [], redo });
        const result = await runPlan(p, (steps) => setRun((r) => r && { ...r, progress: steps }), { card, redo });
        // not started (one of its packages is busy): as it was
        if (packageSession() !== session) return onClose();
        if (!result) return setRun(before);
        if (result.outdated) return askAgain();
        setRun((r) => r && { ...r, phase: result.ok ? 'done' : 'failed', outcome: result });
        onFinished?.(result);
    };

    // The second click of a double-click is not an answer to what the first one brought up.
    const onConfirm = (e: MouseEvent) => {
        if (e.detail > 1) return;
        if (changes.length === 0) return void start(plan);
        setSeen(live);
        setOutdated(false); // (what it announced has been seen as well)
    };

    /**
     * Retry = the steps the user confirmed, from the one that failed. NOT a fresh plan:
     * a step that failed half way (files copied, install script failed) leaves the
     * package's directory behind, and a fresh plan would read it as installed and skip it.
     */
    // A manual recovery is authorized by the current catalog. Its install receipt
    // can consume that permission even when a later start fails. Only a new
    // catalog action may request it again. Unfinished dependencies still resume.
    const recoveryAttempted = plan.request.kind === 'update' && plan.request.retryPublication &&
        outcome?.failed?.name === plan.request.name;
    const canRetry = !!outcome?.failed && !outcome.failed.gone && !outcome.failed.needsRecovery && !recoveryAttempted;
    const retry = () => {
        if (!canRetry) return;
        const failedAt = progress.findIndex((p) => p.state === 'failed');
        const rest = plan.steps.slice(failedAt >= 0 ? failedAt : Math.max(0, progress.findIndex((p) => p.state !== 'done')));
        const failed = failedAt >= 0 && rest[0].kind !== 'uninstall' ? rest[0].name : undefined;
        const finished = plan.steps.slice(0, plan.steps.length - rest.length).map((step) => ({ name: step.name, version: step.to ?? '', neededBy: step.neededBy }));
        void start({ ...plan, steps: rest, keeps: [...plan.keeps, ...finished] }, failed ? { name: failed, before: opened.packages[failed]?.installed } : failedAt < 0 ? run?.redo : undefined);
    };

    const running = phase === 'running';
    // Another command holds one of the packages, or its result is still being read: nothing
    // about them can be started, and what the rows say of them is about to change.
    const busy = useRecoilValue(gPkgBusy);
    const settling = plan.steps.some((s) => busy[s.name]);
    const unread = phase === 'confirm' ? unreadText(live, t) : undefined;
    // A repair (the card's and the detail page's Repair) is about the package being
    // repaired: "Repair <name>", it on top, the packages it needs under it.
    const fixing = request.kind === 'repair' && !!opened.packages[request.name]?.installed;
    const fixFor = request.name;
    const allRows = fixing ? fixRowsOf(plan, opened, state, fixFor, t) : rowsOf(plan, opened, t);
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
    const notInstalled = t('pkg-plan.not-installed.label');
    // (waiting for the hub is not a refusal: the sentence on top says it)
    const blocked = plan.blocked && isRefused(plan) ? blockText(plan.blocked, state.serverVersion, t) : null;
    const forced = plan.request.kind === 'uninstall' && plan.dependents.length > 0;
    const segments = segmentsOf(progress);
    const doneCount = segments.filter((s) => s === 'done').length;
    const current = progress.find((p) => p.state === 'running' || p.state === 'failed');
    /** A step's phase names — "Unpack" instead of "Download" for a server archive. */
    const phaseLabel = (p: StepProgress) => {
        const id = phaseId(p, plan.steps.find((s) => s.name === p.name)?.origin?.from);
        return t(`pkg-plan.phase-${id}.label`);
    };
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
            onKeyDown={ignoreHeldEnter}
            style={{ minWidth: '360px', width: '600px', maxWidth: '92vw', height: 'auto', maxHeight: '86vh' }}
        >
            <Modal.Header>
                <Modal.Title>{titleOf(request, plan, t)}</Modal.Title>
                {!running && <Modal.Close />}
            </Modal.Header>
            <Modal.Body>
                <Modal.Content>
                    <div className="pkg-plan" onClick={(e) => e.stopPropagation()}>
                        {phase === 'confirm' && changes.length > 0 && (
                            <div className="pkg-plan-changed" role="status">
                                {t('pkg-change.summary.message', { changes: changesText(changes, t) })}
                            </div>
                        )}
                        {phase === 'confirm' && outdated && changes.length === 0 && (
                            <p className="pkg-plan-lead pkg-plan-lead--note" role="status">
                                {t('pkg-change.outdated.message')}
                            </p>
                        )}
                        {phase === 'confirm' && <p className="pkg-plan-lead">{fixing ? fixLeadOf(opened, fixFor, plan, t) : leadOf(plan, t)}</p>}
                        {phase === 'confirm' && settling && (
                            <p className="pkg-plan-lead pkg-plan-lead--note" role="status">
                                {t('pkg-plan.busy.message', { names: andList(plan.steps.filter((s) => busy[s.name]).map((s) => s.name), t) })}
                            </p>
                        )}
                        {unread && <p className="pkg-plan-lead pkg-plan-lead--note">{unread}</p>}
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
                                        {phase === 'done' || doneCount === segments.length
                                            ? t('pkg-plan.done.label')
                                            : current
                                              ? current.state === 'failed' && outcome?.failed?.gone
                                                  ? t('pkg-plan.gone.message', { name: current.name })
                                                  : t(`pkg-plan.progress-${current.state === 'failed' ? 'failed' : current.kind}.label`, {
                                                        name: current.name, phase: phaseLabel(current),
                                                    })
                                              : t('pkg-plan.starting.label')}
                                    </span>
                                    <span className="pkg-plan-progress-count">
                                        {t('pkg-plan.progress.label', { index: Math.min(stepIndex + 1, progress.length), total: progress.length })}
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
                                        <span key={p.name} style={{ flex: RUN_PHASES[p.kind].length }}>
                                            {p.name}
                                        </span>
                                    ))}
                                </div>
                                {phase === 'failed' && outcome?.failed && (
                                    <div className="pkg-plan-blocked" role="alert">
                                        <div>{outcome.failed.name}: {stepFailureText(outcome.failed, t)}</div>
                                        <div className="pkg-plan-blocked-hint">
                                            {outcome.completed > 0 && `${t('pkg-plan.completed.hint')} `}
                                            {outcome.failed.gone && t('pkg-plan.gone.hint')}
                                            {outcome.failed.needsRecovery && t('extension-ui.recover.label')}
                                            {canRetry && t('pkg-plan.retry.hint')}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                        {/* A run refused before its first step (services still running, hub
                            unreachable) has no progress to sit under — say why here. */}
                        {phase === 'failed' && outcome?.failed && progress.length === 0 && (
                            <div className="pkg-plan-blocked" role="alert">
                                <div>{refusalText(outcome.failed, t)}</div>
                                {outcome.failed.needsRecovery && <div className="pkg-plan-blocked-hint">{t('extension-ui.recover.label')}</div>}
                            </div>
                        )}
                        {rows.length > 0 && (
                            <table className={`pkg-plan-table${fixing ? ' pkg-plan-table--fix' : ''}`}>
                                <thead>
                                    <tr>
                                        {!fixing && <th />}
                                        <th>{t('pkg-plan.package.label')}</th>
                                        <th>{t('pkg-plan.now.label')}</th>
                                        <th>{t('pkg-plan.after.label')}</th>
                                        <th>{t('pkg-plan.status.label')}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map((r) => {
                                        const p = progress.find((x) => `step-${x.name}` === r.key);
                                        const status = () => {
                                            if (phase === 'confirm') return r.why;
                                            if (p) {
                                                if (p.state === 'done') return fixing ? t(`pkg-plan.completed-${p.kind}.label`) : t('pkg-plan.done.label');
                                                if (p.state === 'running') return phaseLabel(p);
                                                if (p.state === 'failed') return t('pkg-plan.failed.label', { reason: stepFailureText(p, t) });
                                                return t('pkg-plan.waiting.label');
                                            }
                                            if (r.tone === 'fix') {
                                                if (running) return t('pkg-plan.waits-for.label', { names: plan.steps.map((s) => shortName(s.name)).join(', ') });
                                                if (phase === 'failed') return t('pkg-plan.still-broken.label');
                                            }
                                            // A dependency brought in by an earlier attempt.
                                            if (r.changed) return t(r.now === undefined ? 'pkg-plan.completed-install.label' : 'pkg-plan.completed-update.label');
                                            if (r.uses && progress.find((x) => x.name === r.uses)?.state !== 'done') {
                                                return t(phase === 'failed' ? 'pkg-plan.not-changed.label' : 'pkg-plan.waiting.label');
                                            }
                                            return r.why;
                                        };
                                        return (
                                            <tr
                                                key={r.key}
                                                className={`pkg-plan-row pkg-plan-row--${r.tone}${p ? ` pkg-plan-row--${p.state}` : ''}${r.tone === 'fix' ? ` pkg-plan-row--fix-${r.afterDot === 'bad' ? 'failed' : phase}` : ''}`}
                                            >
                                                {!fixing && <td className="pkg-plan-kind">{r.kind}</td>}
                                                <td className={`pkg-plan-name${r.indent ? ' pkg-plan-name--indent' : ''}`} title={r.name}>
                                                    <span className="pkg-plan-clip">{r.name}</span>
                                                </td>
                                                <td className="pkg-plan-ver" title={r.now ?? notInstalled}>
                                                    {r.nowDot && <span className={`pkg-plan-dot pkg-plan-dot--${r.nowDot}`} />}
                                                    {r.now === undefined ? <span className="pkg-plan-none">{notInstalled}</span> : <span className="pkg-plan-clip pkg-plan-clip--scroll">{r.now}</span>}
                                                </td>
                                                <td className="pkg-plan-ver" title={r.after ?? notInstalled}>
                                                    {r.afterDot && <span className={`pkg-plan-dot pkg-plan-dot--${r.afterDot}`} />}
                                                    {r.after === undefined ? <span className="pkg-plan-none">{notInstalled}</span> : <span className="pkg-plan-clip pkg-plan-clip--scroll">{r.after}</span>}
                                                </td>
                                                <td className="pkg-plan-why">{status()}</td>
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
                        {changes.length > 0 ? (
                            <Button variant="primary" onClick={onConfirm} autoFocus>
                                {t('pkg-change.accept.label')}
                            </Button>
                        ) : forced ? (
                            <Button key={settling ? 'not-ready' : 'ready'} variant="danger" onClick={onConfirm} disabled={settling} autoFocus>
                                {t('pkg-plan.force.label')}
                            </Button>
                        ) : (
                            <Button
                                // (a disabled button cannot hold the focus: it takes it once it can be pressed)
                                key={plan.steps.length > 0 && !settling ? 'ready' : 'not-ready'}
                                variant="primary"
                                onClick={onConfirm}
                                disabled={!!plan.blocked || plan.steps.length === 0 || settling}
                                autoFocus
                            >
                                {fixing
                                    ? repairLabel(plan, t)
                                    : request.kind === 'repair' ? t('pkg-plan.repair.label') : t(`app-card.${request.kind}.label`)}
                            </Button>
                        )}
                    </>
                )}
                {running && (
                    <Button variant="secondary" disabled>
                        {t('pkg-plan.working.label')}
                    </Button>
                )}
                {phase === 'done' && <Modal.Confirm onClick={onClose}>{t('common.close.label')}</Modal.Confirm>}
                {phase === 'failed' && (
                    <>
                        <Button variant="secondary" onClick={onClose}>
                            {t('common.close.label')}
                        </Button>
                        {canRetry && (
                            <Modal.Confirm onClick={retry} disabled={settling}>
                                {t('pkg-plan.retry.label')}
                            </Modal.Confirm>
                        )}
                    </>
                )}
            </Modal.Footer>
        </Modal.Root>
    );
};
