/**
 * Aggregator Constants
 * This file contains all aggregator-related constants and enums used throughout the application
 */

// Aggregator types
export enum AGGREGATOR_TYPE {
    FIRST = 'first',
    LAST = 'last',
    VALUE = 'value',
    NONE = 'none',
    COUNT = 'count',
    COUNT_ALL = 'count(*)',
    SUM = 'sum',
    MIN = 'min',
    MAX = 'max',
    AVG = 'avg',
    SUMSQ = 'sumsq',
    STDDEV = 'stddev',
    STDDEV_POP = 'stddev (pop)',
    VARIANCE = 'variance',
    VARIANCE_POP = 'variance (pop)',
}

// Time value aggregator lists
export const SEPARATE_DIFF: boolean = false;
export const TAG_AGGREGATOR_LIST = [
    AGGREGATOR_TYPE.FIRST,
    AGGREGATOR_TYPE.LAST,
    AGGREGATOR_TYPE.VALUE,
    AGGREGATOR_TYPE.COUNT,
    AGGREGATOR_TYPE.SUM,
    AGGREGATOR_TYPE.MIN,
    AGGREGATOR_TYPE.MAX,
    AGGREGATOR_TYPE.AVG,
    AGGREGATOR_TYPE.SUMSQ,
];

export const LOG_AGGREGATOR_LIST = [
    AGGREGATOR_TYPE.FIRST,
    AGGREGATOR_TYPE.LAST,
    AGGREGATOR_TYPE.VALUE,
    AGGREGATOR_TYPE.COUNT_ALL,
    AGGREGATOR_TYPE.COUNT,
    AGGREGATOR_TYPE.SUM,
    AGGREGATOR_TYPE.MIN,
    AGGREGATOR_TYPE.MAX,
    AGGREGATOR_TYPE.AVG,
    AGGREGATOR_TYPE.SUMSQ,
];

export const GEOMAP_AGGREGATOR_LIST = [AGGREGATOR_TYPE.VALUE, AGGREGATOR_TYPE.FIRST, AGGREGATOR_TYPE.LAST];

// Name value aggregator lists
export const NAME_VALUE_AGGREGATOR_LIST = [
    AGGREGATOR_TYPE.FIRST,
    AGGREGATOR_TYPE.LAST,
    AGGREGATOR_TYPE.COUNT_ALL,
    AGGREGATOR_TYPE.COUNT,
    AGGREGATOR_TYPE.SUM,
    AGGREGATOR_TYPE.MIN,
    AGGREGATOR_TYPE.MAX,
    AGGREGATOR_TYPE.AVG,
    AGGREGATOR_TYPE.SUMSQ,
    AGGREGATOR_TYPE.STDDEV,
    AGGREGATOR_TYPE.STDDEV_POP,
    AGGREGATOR_TYPE.VARIANCE,
    AGGREGATOR_TYPE.VARIANCE_POP,
];

// Name value aggregator + Virtual table
export const NAME_VALUE_VIRTUAL_AGG_LIST = [AGGREGATOR_TYPE.COUNT, AGGREGATOR_TYPE.SUM, AGGREGATOR_TYPE.MIN, AGGREGATOR_TYPE.MAX, AGGREGATOR_TYPE.AVG];

// Difference types
export const DIFF_LIST = ['diff', 'diff (abs)', 'diff (no-negative)'];

// Aggregator mapping for SQL functions
export const AGGREGATOR_SQL_MAP = {
    [AGGREGATOR_TYPE.FIRST]: 'first',
    [AGGREGATOR_TYPE.LAST]: 'last',
    [AGGREGATOR_TYPE.VALUE]: 'value',
    [AGGREGATOR_TYPE.NONE]: 'none',
    [AGGREGATOR_TYPE.COUNT]: 'count',
    [AGGREGATOR_TYPE.COUNT_ALL]: 'count(*)',
    [AGGREGATOR_TYPE.SUM]: 'sum',
    [AGGREGATOR_TYPE.MIN]: 'min',
    [AGGREGATOR_TYPE.MAX]: 'max',
    [AGGREGATOR_TYPE.AVG]: 'avg',
    [AGGREGATOR_TYPE.SUMSQ]: 'sumsq',
    [AGGREGATOR_TYPE.STDDEV]: 'stddev',
    [AGGREGATOR_TYPE.STDDEV_POP]: 'stddev_pop',
    [AGGREGATOR_TYPE.VARIANCE]: 'variance',
    [AGGREGATOR_TYPE.VARIANCE_POP]: 'var_pop',
};

// Difference mapping for SQL functions
export const DIFF_SQL_MAP = {
    diff: 'DIFF',
    'diff (abs)': 'ABSDIFF',
    'diff (no-negative)': 'NONEGDIFF',
};

// Helper functions
export const isFirstOrLastAggregator = (aggregator: string): boolean => {
    return aggregator?.toUpperCase() === AGGREGATOR_TYPE.FIRST?.toUpperCase() || aggregator?.toUpperCase() === AGGREGATOR_TYPE.LAST?.toUpperCase();
};

export const isValueOrNoneAggregator = (aggregator: string): boolean => {
    return aggregator?.toUpperCase() === AGGREGATOR_TYPE.VALUE?.toUpperCase() || aggregator?.toUpperCase() === AGGREGATOR_TYPE.NONE?.toUpperCase();
};

export const isCountAllAggregator = (aggregator: string): boolean => {
    return aggregator?.toUpperCase() === AGGREGATOR_TYPE.COUNT_ALL?.toUpperCase();
};

export const getAggregatorSqlFunction = (aggregator: string): string => {
    return AGGREGATOR_SQL_MAP[aggregator?.toLowerCase() as AGGREGATOR_TYPE] || aggregator;
};

export const getDiffSqlFunction = (diff: string): string => {
    return DIFF_SQL_MAP[diff?.toLowerCase() as keyof typeof DIFF_SQL_MAP] || 'DIFF';
};
