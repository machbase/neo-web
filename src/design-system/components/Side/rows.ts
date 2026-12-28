import type { KeyboardEvent } from 'react';

// The side panels' rows and group names from the keyboard (#1610): ↑↓ move between them, → and ← unfold and fold
// (← on a folded one goes to its parent), Enter and Space open. Focus on anything inside a row (a button, the
// rename field) is that control's own.

/** Marks a row or a group's name. */
export const ROW_ATTRIBUTE = { 'data-side-row': '' } as const;

/** Marks a row's arrow that folds on its own, where a press on the row does something else as well. */
export const FOLD_ATTRIBUTE = { 'data-side-fold': '' } as const;

const isShown = (aRow: HTMLElement) => aRow.checkVisibility?.() ?? true;

/** The rows on screen under a node, in order. */
export const visibleRows = (aNode: HTMLElement) => Array.from(aNode.querySelectorAll<HTMLElement>('[data-side-row]')).filter(isShown);

/** The row's name when it does not fit, else ''. A name that shares its line with other text marks itself (data-side-label). */
export const cutOffName = (aRow: HTMLElement) => {
    const sName = aRow.querySelector<HTMLElement>('[data-side-name]');
    if (!sName) return '';
    const sCut = [sName, ...sName.querySelectorAll<HTMLElement>('*')].some((aNode) => aNode.scrollWidth > aNode.clientWidth && aNode.clientWidth > 0);
    return sCut ? ((sName.querySelector('[data-side-label]') ?? sName).textContent ?? '') : '';
};

const depthOf = (aRow: HTMLElement) => Number(aRow.dataset.depth ?? -1);

/** onKeyDownCapture of the frame, ahead of a list's own keys (the file tree moves its mark when it has the focus itself). */
export const moveByKey = (aEvent: KeyboardEvent<HTMLElement>) => {
    const sRow = aEvent.target as HTMLElement;
    if (!sRow.matches('[data-side-row]') || aEvent.ctrlKey || aEvent.metaKey || aEvent.altKey) return;

    const sRows = visibleRows(aEvent.currentTarget);
    const sAt = sRows.indexOf(sRow);
    const sExpanded = sRow.getAttribute('aria-expanded');
    const fold = () => (sRow.querySelector<HTMLElement>('[data-side-fold]') ?? sRow).click();
    let sMove: (() => void) | undefined;
    switch (aEvent.key) {
        case 'ArrowDown':
            sMove = () => sRows[sAt + 1]?.focus();
            break;
        case 'ArrowUp':
            sMove = () => sRows[sAt - 1]?.focus();
            break;
        case 'ArrowRight':
            sMove = () => sExpanded === 'false' && fold();
            break;
        case 'ArrowLeft':
            sMove = () => {
                if (sExpanded === 'true') fold();
                else
                    sRows
                        .slice(0, sAt)
                        .reverse()
                        .find((aRow) => depthOf(aRow) < depthOf(sRow))
                        ?.focus();
            };
            break;
        case 'Enter':
        case ' ':
            sMove = () => sRow.click();
            break;
    }
    if (!sMove) return;
    aEvent.preventDefault();
    aEvent.stopPropagation();
    sMove();
};
