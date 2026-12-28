import { showFormulaError } from '../formulaError';
import { getTqlChart } from '@/api/repository/machiot';
import { useLayoutEffect, useState, useRef } from 'react';
import { SqlResDataType, VariableParser, mathValueConverter } from '@/utils/DashboardQueryParser';
import { variableMatcher } from '@/utils/dashboardVariableText';
import { resolveFullTypingQuery } from '@/utils/fullTypingDateBin';
import { VARIABLE_REGEX } from '@/utils/CheckDataCompatibility';
import { replaceVariablesInTql } from '@/utils/TqlVariableReplacer';
import useDebounce from '@/hooks/useDebounce';
import useOutsideClick from '@/hooks/useOutsideClick';
import { tqlString } from '@/utils/queryText';
import type { BlockProps } from './types';

export function useBlockValidation(props: BlockProps, setOption: (key: string, value: boolean) => void) {
    const { pBlockInfo, pPanelOption, pVariables, pVisible = true, rowKey, tableRevision } = props;
    const portalRef = useRef<HTMLDivElement>(null);
    const [sIsMath, setIsMath] = useState<boolean>(false);
    const [sMathPosition, setMathPosition] = useState({ top: 0, left: 0 });
    const sMathRef = useRef<any>(null);
    const [sIsValidCustomQuery, setIsValidCustomQuery] = useState<boolean>(false);
    // The check run's response, kept so a failed check can show the server's reason.
    const validationFormula = async (aFormula: string): Promise<{ ok: boolean; res?: any }> => {
        const sParsedFormula = replaceVariablesInTql(aFormula, pVariables, {
            interval: { IntervalType: '', IntervalValue: 0 },
            start: '',
            end: '',
        });
        if (sParsedFormula.match(VARIABLE_REGEX)) return { ok: false };
        const sResult: any = await getTqlChart(
            `FAKE(json({[1709779542, 1]}))\nMAPVALUE(2, ${mathValueConverter(SqlResDataType(pPanelOption.type) === 'TIME_VALUE' ? '1' : '2', sParsedFormula)})\nJSON()`,
            'dsh'
        );
        return { ok: Boolean(sResult?.data?.success && sResult?.data?.data?.rows?.length), res: sResult };
    };
    const handleFormulaIconBtn = () => {
        if (sIsMath) {
            handleExitFormulaField();
        } else {
            // Calculate position for math input portal
            if (sMathRef.current) {
                const rect = sMathRef.current.getBoundingClientRect();
                setMathPosition({
                    top: rect.bottom + 4,
                    left: rect.left - 200,
                });
            }
            setIsMath(() => true);
        }
    };
    const formulaRequest = useRef<symbol>();
    useLayoutEffect(() => {
        return () => { formulaRequest.current = undefined; };
    }, [rowKey, tableRevision, pBlockInfo.id, pBlockInfo.math, pPanelOption.type]);
    const handleExitFormulaField = async () => {
        if (!sIsMath) return;
        if (!pBlockInfo?.math || pBlockInfo?.math === '') return setIsMath(false);
        const request = Symbol();
        formulaRequest.current = request;
        const sResValidation = await validationFormula(pBlockInfo.math).catch(error => ({ ok: false, res: error }));
        if (request !== formulaRequest.current) return;
        if (sResValidation.ok) {
            setIsMath(false);
            setOption('isValidMath', true);
        } else {
            setOption('isValidMath', false);
            showFormulaError(sResValidation.res);
            setIsMath(false);
        }
    };
    const handleEnterKey = (e: React.KeyboardEvent) => {
        if (e.key === 'Escape' || e.key === 'Enter') handleExitFormulaField();
    };
    const queryRequest = useRef<symbol>();
    useLayoutEffect(() => {
        return () => { queryRequest.current = undefined; };
    }, [pVisible, rowKey, tableRevision, pBlockInfo.id, pBlockInfo.customFullTyping.use, pBlockInfo.customFullTyping.text]);
    const handleExitCustomField = async () => {
        if (!pVisible) return;
        if (!pBlockInfo?.customFullTyping.use) return setIsValidCustomQuery(true);
        if (sIsValidCustomQuery) return;
        const variables = variableMatcher(VariableParser(pVariables, {
            interval: { IntervalType: 'min', IntervalValue: 20 },
            start: '1700000000',
            end: '1700000000',
        }));
        const sQuery = resolveFullTypingQuery(pBlockInfo, variables);
        if (sQuery === '') return setIsValidCustomQuery(true);
        const request = Symbol();
        queryRequest.current = request;
        const sResult: any = await getTqlChart(`SQL(${tqlString(sQuery)})\nJSON()`, 'dsh').catch(() => undefined);
        if (request !== queryRequest.current) return;
        if (!sResult?.data?.success) {
            showFormulaError(sResult);
            setIsValidCustomQuery(false);
            return;
        }
        setIsValidCustomQuery(true);
    };

    useOutsideClick(sMathRef, handleExitFormulaField, portalRef);
    useDebounce([pVisible, rowKey, tableRevision, pBlockInfo.id, pBlockInfo?.customFullTyping.use, pBlockInfo?.customFullTyping.text], handleExitCustomField, 1000);

    return { sMathRef, portalRef, sIsMath, sMathPosition, handleFormulaIconBtn, handleEnterKey, sIsValidCustomQuery, setIsValidCustomQuery };
}
