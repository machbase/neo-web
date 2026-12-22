// Runs one command of the server's JSH shell (`pkg`, `rm`) through TQL SHELL, and says
// whether it WORKED.
//
// `success: true` in the TQL answer is about the TQL, not the command: a package script
// that threw, exited with 1 or does not exist is answered exactly like one that ran
// (measured on machbase-neo v8.7.3 — issue #1587). The shell has no `$?` and no `&&`
// either. So the command is started from one line of JavaScript (`repl -e`), which gets
// the exit code from `process.exec` and prints it as the last row. No such row means the
// command never got to run, and that is a failure too.

import { getTqlChart } from '@/api/repository/machiot';
import { getFileResponseBody } from '@/utils/fileRequestResult';
import type { StepResult } from './types';

/**
 * The row that carries the exit code: `0`, another number, or why it did not start. An empty
 * line goes before it: a command need not end its last line, and the row would be glued to it.
 */
const EXIT_ROW = '__PKG_EXIT__';

const TQL = 'FAKE(once(1))\nSHELL(`repl --no-history -e ` + param("code"))\nJSON(rowsFlatten(true))';

/**
 * Quote one argument for the JSH shell. MEASURED on machbase-neo v8.7.2: the
 * shell honours '…' and "…", has no backslash escapes, joins adjacent quoted
 * pieces into one word, splits commands at `;` and does not expand `$()`.
 * So a single-quoted word, with each `'` written as `'"'"'`, reaches the
 * command as exactly one argument whatever it contains.
 */
export const shellQuote = (value: string): string => `'${value.replace(/'/g, `'"'"'`)}'`;

/**
 * Run a command. Its arguments are separate values all the way to the command — nothing
 * splits them again — so one typed by the user (a release tag) stays one argument.
 * `reason` is the command's own last line, which is where they say what went wrong.
 */
export async function runShell(...argv: string[]): Promise<StepResult> {
    const code = `var c=process.exec.apply(process,${JSON.stringify(argv)});console.println('');console.println(${JSON.stringify(EXIT_ROW)}+(c instanceof Error?c.message:c))`;
    try {
        const res: any = await getTqlChart(TQL, 'pkg', undefined, { code: shellQuote(code) });
        const data = res?.data;

        if (data && typeof data === 'object' && data.success) {
            const rows: string[] = (data?.data?.rows ?? []).map((r: unknown) => (typeof r === 'string' ? r : JSON.stringify(r)));
            // (the first row is the line above, as the shell echoes it)
            const exitAt = rows.findIndex((r) => r.startsWith(EXIT_ROW));
            const exit = exitAt < 0 ? undefined : rows[exitAt].slice(EXIT_ROW.length).trim();
            const output = rows.slice(exitAt < 0 ? 0 : 1, exitAt < 0 ? undefined : exitAt).filter((r) => r.trim());
            const log = output.join('\n');
            if (exit === '0') return { ok: true, log };
            if (exit === undefined) return { ok: false, log, reason: `the server did not run "${argv.join(' ')}"`, issue: { kind: 'shell-not-run', command: argv.join(' ') } };
            const said = output[output.length - 1]?.trim();
            if (said || !/^\d+$/.test(exit)) return { ok: false, log, reason: said || exit };
            return { ok: false, log, reason: `exit code ${exit}`, issue: { kind: 'exit-code', exit } };
        }

        const log = typeof data === 'string' ? data : JSON.stringify(data) ?? '';
        const body = getFileResponseBody(res);
        const reason = typeof body === 'string' ? body : body?.reason;
        if (typeof reason === 'string' && reason) return { ok: false, log, reason };
        return { ok: false, log, reason: 'shell command failed', issue: { kind: 'shell-failed' } };
    } catch (e: any) {
        if (e?.message != null) return { ok: false, log: e.message, reason: e.message };
        return { ok: false, log: 'shell error', reason: 'shell error', issue: { kind: 'shell-error' } };
    }
}
