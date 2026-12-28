import { queryName } from './stageModel';

it.each([
    ['sensor.csv', 'sensor.sql'],
    ['2026-12/line_b/motor_06.csv.gz', 'motor_06.sql'],
    ['점검 결과 12월.csv', '점검 결과 12월.sql'],
    ['motor.2026.parquet', 'motor.2026.sql'],
    ['.csv', '.csv.sql'],
])('calls the query that reads %s %s', (aPath, aName) => expect(queryName(aPath)).toBe(aName));
