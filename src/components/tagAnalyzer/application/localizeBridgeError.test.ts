
import i18n from '@/i18n';
import { createTagAnalyzerBoardFromPayload } from './adapters';
import { localizeBridgeError } from './localizeBridgeError';

it('translates locally generated bridge validation without changing its wire reason', async () => {
    await i18n.changeLanguage('ko');
    try {
        const result = createTagAnalyzerBoardFromPayload({ tags: [] });
        if (result.status !== 'error') throw new Error('expected validation error');
        expect(localizeBridgeError(result.issue, i18n.t)).toBe('태그를 하나 이상 선택하세요.');
        expect(result.reason).toBe('payload.tags must not be empty');
        expect(localizeBridgeError({ kind: 'external', message: result.reason }, i18n.t)).toBe(result.reason);
        expect(localizeBridgeError({ code: 'field-required', params: { field: 'tags[3].colName.time' } }, i18n.t)).toBe('tags[3].colName.time 항목이 필요합니다.');
    } finally { await i18n.changeLanguage('en'); }
});
