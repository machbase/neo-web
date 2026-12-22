import i18n from '@/i18n';
import { TazPanelError, classifyTazPanelError, localizeTazPanelError } from './tazPanelError';

it.each([
    ['series-v21', 'Invalid TagAnalyzer .taz v2.1 panel series structure.', 'Tag Analyzer v2.1 계열 구조가 올바르지 않습니다.'],
    ['time-range-config-legacy', 'Invalid TagAnalyzer .taz panel time range_config structure.', 'Tag Analyzer 패널의 time range_config 구조가 올바르지 않습니다.'],
    ['array-version', 'ARRAY series require TagAnalyzer .taz version 2.2.0.', 'ARRAY 계열에는 Tag Analyzer .taz 버전 2.2.0이 필요합니다.'],
] as const)('translates a known local error and preserves its English form', async (key, message, korean) => {
    expect(classifyTazPanelError(new Error(message))).toBeUndefined();
    const info = classifyTazPanelError(new TazPanelError('panel diagnostic', { key }));
    expect(info).toBeDefined();
    expect(localizeTazPanelError(message, info, i18n.t.bind(i18n))).toBe(message);
    try {
        await i18n.changeLanguage('ko');
        expect(localizeTazPanelError(message, info, i18n.t.bind(i18n))).toBe(korean);
        expect(localizeTazPanelError('server: SQL error', undefined, i18n.t.bind(i18n))).toBe('server: SQL error');
        expect(localizeTazPanelError('server: SQL error', { key: 'unknown' } as never, i18n.t.bind(i18n))).toBe('server: SQL error');
    } finally { await i18n.changeLanguage('en'); }
});
