/** How times are written: a Go layout or an epoch unit, and a zone. An empty one is left to the script. */
export interface TimeSetting {
    format: string;
    zone: string;
}

/** The outputs that write times as text, and take how (measured on the server). HTML, TEXT and the charts do not. */
const TIMED_SINKS: ReadonlySet<string> = new Set(['CSV', 'JSON', 'NDJSON', 'MARKDOWN', 'BOX']);
/** Those whose numbers this page reads, and would round. */
const READ_AS_JSON: ReadonlySet<string> = new Set(['JSON', 'NDJSON']);

const quoted = (aValue: string) => `'${aValue.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** The script's last call that is in no other one: its name, and where its arguments start. Undefined when it cannot be told. */
const lastCall = (aScript: string): { name: string; at: number } | undefined => {
    let sDepth = 0;
    let sLast: { name: string; at: number } | undefined;
    for (let i = 0; i < aScript.length; i++) {
        const c = aScript[i];
        const sIsLineStart = !aScript.slice(aScript.lastIndexOf('\n', i - 1) + 1, i).trim();
        if ((aScript.startsWith('//', i) && (sDepth || sIsLineStart)) || (c === '#' && !sDepth && sIsLineStart)) {
            const sEnd = aScript.indexOf('\n', i);
            if (sEnd < 0) break;
            i = sEnd;
        } else if (sDepth && aScript.startsWith('/*', i)) {
            const sEnd = aScript.indexOf('*/', i + 2);
            if (sEnd < 0) return;
            i = sEnd + 1;
        } else if (c === "'" || c === '"' || c === '`') {
            for (i++; i < aScript.length && aScript[i] !== c; i++) if (aScript[i] === '\\' && c !== '`') i++;
            if (i >= aScript.length) return;
        } else if (c === '(' || c === '{' || c === '[') {
            const name = !sDepth && c === '(' ? /([A-Za-z_]\w*)\s*$/.exec(aScript.slice(0, i))?.[1] : undefined;
            if (name) sLast = { name: name.toUpperCase(), at: i + 1 };
            sDepth++;
        } else if (c === ')' || c === '}' || c === ']') {
            if (--sDepth < 0) return;
        }
    }
    return sDepth ? undefined : sLast;
};

/**
 * The script with its output told how to write times. What the script says of it itself comes after, and holds: the
 * server takes the last one. Undefined when its output takes no such thing.
 */
export const withTime = (aScript: string, { format, zone }: TimeSetting): string | undefined => {
    const sCall = lastCall(aScript);
    if (!sCall || !TIMED_SINKS.has(sCall.name)) return;
    const sFormat = READ_AS_JSON.has(sCall.name) && (format === 'ns' || format === 'us') ? `${format}.str` : format;
    const sOptions = [zone && `tz(${quoted(zone)})`, sFormat && `timeformat(${quoted(sFormat)})`].filter(Boolean).join(', ');
    const sRest = aScript.slice(sCall.at);
    return `${aScript.slice(0, sCall.at)}${sOptions}${sOptions && !/^\s*\)/.test(sRest) ? ', ' : ''}${sRest}`;
};
