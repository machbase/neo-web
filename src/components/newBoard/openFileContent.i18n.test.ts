import i18n from '@/i18n';
import { parseOpenedFile, localizeOpenFileError } from './openFileContent';

it('translates local file errors while preserving input and unrelated errors', async () => {
    await i18n.changeLanguage('ko');
    try {
        const input = '{}';
        const dashboard = parseOpenedFile('dsh', input, 'UPPER.DSH', 'id');
        const worksheet = parseOpenedFile('wrk', input, 'book.wrk', 'id');
        if (dashboard.ok || worksheet.ok) throw new Error('expected errors');
        expect(localizeOpenFileError(dashboard, i18n.t.bind(i18n))).toBe('Dashboard 파일이 아닙니다: "dashboard" 항목이 없습니다.');
        expect(localizeOpenFileError(worksheet, i18n.t.bind(i18n))).toBe('Worksheet 파일이 아닙니다: "data" 항목이 없습니다.');
        expect(localizeOpenFileError({ ok: false, error: 'server: SQL failed' }, i18n.t.bind(i18n))).toBe('server: SQL failed');
        const unsupported = parseOpenedFile('XYZ', input, 'file.XYZ', 'id');
        if (unsupported.ok) throw new Error('expected unsupported extension');
        expect(localizeOpenFileError(unsupported, i18n.t.bind(i18n))).toBe('여기에서는 .XYZ 파일을 열 수 없습니다.');
        expect(unsupported.error).toBe('Cannot open .XYZ files here.');
        const taz = parseOpenedFile('taz', '{"version":"3.0.0","panels":[]}', 'plant.TAZ', 'id');
        if (taz.ok) throw new Error('expected unsupported TAZ version');
        expect(localizeOpenFileError(taz, i18n.t.bind(i18n))).toBe('지원하지 않는 Tag Analyzer .taz 버전: "3.0.0"');
        expect(taz.error).toBe('Unsupported TagAnalyzer .taz version: "3.0.0"');
        expect(input).toBe('{}');
    } finally { await i18n.changeLanguage('en'); }
});
