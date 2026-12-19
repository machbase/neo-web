import { boardSources } from './context';
import { makeBoard } from './workspace';
import { sourceSQL, columnDefinition, type Column } from './catalog';

test('handoff reads the current dashboard range and qualified source', () => {
    const board = makeBoard({
        type: 'dsh',
        name: 'Pump',
        sourceContext: { table: 'OLD', start: 1, end: 2 },
        dashboard: {
            timeRange: { start: 1700000000000, end: 1700000010000 },
            panels: [
                {
                    blockList: [
                        {
                            type: 'tag',
                            table: 'B.SYS.PUMPS',
                            userName: 'SYS',
                            isVisible: true,
                            tag: 'A',
                            name: 'NAME',
                            time: 'TIME',
                            value: 'TEMP',
                            aggregator: 'max',
                        },
                    ],
                },
            ],
        },
    });
    const [context] = boardSources(board);
    expect(context).toMatchObject({
        table: 'B.SYS.PUMPS',
        tag: 'A',
        value: 'TEMP',
        aggregate: 'max',
        start: 1700000000000,
        end: 1700000010000,
    });
    expect(sourceSQL(context)).toContain("NAME = 'A' AND TIME BETWEEN 1700000000000000000 AND 1700000010000999999");
});
test('TAZ preserves a millisecond timestamp and the selected tag name', () => {
    const board = makeBoard({
        type: 'taz',
        name: 'Unit',
        panels: [
            {
                time: { rangeInput: { start: '2026-12-19T06:00:00.123Z', end: '2026-12-19T06:01:00.321Z' } },
                query: {
                    tagSet: [
                        {
                            table: 'DB.SYS.PUMPS',
                            sourceTagName: "P'01",
                            calculationMode: 'MAX',
                            sourceColumns: { name: 'NAME', time: 'TIME', timeType: 6, value: 'VALUE' },
                        },
                    ],
                },
            },
        ],
    });
    const [context] = boardSources(board);
    expect(context).toMatchObject({ tag: "P'01", aggregate: 'max', start: Date.parse('2026-12-19T06:00:00.123Z') });
    expect(sourceSQL(context)).toContain("NAME = 'P''01'");
});
test('vector dimensions are already element counts in the catalog', () => {
    expect(columnDefinition({ type: 'VECTOR', size: 32 } as Column)).toBe('VECTOR(32)');
});
