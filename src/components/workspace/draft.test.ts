import { draftSQL, interpret, toScript } from './draft';
const now = new Date(2026, 11, 19, 14).getTime();
const source = { table: 'FACTORY.SYS.SENSOR', name: 'NAME', time: 'TIME', value: 'VALUE' };
test('Korean request resolves an equipment number, related tags and yesterday', () => {
    const answer = interpret(
        '어제 2호 펌프의 진동이 급증한 구간과 같은 시각의 온도를 보여 줘',
        ['Pump01.Vibration', 'Pump02.Vibration', 'Pump02.Temperature'],
        now,
    );
    expect(answer).toMatchObject({
        intent: 'peak',
        tag: 'Pump02.Vibration',
        other: 'Pump02.Temperature',
        start: new Date(2026, 11, 18).getTime(),
        end: new Date(2026, 11, 19).getTime() - 1,
    });
    const sql = draftSQL(source, answer);
    expect(sql).toContain('FROM FACTORY.SYS.SENSOR');
    expect(sql).toContain('ORDER BY VALUE DESC');
    expect(sql).toContain('+ 1m');
});
test('a nonunique sensor requires a choice, literals are quoted and TQL is escaped', () => {
    expect(interpret('vibration peak', ['A.Vibration', 'B.Vibration'], now).warning).toBeTruthy();
    const avg = interpret('average over 30 minutes', [], now);
    expect(avg.intent).toBe('avg');
    expect(avg.start).toEqual(now - 30 * 60000);
    const sql = draftSQL(source, { ...avg, tag: "pump's" });
    expect(sql).toContain("IN ('pump''s')");
    expect(toScript(sql, 'TQL')).toContain('\\nFROM');
});
