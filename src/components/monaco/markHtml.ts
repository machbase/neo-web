/** Puts `<mark>` around ranges of a line's text inside its coloured HTML. Nothing when the HTML is not of that text letter for letter (a tab is drawn as spaces). */
export const markHtml = (aHtml: string, aLength: number, aRanges: readonly (readonly [number, number])[]): string | undefined => {
    let sAt = 0;
    const sResult = aHtml
        .split(/(<[^>]*>)/)
        .map((aPiece) => {
            if (aPiece.startsWith('<')) return aPiece;
            let sText = '';
            let sIsMarked = false;
            for (const aLetter of aPiece.match(/&(?:#\d+|#x[\da-f]+|\w+);|[\s\S]/gi) ?? []) {
                const sIsIn = aRanges.some(([aFrom, aTo]) => sAt >= aFrom && sAt < aTo);
                if (sIsIn !== sIsMarked) sText += sIsIn ? '<mark>' : '</mark>';
                sIsMarked = sIsIn;
                sText += aLetter;
                sAt++;
            }
            return sIsMarked ? `${sText}</mark>` : sText;
        })
        .join('');
    return sAt === aLength ? sResult : undefined;
};
