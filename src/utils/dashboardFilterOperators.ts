import { sqlString } from './queryText';

/**
 * The comparison operators a dashboard panel's Filter row offers, and the one it starts on.
 *
 * The list used to live inline in `Filter.tsx` while the *default* lived nowhere: every
 * `Default*TableOption` seeded `operator: ''`, and only `HandleFold` — reachable on tag tables
 * alone — ever wrote a real one. A block that opens expanded (log, view, transaction, `V$_STAT`,
 * Geomap) therefore drew an empty operator select, and `Filter.tsx` could not fall back for it
 * because `??` does not catch `''`.
 *
 * The empty operator was not only a blank control. `changeValueOption` turns a filter on only when
 * column, operator and value are all non-empty, and `UseFilter` puts only those into the WHERE
 * clause — so a filter typed against a blank operator was dropped from the query with nothing said.
 * Hence a normalizer rather than a display fallback: the value the select shows and the value the
 * SQL is built from have to be the same one.
 */
export const FILTER_OPERATORS = ['=', '<>', '>', '>=', '<', '<=', 'in', 'like'] as const;

/**
 * Match the `=` that `addFilter()` uses for new rows. The collapsed per-tag path
 * uses `in` to match multiple values.
 */
export const DEFAULT_FILTER_OPERATOR = '=';

/** A stored operator, or the default for one a saved board (or an old default) left empty. */
export const normalizeFilterOperator = (aOperator: unknown): string => String(aOperator ?? '').trim() || DEFAULT_FILTER_OPERATOR;

/** The chart's tag column. Older blocks without a selection used NAME. */
export const tagNameColumn = (block: { name?: string }) => block.name || 'NAME';

/**
 * A Filter row's value as SQL: one row is one value, quoted for a varchar column. A comma is part of
 * the value - a tag named `a,b` is one tag - so several values under `in` are several rows, which the
 * query builder joins into one `in (...)` (#1566). The typed-SQL conversions use the same rule.
 */
export const filterValueSql = (aValue: unknown, aQuote: boolean): string => (aQuote ? sqlString(aValue) : String(aValue ?? ''));

/** SQL shown when switching a form filter to typing mode. */
export function typedFilterSql(column: string, operator: string, value: unknown, quote: boolean) {
    const literal = filterValueSql(value, quote);
    return operator === 'in' ? `${column} in (${literal})` : `${column} ${operator} ${literal}`;
}
