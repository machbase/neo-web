import { SourceError } from '@/api/repository/studio';
import { NoAnswerError, StatementError } from '@/api/repository/sysTable';
import i18n from '@/i18n';
import { sourceErrorText, sourceErrorWords } from './sourceErrorText';

it("tells a request without an answer in the screen's words, and the server's reason as it is", () => {
    const sNoAnswer = i18n.t('workspace.no-response.error');
    expect(sourceErrorText(new NoAnswerError('Network Error'))).toBe(sNoAnswer);
    expect(sourceErrorText(new StatementError())).toBe(sNoAnswer);
    expect(sourceErrorText(new StatementError('out of memory'))).toBe('out of memory');
    expect(sourceErrorText(new SourceError('denied', 'VIBRATION'))).toContain('VIBRATION');
});

it('says of a file what can be done, with what the server said beside it, and of a table what the server said', () => {
    const sFile = { stage: 'SYS.PLC', path: 'broken.parquet' };
    const sTable = { database: 'MACHBASEDB', user: 'SYS', table: 'T' };
    const sRefusal = new StatementError('MACHCLI-ERR-2848');
    expect(sourceErrorWords(sRefusal, i18n.t, sFile)).toEqual({ text: i18n.t('workspace.stages.file.refused.hint', { format: 'Parquet' }), reason: 'MACHCLI-ERR-2848' });
    expect(sourceErrorWords(sRefusal, i18n.t, sTable)).toEqual({ text: 'MACHCLI-ERR-2848' });
    // told by its kind already
    expect(sourceErrorWords(new SourceError('no-time'), i18n.t, sFile)).toEqual({ text: i18n.t('workspace.studio.source-no-time.error') });
    expect(sourceErrorWords(new NoAnswerError('Network Error'), i18n.t, sFile)).toEqual({ text: i18n.t('workspace.no-response.error') });
});
