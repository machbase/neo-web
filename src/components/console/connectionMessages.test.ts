
import i18n from '@/i18n';
import { createConnectionLog, createErrorLog, createFileOperationLog, consoleMessage } from './connectionMessages';

it('translates only locally created connection messages and leaves server logs untouched', async () => {
    const raw = { message: 'Connection lost', timestamp: 1, level: 'ERROR', task: 'SQL' };
    await i18n.changeLanguage('ko');
    try {
        expect(consoleMessage(createConnectionLog('connected', 1), i18n.t)).toBe('연결되었습니다');
        expect(consoleMessage(createConnectionLog('lost', 2), i18n.t)).toBe('연결이 끊어졌습니다');
        expect(consoleMessage(raw, i18n.t)).toBe('Connection lost');
        expect(raw).toEqual({ message: 'Connection lost', timestamp: 1, level: 'ERROR', task: 'SQL' });
    } finally { await i18n.changeLanguage('en'); }
});

it.each([
    ['tql-ui.error.label', 'Error', '오류'],
    ['worksheet-result.error.message', 'Error', '오류'],
    ['file-explorer-errors.unconfirmed.error', 'The result of the previous file operation is unknown. Check the file status before trying again.', '이전 파일 작업의 처리 결과를 확인할 수 없습니다. 파일 상태를 확인한 후 다시 시도하세요.'],
    ['file-explorer-errors.cancelled.error', 'File operation cancelled because its owner or login changed.', '작업 중인 탭이나 로그인 상태가 바뀌어 파일 작업을 취소했습니다.'],
    ['file-explorer-errors.delete-failed.error', 'Failed to delete.', '삭제하지 못했습니다.'],
] as const)('updates local console errors for %s but preserves matching server logs', (key, english, korean) => {
    const local = key === 'file-explorer-errors.cancelled.error' || key === 'file-explorer-errors.unconfirmed.error'
        ? createFileOperationLog(key, english) : createErrorLog(undefined, key);
    const server = createErrorLog(english, 'file-explorer-errors.delete-failed.error');
    expect(local.level).toBe('ERROR');
    expect(consoleMessage(local, i18n.getFixedT('en'))).toBe(english);
    expect(consoleMessage(local, i18n.getFixedT('ko'))).toBe(korean);
    expect(consoleMessage(server, i18n.getFixedT('ko'))).toBe(english);
    expect(consoleMessage(local, i18n.getFixedT('en'))).toBe(english);
});
