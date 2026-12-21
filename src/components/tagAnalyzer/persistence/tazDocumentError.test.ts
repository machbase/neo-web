import i18n from '@/i18n';
import { loadTazBoard } from './tazDocumentService';
import { classifyTazDocumentError, localizeCaughtTazError } from './tazDocumentError';

it.each([
    [undefined, { key: 'board' }],
    [{}, { key: 'panels' }],
    [{ panels: [], version: 'x.y' }, { key: 'version', value: '"x.y"' }],
    [{ panels: [], boardNumericRange: 42 }, { key: 'range', value: 'boardNumericRange' }],
    [{ panels: [], boardTimeRange: 42 }, { key: 'range', value: 'boardTimeRange' }],
] as const)('classifies only actual decoder failures for %j', (document, info) => {
    let caught: unknown;
    try { loadTazBoard(document, 'id', 'a.TAZ', '/'); } catch (error) { caught = error; }
    expect(classifyTazDocumentError(caught)).toEqual(info);
    const message = (caught as Error).message;
    const t = i18n.getFixedT('ko');
    expect(localizeCaughtTazError(caught, t, '')).not.toBe(message);
    expect(classifyTazDocumentError(new Error(message))).toBeUndefined();
    expect(localizeCaughtTazError(new Error(message), t, '')).toBe(message);
});
