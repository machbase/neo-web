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

/** Past this many pairs of words, or of lines in one change, the words are not told apart. */
const MAX_WORD_PAIRS = 40_000;
const MAX_LINE_PAIRS = 2_500;
/** Under this much in common, two lines are not one line written differently. */
const ALIKE = 0.5;

const wordsOf = (aText: string) => aText.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];

type Ranges = [number, number][];

/** Where two lines differ, in each of them; nothing when they have too little in common. */
const wordChanges = (aOld: string, aNew: string): { was: Ranges; now: Ranges } | undefined => {
    const a = wordsOf(aOld);
    const b = wordsOf(aNew);
    if (!a.length || !b.length || a.length * b.length > MAX_WORD_PAIRS) return;
    const sWidth = b.length + 1;
    const sCommon = new Uint32Array((a.length + 1) * sWidth);
    // counted in letters, and spaces are not counted: every line has those
    for (let i = a.length - 1; i >= 0; i--)
        for (let j = b.length - 1; j >= 0; j--)
            sCommon[i * sWidth + j] = Math.max(
                sCommon[(i + 1) * sWidth + j],
                sCommon[i * sWidth + j + 1],
                a[i] === b[j] ? sCommon[(i + 1) * sWidth + j + 1] + a[i].trim().length : 0
            );
    const lettersOf = (aWords: string[]) => aWords.reduce((aSum, aWord) => aSum + aWord.trim().length, 0);
    if (sCommon[0] < ALIKE * Math.max(lettersOf(a), lettersOf(b)) || !sCommon[0]) return;

    const was: Ranges = [];
    const now: Ranges = [];
    const mark = (aRanges: Ranges, aFrom: number, aWord: string) => {
        const sLast = aRanges[aRanges.length - 1];
        if (sLast?.[1] === aFrom) sLast[1] += aWord.length;
        else aRanges.push([aFrom, aFrom + aWord.length]);
    };
    let i = 0;
    let j = 0;
    let sWas = 0;
    let sNow = 0;
    while (i < a.length || j < b.length) {
        if (i < a.length && j < b.length && a[i] === b[j] && sCommon[i * sWidth + j] === sCommon[(i + 1) * sWidth + j + 1] + a[i].trim().length) {
            sWas += a[i++].length;
            sNow += b[j++].length;
        } else if (i < a.length && (j === b.length || sCommon[(i + 1) * sWidth + j] >= sCommon[i * sWidth + j + 1])) {
            mark(was, sWas, a[i]);
            sWas += a[i++].length;
        } else {
            mark(now, sNow, b[j]);
            sNow += b[j++].length;
        }
    }
    return { was, now };
};

/** The same lines, with the words that changed in each line that was written differently. */
export const markWords = (aLines: readonly CodeLine[]): CodeLine[] => {
    const sResult = [...aLines];
    for (let sFrom = 0; sFrom < aLines.length; sFrom++) {
        if (!aLines[sFrom].mark) continue;
        let sTo = sFrom;
        while (sTo < aLines.length && aLines[sTo].mark) sTo++;
        const sRun = Array.from({ length: sTo - sFrom }, (_, i) => sFrom + i);
        const sOld = sRun.filter((aIndex) => aLines[aIndex].mark === '-');
        let sNew = sRun.filter((aIndex) => aLines[aIndex].mark === '+');
        if (sOld.length * sNew.length <= MAX_LINE_PAIRS)
            for (const aOld of sOld)
                for (const [aAt, aNew] of sNew.entries()) {
                    const sWords = wordChanges(aLines[aOld].text, aLines[aNew].text);
                    if (!sWords) continue;
                    sResult[aOld] = { ...aLines[aOld], words: sWords.was };
                    sResult[aNew] = { ...aLines[aNew], words: sWords.now };
                    // the lines keep their order: the next one is looked for after this
                    sNew = sNew.slice(aAt + 1);
                    break;
                }
        sFrom = sTo;
    }
    return sResult;
};
