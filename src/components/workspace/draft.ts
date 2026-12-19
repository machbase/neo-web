import { sqlIdentifier, sqlIdentifierPath, sqlString, tqlString } from '@/utils/queryText';
import type { Source } from './workspace';

export const intents = {
    recent: 'Recent readings',
    avg: 'Average',
    max: 'Maximum',
    min: 'Minimum',
    count: 'Count',
    peak: 'Peak and nearby signals',
};
export type Intent = keyof typeof intents;
export type Analysis = { intent: Intent; start: number; end: number; tag?: string; other?: string; warning?: string };

function tagCandidates(prompt: string, tags: string[]) {
    const words = new Set(prompt.toLowerCase().split(/[\s,;'"()]+/));
    const exact = tags.filter((t) => words.has(t.toLowerCase()));
    const number = /(?:pump|펌프)[ _-]*0*(\d+)|(\d+)\s*호\s*펌프/i.exec(prompt);
    const pump = number ? new RegExp('(?:pump|펌프)[ _-]*0*' + Number(number[1] || number[2]) + '(?![0-9])', 'i') : null;
    const pool = tags.filter((t) => !pump || pump.test(t));
    const terms = [
        /vibration|진동/i,
        /temp(?:erature)?|온도/i,
        /pressure|압력/i,
        /voltage|전압/i,
        /current|전류/i,
        /speed|rpm|속도/i,
    ]
        .filter((r) => r.test(prompt))
        .sort((a, b) => prompt.search(a) - prompt.search(b));
    const found = terms.map((r) => pool.filter((t) => r.test(t)));
    const tag =
        exact[0] ||
        (found[0]?.length === 1 ? found[0][0] : undefined) ||
        (!terms.length && pump && pool.length === 1 ? pool[0] : undefined);
    const other = exact[1] || (found[1]?.length === 1 && found[1][0] !== tag ? found[1][0] : undefined);
    return {
        tag,
        other,
        warning:
            (!tag && (pump || terms.length)) || (terms.length > 1 && !other)
                ? 'Some sensors could not be identified uniquely. Confirm the tag selection.'
                : undefined,
    };
}
export function interpret(prompt: string, tags: string[], now = Date.now()): Analysis {
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const interval = /(\d+)\s*(시간|분|일|minutes?|hours?|days?|min\b|[mhd]\b)/i.exec(prompt);
    const span = interval
        ? Number(interval[1]) * (/^(시간|h)/i.test(interval[2]) ? 3600000 : /^(일|d)/i.test(interval[2]) ? 86400000 : 60000)
        : 3600000;
    let start = now - Math.min(366 * 86400000, Math.max(60000, span)),
        end = now;
    if (/어제|yesterday/i.test(prompt)) {
        end = today.getTime() - 1;
        today.setDate(today.getDate() - 1);
        start = today.getTime();
    } else if (/오늘|today/i.test(prompt)) start = today.getTime();
    const intent: Intent = /급증|피크|spike|peak/i.test(prompt)
        ? 'peak'
        : /평균|average|mean|avg/i.test(prompt)
          ? 'avg'
          : /최대|최고|max/i.test(prompt)
            ? 'max'
            : /최소|최저|minimum/i.test(prompt) || (/\bmin\b/i.test(prompt) && !interval)
              ? 'min'
              : /개수|건수|count/i.test(prompt)
                ? 'count'
                : 'recent';
    return { intent, start, end, ...tagCandidates(prompt, tags) };
}

export function draftSQL(s: Source, analysis: Analysis) {
    const { start, end, intent, tag, other } = analysis;
    const table = sqlIdentifierPath(s.table);
    const time = s.time ? sqlIdentifier(s.time) : '';
    const name = s.name ? sqlIdentifier(s.name) : '';
    const value = s.value ? sqlIdentifier(s.value) : '';
    const range = time ? `${time} BETWEEN ${BigInt(start) * 1000000n} AND ${BigInt(end) * 1000000n + 999999n}` : '';
    const tags = name && tag ? `${name} IN (${[tag, other].filter(Boolean).map(sqlString).join(', ')})` : '';
    const where = [range, tags].filter(Boolean);
    if (intent === 'peak') {
        if (!time || !value || (name && !tag))
            throw new Error('Choose a timestamp, a numeric column and a target signal to find its peak.');
        const peak = `(SELECT ${time} FROM ${table} WHERE ${range}${name ? ' AND ' + name + ' = ' + sqlString(tag) : ''} AND ${value} IS NOT NULL ORDER BY ${value} DESC, ${time} DESC LIMIT 1)`;
        where.push(`${time} BETWEEN ${peak} - 1m AND ${peak} + 1m`);
    }
    const agg = !['recent', 'peak'].includes(intent);
    if (agg && intent !== 'count' && !value) throw new Error('Choose a numeric measurement for this aggregate.');
    const projection = agg
        ? (name ? name + ', ' : '') + intent.toUpperCase() + '(' + (intent === 'count' ? '*' : value) + ') AS RESULT'
        : time && value
          ? [name, time, value].filter(Boolean).join(', ')
          : '*';
    return (
        `SELECT ${projection}\nFROM ${table}` +
        (where.length ? '\nWHERE ' + where.join('\n  AND ') : '') +
        (agg
            ? name
                ? '\nGROUP BY ' + name + '\nORDER BY RESULT DESC'
                : ''
            : time
              ? '\nORDER BY ' + time + (intent === 'peak' ? ' ASC' : ' DESC')
              : '') +
        '\nLIMIT 200'
    );
}
export const toScript = (sql: string, lang: string) => (lang === 'SQL' ? sql + ';' : 'SQL(' + tqlString(sql) + ')\nJSON()');
