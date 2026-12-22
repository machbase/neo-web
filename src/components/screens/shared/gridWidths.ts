import { cellText } from './rowFilter';

const WIDEST = 420;
/** D2Coding draws a letter of 12px 6px wide, and one of the wide scripts twice that. */
const letters = (aText: string) => [...aText].reduce((aSum, aLetter) => aSum + (aLetter > '\u1100' ? 2 : 1), 0);

/**
 * The least width of each column of a grid of rows, from every row it has: a grid that draws only the rows in sight would
 * otherwise change its columns as it is scrolled. What the columns leave is shared among them by the table itself.
 */
export const gridWidths = (aHeads: readonly (readonly (string | undefined)[])[], aRows: readonly (readonly unknown[])[], aPadding: number): string[] =>
    aHeads.map((aHead, i) => {
        const sMost = aRows.reduce(
            (aMost, aRow) => Math.max(aMost, letters(cellText(aRow[i]).slice(0, 80))),
            Math.max(...aHead.map((aText) => letters(aText ?? ''))),
        );
        return `min(${sMost}ch + ${aPadding + 1}px, ${WIDEST}px)`;
    });
