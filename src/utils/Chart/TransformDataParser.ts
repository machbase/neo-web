import { variableMatcher } from '../dashboardVariableText';
import TQL from '../TqlGenerator';
import { tqlString } from '@/utils/queryText';
import type { TransformBlockType } from '../dashboardTypes/transformTypes';
import { ALLOWED_TRX_CHART_TYPE } from '../dashboardTypes/panelSpecs';
import { ChartType, E_CHART_TYPE } from '@/type/eChart';
import { DSH_CHART_NAME_VALUE_SCRIPT_MODULE, DSH_CHART_TIME_VALUE_SCRIPT_MODULE, DSH_CHART_VALUE_VALUE_SCRIPT_MODULE } from '../TqlGenerator/constants';

export enum E_ALLOW_CHART_TYPE {
    LINE = 'line',
    BAR = 'bar',
    SCATTER = 'scatter',
    PIE = 'pie',
    ADV_SCATTER = 'advScatter',
    GAUGE = 'gauge',
    LIQUID = 'liquidFill',
    TEXT = 'text',
}
export enum E_BLOCK_TYPE {
    STD = 'block',
    TRX = 'trxBlock',
}
enum E_CHART_DATA_TYPE {
    TIME_VALUE = 'TIME_VALUE',
    VALUE_VALUE = TIME_VALUE,
    NAME_VALUE = 'NAME_VALUE',
}
type TrxParsedAliasType = {
    name: string;
    color: string;
    useQuery: boolean;
    type: E_BLOCK_TYPE;
};
export type TrxParsedBlockType = {
    alias: string;
    value: string;
    valid: boolean | undefined;
    isVisible: boolean;
    block: any[];
};
type ResTrxType = {
    trx: boolean;
    useQuery: boolean;
    alias: string;
    query: string;
    tql: string;
    sql: string;
    dataType: E_CHART_DATA_TYPE;
};
// One letter per query block, up to the panel's block limit (BlockHelper: 12). 'L' was missing, so the
// 12th block could not be named in a Transform formula and was sent to TQL as a bare L (#1566).
export const TRX_REPLACE_LIST = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];
export { ALLOWED_TRX_CHART_TYPE };
export const CheckAllowedTransformChartType = (aType: ChartType): boolean => {
    if (ALLOWED_TRX_CHART_TYPE.includes(aType as E_ALLOW_CHART_TYPE & E_CHART_TYPE)) return true;
    return false;
};

export type ChartDataType = keyof typeof E_CHART_DATA_TYPE;

/** Trnasform data parser */
export const TRX_PARSER = (
    aChartType: string,
    aDataType: ChartDataType,
    aTrxBlockList: TransformBlockType[],
    aQueryBlockList: any[],
    aV_V_X_AXIS: string | undefined,
    aIsSave: boolean,
    variables = variableMatcher([])
) => {
    let sResultTrxList: ResTrxType[] = [];
    // COMMON
    const offset = aDataType === E_CHART_DATA_TYPE.NAME_VALUE ? 0 : aChartType === E_ALLOW_CHART_TYPE.ADV_SCATTER ? 2 : 1;
    const [sSourceAliasList, sSourceTrxList] = TRX_COMMON_PARSER(aTrxBlockList, aQueryBlockList, offset, variables);
    // TIME_VALUE
    if (aDataType === E_CHART_DATA_TYPE.TIME_VALUE && aChartType !== E_ALLOW_CHART_TYPE.ADV_SCATTER) sResultTrxList = TRX_TIME_VALUE_PARSER(sSourceTrxList, aIsSave);
    // VALUE_VALUE
    if (aDataType === E_CHART_DATA_TYPE.VALUE_VALUE && aChartType === E_ALLOW_CHART_TYPE.ADV_SCATTER)
        sResultTrxList = TRX_VALUE_VALUE_PARSER(sSourceTrxList, aV_V_X_AXIS as string, aIsSave);
    // NAME_VALUE
    if (aDataType === E_CHART_DATA_TYPE.NAME_VALUE) sResultTrxList = TRX_NAME_VALUE_PARSER(sSourceTrxList, aIsSave);
    return [sSourceAliasList, sResultTrxList] as const;
};

// Neo uses strings.TrimSpace on the header, but only spaces and tabs
// around the tag on the closing line. Go's White_Space includes NEL, not BOM.
const taggedHeader = /^<<[^\n]*\n/;
function readTag(source: string, start: number) {
    if (!source.startsWith('<<', start)) return;
    const line = taggedHeader.exec(source.slice(start))?.[0];
    if (!line) return;
    const tag = line.slice(2).replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '');
    if (/^[\p{L}_][\p{L}\p{Nd}_]*$/u.test(tag)) return { tag, bodyStart: start + line.length };
}
const taggedCloser = (tag: string, delimiter: '`' | '}') => new RegExp('(?:^|(?<=\\n))[ \\t]*' + tag + '[ \\t]*' + delimiter);

// Neo's untagged TQL blocks count braces even inside string literals.
function closingBrace(source: string, start: number) {
    let depth = 1;
    for (let i = start; i < source.length; i++) {
        if (source[i] === '{') depth++;
        if (source[i] === '}' && --depth === 0) return i;
    }
    return -1;
}

function rawTransformString(source: string, start: number, expand: (key: string) => string) {
    const brace = source[start - 1] === '{';
    const header = readTag(source, start);
    const closer = header ? taggedCloser(header.tag, brace ? '}' : '`') : /`/;
    const close = header && closer.exec(source.slice(header.bodyStart));
    // Without a matching closing line Neo falls back to nested braces only.
    if (header && !close && !brace) return;
    const bodyStart = header && close ? header.bodyStart : start;
    const bodyEnd = close ? bodyStart + close.index : brace ? closingBrace(source, start) : source.indexOf('`', start);
    if (bodyEnd < 0) return;
    const end = bodyEnd + (close?.[0].length ?? 1);
    // Raw backslashes never escape a placeholder or the closing delimiter.
    const body = source.slice(bodyStart, bodyEnd).replace(/\{\{[^{}`]*?\}\}/g, expand);
    const collision = brace && !close
        ? closingBrace(body + '}', 0) !== body.length
        : closer.test(body) || (!close && readTag(body, 0));
    const value = collision
        ? tqlString(close ? body.replaceAll('\r\n', '\n') : body)
        : source.slice(start - 1, bodyStart) + body + source.slice(bodyEnd, end);
    return { value, end };
}

// Read only source tokens. A quoted value or generated value(n) is output,
// never input to a second pass over the expression.
export function scanTransformFormula(item: TransformBlockType, offset: number, variables = variableMatcher([])) {
    const refs = item?.selectedBlockIdxList;
    const source = item?.value;
    if (typeof source !== 'string' || !source.trim() || !Array.isArray(refs) || !refs.length) return;
    if (!refs.every(index => Number.isInteger(index) && !!TRX_REPLACE_LIST[index])) return;

    // Only the final group is ordinary code. Keep function names and a
    // literal index together, so neither "value" nor "1" can rewrite value(1).
    const code = /\{\{(?!\{).*?\}\}|\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|\[(?:\\[\s\S]|[^\]\\])*\]|[\p{L}\p{N}_$.]+\s*\((?:\s*\d+\s*\))?|([\p{L}\p{N}_$.]+|[\s\S])/uy;
    const quoted = /'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"/y;
    let result = '';
    let unresolved = false;
    // A bare CSV key must not fill part of an unknown {{key}}.
    const expand = (token: string) => variables.replace(token, part => {
        if (part) unresolved = true;
        return part;
    }, /^(?!\{\{.*\}\}$)/);
    for (let i = 0; i < source.length;) {
        code.lastIndex = i;
        const [token, plain] = code.exec(source)!;
        i = code.lastIndex;
        if (token.startsWith('{{')) {
            result += expand(token);
        } else if (token === '`' || token === '{') {
            const raw = rawTransformString(source, i, expand);
            if (!raw) return;
            result += raw.value;
            i = raw.end;
        } else if (token === "'" || token === '"') {
            // Bound the search to this literal before looking for placeholders.
            // An unmatched {{ must not consume a later variable in the formula.
            quoted.lastIndex = i - 1;
            const literal = quoted.exec(source)?.[0];
            if (!literal) return;
            i = quoted.lastIndex;
            const placeholders = token === "'" ? /\\[\s\S]|\{\{[^{}']*?\}\}/g : /\\[\s\S]|\{\{[^{}"]*?\}\}/g;
            result += literal.replace(placeholders, key => {
                if (key[0] === '\\') return key;
                const escaped = tqlString(expand(key)).slice(1, -1);
                return token === "'" ? escaped.replaceAll("'", "\\'") : escaped;
            });
        } else if (plain) {
            const match = variables.matchAt(source, i - token.length);
            if (match && !TRX_REPLACE_LIST.includes(match.key)) {
                result += match.value;
                i = match.end;
            } else if (TRX_REPLACE_LIST.includes(token)) {
                const index = refs.indexOf(TRX_REPLACE_LIST.indexOf(token));
                if (index < 0) return;
                result += 'value(' + (offset + index) + ')';
            } else result += token;
        } else {
            result += token;
        }
    }
    return { value: result, unresolved };
}

function compileTransform(item: TransformBlockType, blocks: any[], offset: number, variables = variableMatcher([])) {
    if (!item?.valid) return;
    const formula = scanTransformFormula(item, offset, variables);
    if (!formula || !item.selectedBlockIdxList.every(idx => typeof blocks[idx]?.sql === 'string' && blocks[idx].sql.trim())) return;
    return formula.value;
}

const TRX_COMMON_PARSER = (transforms: TransformBlockType[], blocks: any[], offset: number, variables: ReturnType<typeof variableMatcher>): [TrxParsedAliasType[], TrxParsedBlockType[]] => {
    const aliases: TrxParsedAliasType[] = [];
    const queries: TrxParsedBlockType[] = [];
    for (const item of transforms) {
        const value = compileTransform(item, blocks, offset, variables);
        if (value === undefined) continue;
        const refs = item.selectedBlockIdxList;
        const alias = variables.replace(item.alias);
        aliases.push({ name: alias, color: item.color, useQuery: item.isVisible, type: E_BLOCK_TYPE.TRX });
        queries.push({ ...item, alias, value, block: refs.map(idx => blocks[idx]) });
    }
    return [aliases, queries];
};
const TRX_TIME_VALUE_PARSER = (trxList: TrxParsedBlockType[], aIsSave: boolean) => {
    const sParsedTrxList: ResTrxType[] = trxList.map((tmpTrxBlock) => {
        let sQuery = '';
        const sMapvalue = tmpTrxBlock.value;
        const sPopvalue: number[] = [];

        tmpTrxBlock.block.map((aTrx, aIdx: number) => {
            if (aIdx === 0) sQuery += `SQL(${tqlString(aTrx.sql)})${aTrx.tql && aTrx.tql !== '' ? '\n' + aTrx.tql : ''}`;
            else {
                sQuery += TQL.MAP.SCRIPT('JS', {
                    main: DSH_CHART_TIME_VALUE_SCRIPT_MODULE.MAIN,
                    init: `${DSH_CHART_TIME_VALUE_SCRIPT_MODULE.INIT}${TQL.MAP.SCRIPT.RequestDoQuick(JSON.stringify(`SQL(${tqlString(aTrx.sql)})\n` + TQL.SINK._JSON()), {
                        isSave: aIsSave,
                    })}`,
                });
                sPopvalue.push(aIdx + 1);
            }
        });
        sQuery += '\n' + TQL.MAP.MAPVALUE(1, sMapvalue);
        if (sPopvalue.length > 0) sQuery += '\n' + TQL.MAP.POPVALUE(sPopvalue);

        return {
            trx: true,
            useQuery: tmpTrxBlock.isVisible,
            alias: tmpTrxBlock.alias,
            query: sQuery + '\n' + TQL.SINK._JSON(),
            tql: '',
            sql: sQuery,
            dataType: E_CHART_DATA_TYPE.TIME_VALUE,
        };
    });
    return sParsedTrxList;
};
const TRX_VALUE_VALUE_PARSER = (trxList: TrxParsedBlockType[], aV_V_X_AXIS: string, aIsSave: boolean) => {
    const sParsedTrxList: ResTrxType[] = trxList.map((tmpTrxBlock) => {
        let sQuery = '';
        const sMapvalue = tmpTrxBlock.value;
        const sPopvalue: number[] = [0];
        const sInjectionScript: string = TQL.MAP.SCRIPT('JS', {
            main: DSH_CHART_VALUE_VALUE_SCRIPT_MODULE.TRANSFORM,
            init: `${DSH_CHART_VALUE_VALUE_SCRIPT_MODULE.INIT}${aV_V_X_AXIS}`,
        });

        tmpTrxBlock.block.map((aTrx, aIdx: number) => {
            if (aIdx === 0) sQuery += `SQL(${tqlString(aTrx.sql)})${aTrx.tql && aTrx.tql !== '' ? '\n' + aTrx.tql : ''}${sInjectionScript ? '\n' + sInjectionScript : ''}`;
            else {
                sQuery += TQL.MAP.SCRIPT('JS', {
                    main: DSH_CHART_TIME_VALUE_SCRIPT_MODULE.MAIN,
                    init: `${DSH_CHART_TIME_VALUE_SCRIPT_MODULE.INIT}${TQL.MAP.SCRIPT.RequestDoQuick(JSON.stringify(`SQL(${tqlString(aTrx.sql)})\n` + TQL.SINK._JSON()), {
                        isSave: aIsSave,
                    })}`,
                });
                sPopvalue.push(aIdx + 2);
            }
        });

        sQuery += '\n' + TQL.MAP.MAPVALUE(2, sMapvalue);
        if (sPopvalue.length > 0) sQuery += '\n' + TQL.MAP.POPVALUE(sPopvalue);

        return {
            trx: true,
            useQuery: tmpTrxBlock.isVisible,
            alias: tmpTrxBlock.alias,
            query: sQuery + '\n' + TQL.SINK._JSON(),
            tql: '',
            sql: sQuery,
            dataType: E_CHART_DATA_TYPE.VALUE_VALUE,
        };
    });

    return sParsedTrxList;
};
const TRX_NAME_VALUE_PARSER = (trxList: TrxParsedBlockType[], aIsSave: boolean) => {
    const sParsedTrxList = trxList.map((tmpTrxBlock) => {
        let sQuery = '';
        const sMapvalue = tmpTrxBlock.value;
        const sPopvalue: number[] = [];

        tmpTrxBlock.block.map((aTrx, aIdx: number) => {
            if (aIdx === 0) {
                sQuery += TQL.MAP.SCRIPT('JS', {
                    main: TQL.MAP.SCRIPT.Yield('xAxis[0][0].value'),
                    init: `${DSH_CHART_NAME_VALUE_SCRIPT_MODULE.INIT}${TQL.MAP.SCRIPT.RequestDoQuick(JSON.stringify(aTrx.query), { isSave: aIsSave })}`,
                });
            } else {
                sQuery += TQL.MAP.SCRIPT('JS', {
                    main: DSH_CHART_NAME_VALUE_SCRIPT_MODULE.MAIN,
                    init: `${DSH_CHART_NAME_VALUE_SCRIPT_MODULE.INIT}${TQL.MAP.SCRIPT.RequestDoQuick(JSON.stringify(`SQL(${tqlString(aTrx.sql)})\n` + aTrx.tql + TQL.SINK._JSON()), {
                        isSave: aIsSave,
                    })}`,
                });
                sPopvalue.push(aIdx);
            }
        });
        sQuery += '\n' + TQL.MAP.MAPVALUE(0, `dict("name", ${tqlString(tmpTrxBlock.alias)}, "value", (${sMapvalue}))`);
        return {
            trx: true,
            useQuery: tmpTrxBlock.isVisible,
            alias: tmpTrxBlock.alias,
            query: sQuery + '\n' + TQL.SINK._JSON(),
            tql: '',
            sql: sQuery,
            dataType: E_CHART_DATA_TYPE.NAME_VALUE,
        };
    });
    return sParsedTrxList;
};
