// What of a statement may be kept in the query history (#1610): its shape, never its values.
// The rules are neo-server's `SQLHistoryText` (mods/util/sql_text.go on the #1610 branch), so rows written by either read alike.

/** A statement that carries one of these is not kept at all: its secret may be a bare word. */
const SENSITIVE = new Set(['PASSWORD', 'IDENTIFIED', 'TOKEN', 'SECRET', 'SECRET_KEY', 'API_KEY', 'ACCESS_KEY', 'AUTHORIZATION', 'CREDENTIALS', 'CONNECT']);
const WORD = /[A-Za-z_$\u0080-\uffff][\w$\u0080-\uffff]*/y;
const NUMBER = /\.?\d[\w$.\u0080-\uffff]*/y;

/** Where a quoted text that starts at `aStart` ends. One left open runs to the end of the statement. */
const quotedEnd = (aText: string, aStart: number): number => {
    const sQuote = aText[aStart];
    for (let i = aStart + 1; i < aText.length; i++) {
        if (aText[i] === '\\') i++;
        else if (aText[i] === sQuote) {
            if (aText[i + 1] !== sQuote) return i + 1;
            i++;
        }
    }
    return aText.length;
};

const endAfter = (aText: string, aMark: string, aFrom: number): number => {
    const sAt = aText.indexOf(aMark, aFrom);
    return sAt < 0 ? aText.length : sAt + aMark.length;
};

const withoutValues = (aStatement: string): { text: string; masked: boolean; sensitive: boolean } => {
    let sText = '';
    let sMasked = false;
    let sSensitive = false;
    const matchEnd = (aPattern: RegExp, aFrom: number) => {
        aPattern.lastIndex = aFrom;
        return aPattern.test(aStatement) ? aPattern.lastIndex : 0;
    };
    for (let i = 0; i < aStatement.length; ) {
        const sChar = aStatement[i];
        const sPair = aStatement.slice(i, i + 2);
        const sWordEnd = matchEnd(WORD, i);
        const sNumberEnd = sWordEnd ? 0 : matchEnd(NUMBER, i);
        if (sPair === '--' || sPair === '//' || sPair === '/*') {
            i = endAfter(aStatement, sPair === '/*' ? '*/' : '\n', i + 2);
            sText += ' ';
            sMasked = true;
        } else if (sChar === "'" || sChar === '"' || sChar === '`') {
            i = quotedEnd(aStatement, i);
            sText += '?';
            sMasked = true;
        } else if (sWordEnd) {
            const sWord = aStatement.slice(i, sWordEnd);
            sSensitive ||= SENSITIVE.has(sWord.toUpperCase());
            sText += sWord;
            i = sWordEnd;
        } else if (sNumberEnd) {
            i = sNumberEnd;
            sText += '?';
            sMasked = true;
        } else {
            sText += sChar;
            i++;
        }
    }
    return { text: sText.trim(), masked: sMasked, sensitive: sSensitive };
};

/** The statement with every quoted text and number as `?` and without its comments. `''` when nothing of it may be kept. */
export const sqlHistoryText = (aStatement: string): { text: string; masked: boolean } => {
    const { text, masked, sensitive } = withoutValues(aStatement);
    return sensitive ? { text: '', masked: true } : { text, masked };
};

/** The text cut to so many bytes, the cut marked with an ellipsis (three bytes more). */
export const clipBytes = (aText: string, aBytes: number): string => {
    const sBytes = new TextEncoder().encode(aText);
    if (sBytes.length <= aBytes) return aText;
    let sEnd = aBytes;
    // not in the middle of a character
    while (sEnd > 0 && (sBytes[sEnd] & 0xc0) === 0x80) sEnd--;
    return `${new TextDecoder().decode(sBytes.subarray(0, sEnd))}…`;
};

/** A failure's reason, which quotes the statement: its engine code as it is, the rest without values. */
export const historyErrorText = (aReason: string): string => {
    if (!aReason) return '';
    const sCode = /^(?:MACHCLI-|MACH-)?ERR-\d+/.exec(aReason)?.[0] ?? '';
    const sReason = aReason.slice(sCode.length).replace(/^[, :]+/, '');
    // `Syntax error: near token (…)` is the engine's own wording, not a secret
    const sSensitive = withoutValues(sReason.replace('near token (', 'near (')).sensitive;
    const sText = (!sSensitive && withoutValues(sReason).text) || 'The statement failed.';
    return clipBytes(sCode ? `${sCode}, ${sText}` : sText, 1024);
};
