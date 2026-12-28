import type { CSSProperties } from 'react';
import { cellText } from './rowFilter';

const WIDEST = 420;
/** D2Coding draws a letter of 12px 6px wide, and one of the wide scripts twice that. */
const letters = (aText: string) => [...aText].reduce((aSum, aLetter) => aSum + (aLetter > '\u1100' ? 2 : 1), 0);

/**
 * The least width of each column of a grid of rows, from every row it has: a grid that draws only the rows in sight would
 * otherwise change its columns as it is scrolled.
 */
export const gridWidths = (aHeads: readonly (readonly (string | undefined)[])[], aRows: readonly (readonly unknown[])[], aPadding: number): string[] =>
    aHeads.map((aHead, i) => {
        const sMost = aRows.reduce(
            (aMost, aRow) => Math.max(aMost, letters(cellText(aRow[i]).slice(0, 80))),
            Math.max(...aHead.map((aText) => letters(aText ?? ''))),
        );
        return `min(${sMost}ch + ${aPadding + 1}px, ${WIDEST}px)`;
    });

/** The column of the rows' numbers, before the others. */
const NUMBERS = 56;
/** On the head's row: what its columns leave of the grid, a container, is shared among them alike. */
export const gridShare = (aWidths: readonly string[]) =>
    ({ '--grid-share': `max(0px, (100cqi - ${NUMBERS}px - ${aWidths.join(' - ')}) / ${aWidths.length || 1})` }) as CSSProperties;
/** On each head of that row. As wide at the most too, or the table would share the rest itself, by the columns' own widths. */
export const columnWidth = (aWidth: string): CSSProperties => {
    const sWidth = `calc(${aWidth} + var(--grid-share))`;
    return { width: sWidth, minWidth: aWidth, maxWidth: sWidth };
};
