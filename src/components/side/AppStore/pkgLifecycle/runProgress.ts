// issue #1587 — the progress bar of a plan run: one segment per phase of every step.
//
// EXACT AT PHASE GRANULARITY, AND NO FINER. The lifecycle steps already announce
// themselves through `ctx.onProgress(label)`; this maps those labels onto a fixed
// phase list per command. There is no byte-level progress inside a phase: `pkg copy`
// answers once, when it is done, so a percentage within the download would be made up.

import type { LifecycleContext, LocalLogLine, StepFailure, StepResult } from './types';

// Record the source before joining log entries. A command can print the exact
// same words as the browser, even in the middle of a multiline response.
export function addLocalLog(ctx: LifecycleContext, diagnostic: string, message: LocalLogLine) {
    ctx.localLogs?.set(ctx.logs.length, message);
    ctx.logs.push(diagnostic);
}

// Only these two fallbacks write a browser message into the command's output.
// Other failures can have both an issue for the UI and actual output to keep.
export function addCommandLog(ctx: LifecycleContext, result: StepResult) {
    if (!result.ok && (result.issue?.kind === 'shell-error' || result.issue?.kind === 'script-error')) {
        addLocalLog(ctx, result.log, { kind: 'error', issue: result.issue });
    } else {
        ctx.logs.push(result.log);
    }
}

export type RunKind = 'install' | 'update' | 'uninstall';

/** Stable phase IDs in segment order. The dialog supplies the display text. */
export const RUN_PHASES = {
    install: ['download', 'verify', 'read-manifest', 'install-script'],
    // stop / start fold into the first and last phase: the bar keeps one shape for
    // both install and update, which is what a mixed plan shows side by side.
    update: ['download', 'verify', 'read-manifest', 'install-script'],
    uninstall: ['uninstall-script', 'remove-files', 'verify'],
} as const;

/**
 * A version taken from a server archive is unpacked from `/public`.
 */
export function phaseId({ kind, phase }: StepProgress, source?: 'hub' | 'local') {
    return kind !== 'uninstall' && source === 'local' && phase === 0 ? 'unpack' : RUN_PHASES[kind][phase];
}

/**
 * The phase a lifecycle label belongs to, given the phase the step is in now.
 * Never moves backwards: an update reads package.json BEFORE downloading as well as
 * after, and only the second read is the "Read package.json" phase.
 */
export function phaseOfLabel(kind: RunKind, label: string, current: number): number {
    let phase = current;
    if (kind === 'uninstall') {
        if (label === 'run uninstall' || label === 'run stop') phase = 0;
        else if (label === 'rm pkg') phase = 1;
        else if (label === 'verify rm') phase = 2;
    } else if (label.startsWith('pkg copy') || label.startsWith('extract archive') || label === 'run stop') phase = 0;
    else if (label === 'verify copy' || label === 'verify extract') phase = 1;
    else if (label === 'read package.json') phase = current >= 1 ? 2 : current;
    else if (label === 'run install' || label === 'run start') phase = 3;
    return Math.max(current, phase);
}

export type StepRunState = 'pending' | 'running' | 'done' | 'failed';

export interface StepProgress extends Partial<StepFailure> {
    name: string;
    kind: RunKind;
    state: StepRunState;
    /** Index into `RUN_PHASES[kind]` of the phase running (or failed) now. */
    phase: number;
}

/** One bar segment. */
export type SegmentState = 'pending' | 'running' | 'done' | 'failed';

/** The segments of the whole run, step after step. */
export function segmentsOf(steps: StepProgress[]): SegmentState[] {
    const out: SegmentState[] = [];
    for (const s of steps) {
        const phases = RUN_PHASES[s.kind];
        phases.forEach((_, i) => {
            if (s.state === 'done') out.push('done');
            else if (s.state === 'pending') out.push('pending');
            else if (i < s.phase) out.push('done');
            else if (i === s.phase) out.push(s.state === 'failed' ? 'failed' : 'running');
            else out.push('pending');
        });
    }
    return out;
}
