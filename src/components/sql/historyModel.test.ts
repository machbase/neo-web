import { historyEntries, executionKey, historyMatch, milestones, type RecordedRun } from './historyModel';
import type { RunLog } from './results';
const record: RecordedRun = {
    id: 'run-A',
    clientId: 'request',
    boardId: 'tab',
    file: 'line.sql',
    database: 'PLANT_A',
    zone: 'UTC',
    format: 'ns',
    at: 1200,
    mode: 'sql',
    sql: 'select ? from line',
    masked: true,
    status: 'Completed',
    elapsedMs: 3.74,
    connectedMs: 0.4,
    firstRowMs: 1.245,
    bytes: 180,
};
const local: RunLog = {
    id: 'request',
    boardId: 'tab',
    file: 'line.sql',
    zone: 'UTC',
    format: 'ns',
    at: 1198,
    elapsed: '2ms',
    status: 'Completed',
    query: { env: {}, text: 'select 7 from line', beginLine: 1, endLine: 1, isComment: false },
};
it('matches a session run with its server execution even when the reply was interrupted', () => {
    const result = historyEntries([local], [record]);
    expect(result).toHaveLength(1);
    expect(executionKey(result[0])).toBe('run-A');
    expect(result[0].query.text).toBe(local.query.text);
    expect(result[0].elapsed).toBe('3.74ms');
    expect(result[0].at).toBe(record.at);
    expect(historyEntries([local], [])[0].elapsed).toBe('2ms');
    expect(milestones(record).map((item) => item.ms)).toEqual([0.4, 1.245, 3.74]);
});
it('reopening keeps only the server template and does not carry arguments or private source data', () => {
    const [item] = historyEntries([], [record]);
    expect(item.query.text).toEqual('select ? from line');
    expect(item.query.env).toEqual({ use: 'PLANT_A' });
    expect(historyMatch(item, 'run-a')).toBe(true);
    expect(historyMatch(item, 'plant_a')).toBe(true);
    expect(historyMatch(item, 'other')).toBe(false);
    expect(historyEntries([], [{ ...record, database: 'Bridge' }])[0].query.env).toEqual({});
});
