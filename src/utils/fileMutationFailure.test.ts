import i18n from '@/i18n';
import { cancelAllPendingFileWrites, queueFileWrite, runFileMutation } from '@/api/repository/fileWriteQueue';
import { fileMutationMessage, getFileMutationFailure } from './fileMutationFailure';

afterEach(cancelAllPendingFileWrites);

it.each(['create', 'move', 'delete'])('keeps local and server reasons distinct on a repeated %s', async operation => {
    const send = jest.fn().mockResolvedValue({ status: 504, headers: {}, data: '', statusText: 'Gateway Timeout' });
    const run = () => operation === 'create'
        ? queueFileWrite('/example.sql', send)
        : runFileMutation(operation === 'move' ? ['/example.sql', '/dir/example.sql'] : ['/example.sql'], send);
    expect(getFileMutationFailure(await run())).toEqual({ kind: 'raw', message: 'Gateway Timeout' });
    const blocked = await run();
    expect(send).toHaveBeenCalledTimes(1);
    const local = getFileMutationFailure(blocked);
    const server = getFileMutationFailure({ ...blocked });
    if (!local || !server) throw new Error('Expected two failures');
    expect(fileMutationMessage(local, i18n.getFixedT('ko'), 'fallback')).toBe('이전 파일 작업의 처리 결과를 확인할 수 없습니다. 파일 상태를 확인한 후 다시 시도하세요.');
    expect(fileMutationMessage(local, i18n.getFixedT('en'), 'fallback')).toContain('previous file operation');
    expect(fileMutationMessage(server, i18n.getFixedT('ko'), 'fallback')).toBe(blocked.reason);
});

it('keeps the shared success and missing-reason rules for binary and failed requests', () => {
    expect(getFileMutationFailure(new ArrayBuffer(8))).toBeNull();
    expect(getFileMutationFailure({ success: true })).toBeNull();
    expect(getFileMutationFailure({ success: false })).toEqual({ kind: 'fallback' });
});
