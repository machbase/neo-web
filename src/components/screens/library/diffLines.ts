import type { CodeLine } from '@/components/monaco/CodeView';

/** Past this many line pairs the changed middle is shown as taken out and added whole. */
const MAX_PAIRS = 4_000_000;

const linesOf = (aText: string) => (aText === '' ? [] : aText.split(/\r\n|\r|\n/));

/** The lines that turn `aOld` into `aNew`: kept ones plain, `+` added, `-` taken out. */
export const diffLines = (aOld: string, aNew: string): CodeLine[] => {
    const sOld = linesOf(aOld);
    const sNew = linesOf(aNew);
    let sHead = 0;
    while (sHead < sOld.length && sHead < sNew.length && sOld[sHead] === sNew[sHead]) sHead++;
    let sTail = 0;
    while (sTail < sOld.length - sHead && sTail < sNew.length - sHead && sOld[sOld.length - 1 - sTail] === sNew[sNew.length - 1 - sTail]) sTail++;

    const a = sOld.slice(sHead, sOld.length - sTail);
    const b = sNew.slice(sHead, sNew.length - sTail);
    const sResult: CodeLine[] = sOld.slice(0, sHead).map((aText) => ({ text: aText }));

    if (a.length * b.length > MAX_PAIRS) {
        a.forEach((aText) => sResult.push({ text: aText, mark: '-' }));
        b.forEach((aText) => sResult.push({ text: aText, mark: '+' }));
    } else {
        // the longest run of common lines from each pair on
        const sWidth = b.length + 1;
        const sCommon = new Uint32Array((a.length + 1) * sWidth);
        for (let i = a.length - 1; i >= 0; i--)
            for (let j = b.length - 1; j >= 0; j--)
                sCommon[i * sWidth + j] = a[i] === b[j] ? sCommon[(i + 1) * sWidth + j + 1] + 1 : Math.max(sCommon[(i + 1) * sWidth + j], sCommon[i * sWidth + j + 1]);
        let i = 0;
        let j = 0;
        while (i < a.length || j < b.length) {
            if (i < a.length && j < b.length && a[i] === b[j]) {
                sResult.push({ text: a[i++] });
                j++;
            } else if (i < a.length && (j === b.length || sCommon[(i + 1) * sWidth + j] >= sCommon[i * sWidth + j + 1])) sResult.push({ text: a[i++], mark: '-' });
            else sResult.push({ text: b[j++], mark: '+' });
        }
    }
    return sResult.concat(sOld.slice(sOld.length - sTail).map((aText) => ({ text: aText })));
};

/** Kept lines shown on each side of a changed one. */
const CONTEXT = 3;

/** The runs of kept lines too far from a change to show, as [from, to). A run under three lines is not worth folding. */
export const foldRuns = (aLines: readonly CodeLine[]): [number, number][] => {
    const sRuns: [number, number][] = [];
    let sFrom = 0;
    const close = (aTo: number) => {
        if (aTo - sFrom >= CONTEXT) sRuns.push([sFrom, aTo]);
    };
    aLines.forEach((aLine, aIndex) => {
        if (!aLine.mark) return;
        close(aIndex - CONTEXT);
        sFrom = aIndex + CONTEXT + 1;
    });
    close(aLines.length);
    return sRuns;
};
