import { testFile } from './testFile';
import { readRows } from './readRows';

// written by Arrow, two rows a group; the text expected of each value is what the server gave for this file in a stage
const FILE =
    'UEFSMRUEFQoVHEwVAhUAEgAAKLUv/SAFKQAAAQAAAGEVABUSFSQsFQQVEBUGFQYcAAAAKLUv/SAJSQAAAgAAAAMBAQIAFQAVLBU+LBUEFQAVBhUGHAAAACi1L/0gFrEAAAIAAAAEAQEAAAAAACAA//////////8VABUcFS4sFQQVABUGFQYcAAAAKLUv/SAOcQAAAgAAAAQB7lqoQM3MzL0VABUsFT4sFQQVABUGFQYcAAAAKLUv/SAWsQAAAgAAAAQBQfFjzF0LFUAAAAAAAAD4fxUAFUwVRiwVBBUAFQYVBhwAAAAotS/9ICbVAACQAgAAAAQBAELtEjsL2CA6FP/7AgBAIgwYARUAFRwVLiwVBBUAFQYVBhwAAAAotS/9IA5xAAACAAAABAFPUQAA/////xUAFSwVPiwVBBUAFQYVBhwAAAAotS/9IBaxAAACAAAABAEV/dm0A1b1GAAAAAAAAAAAFQAVLBU+LBUEFQAVBhUGHAAAACi1L/0gFrEAAAIAAAAEAUCgEYarYwYAQEIPAAAAAAAVABUcFS4sFQQVABUGFQYcAAAAKLUv/SAOcQAAAgAAAAQBAQAAAP9bJgUVABUOFSAsFQQVABUGFQYcAAAAKLUv/SAHOQAAAgAAAAQBARUAFSAVMiwVBBUAFQYVBhwAAAAotS/9IBCBAAACAAAABAECAAAAAP8AAAAAFQAVIhU0LBUGFQAVBhUGHAAAACi1L/0gEYkAAAIAAAADAgMAAAADGwABAAAAFQAVLBU+LBUEFQAVBhUGHAAAACi1L/0gFrEAAAIAAAAEAgAAAAAAAPg/AAAAAAAAAEAVABUYFSosFQQVABUGFQYcAAAAKLUv/SAMYQAAAwAAAAMGAAEAAABxFQAVJBU2LBUEFQAVBhUGHAAAACi1L/0gEpEAAAIAAAAEAAMAAAADBgABAAAAYRUAFSoVPCwVBBUAFQYVBhwAAAAotS/9IBWpAAACAAAABAADAAAAAwcAAQAAAAAAAAAVBBUIFRpMFQIVABIAACi1L/0gBCEAAAAAAAAVABUSFSQsFQIVEBUGFQYcAAAAKLUv/SAJSQAAAgAAAAIBAQIAFQAVDBUeLBUCFQAVBhUGHAAAACi1L/0gBjEAAAIAAAACABUAFQwVHiwVAhUAFQYVBhwAAAAotS/9IAYxAAACAAAAAgAVABUMFR4sFQIVABUGFQYcAAAAKLUv/SAGMQAAAgAAAAIAFQAVDBUeLBUCFQAVBhUGHAAAACi1L/0gBjEAAAIAAAACABUAFQwVHiwVAhUAFQYVBhwAAAAotS/9IAYxAAACAAAAAgAVABUMFR4sFQIVABUGFQYcAAAAKLUv/SAGMQAAAgAAAAIAFQAVDBUeLBUCFQAVBhUGHAAAACi1L/0gBjEAAAIAAAACABUAFQwVHiwVAhUAFQYVBhwAAAAotS/9IAYxAAACAAAAAgAVABUMFR4sFQIVABUGFQYcAAAAKLUv/SAGMQAAAgAAAAIAFQAVDBUeLBUCFQAVBhUGHAAAACi1L/0gBjEAAAIAAAACABUAFRgVKiwVAhUAFQYVBhwAAAAotS/9IAxhAAACAAAAAgACAAAAAgAVABUMFR4sFQIVABUGFQYcAAAAKLUv/SAGMQAAAgAAAAIAFQAVDBUeLBUCFQAVBhUGHAAAACi1L/0gBjEAAAIAAAACABUAFRgVKiwVAhUAFQYVBhwAAAAotS/9IAxhAAACAAAAAgACAAAAAgAVABUYFSosFQIVABUGFQYcAAAAKLUv/SAMYQAAAgAAAAIAAgAAAAIAFQQZ/BY1ABgGc2NoZW1hFRwAFQwlAhgEbmFtZSUATBwAAAAVBCUCGAFuABUIJQIYAWYAFQolAhgBeAAVDhUgFQIYBW1vbmV5JQoVBBVMLFwVBBVMAAAAFQIlAhgDZGF5JQxMbAAAABUEJQIYBHdhbGxsjBIcPAAAAAAAFQQlAhgDdXRjJRRMjBEcLAAAAAAAFQIlAhgCYXQlDkx8ERwcAAAAAAAVACUCGAJvawAVDCUCGANiaW4ANQIYBGxpc3QVAhUGTDwAAAA1BBgEbGlzdBUCABUCJQIYB2VsZW1lbnQANQIYBHBhaXIVBAAVCiUCGAFrABUMJQIYAXMlAEwcAAAANQIYA21hcBUCFQJMLAAAADUEGAlrZXlfdmFsdWUVBAAVDCUAGANrZXklAEwcAAAAFQQlAhgFdmFsdWUAFgYZLBn8ECYAHBUMGTUABhAZGARuYW1lFQwWBBZeFoIBJkAmCCksFQQVABUCABUAFRAVAgA8FgIZBhkmAgIAAAAmABwVBBklBgAZGAFuFQwWBBZSFmQmigFJHBUAFQAVAgA8KQYZJgAEAAAAJgAcFQgZJQYAGRgBZhUMFgQWQhZUJu4BSRwVABUAFQIAPCkGGSYABAAAACYAHBUKGSUGABkYAXgVDBYEFlIWZCbCAkkcFQAVABUCADwpBhkmAAQAAAAmABwVDhklBgAZGAVtb25leRUMFgQWchZsJqYDSRwVABUAFQIAPCkGGSYABAAAACYAHBUCGSUGABkYA2RheRUMFgQWQhZUJpIESRwVABUAFQIAPCkGGSYABAAAACYAHBUEGSUGABkYBHdhbGwVDBYEFlIWZCbmBEkcFQAVABUCADwpBhkmAAQAAAAmABwVBBklBgAZGAN1dGMVDBYEFlIWZCbKBUkcFQAVABUCADwpBhkmAAQAAAAmABwVAhklBgAZGAJhdBUMFgQWQhZUJq4GSRwVABUAFQIAPCkGGSYABAAAACYAHBUAGSUGABkYAm9rFQwWBBY0FkYmggdJHBUAFQAVAgA8KQYZJgAEAAAAJgAcFQwZJQYAGRgDYmluFQwWBBZGFlgmyAdJHBUAFQAVAgA8FgQZBhkmAAQAAAAmABwVAhklBgAZOARsaXN0BGxpc3QHZWxlbWVudBUMFgYWSBZaJqAISRwVABUAFQIAPCkmBAIZRgACAgIAAAAmABwVChklBgAZKARwYWlyAWsVDBYEFlIWZCb6CEkcFQAVABUCADwpBhk2AAAEAAAAJgAcFQwZJQYAGSgEcGFpcgFzFQwWBBY+FlAm3glJHBUAFQAVAgA8FgIZBhk2AAICAAAAJgAcFQwZJQYAGTgDbWFwCWtleV92YWx1ZQNrZXkVDBYEFkoWXCauCkkcFQAVABUCADwWAhkmBAAZNgACAgAAACYAHBUEGSUGABk4A21hcAlrZXlfdmFsdWUFdmFsdWUVDBYEFlAWYiaKC0kcFQAVABUCADwpJgQAGUYAAgACAAAAFsoJFgQmCBbkCwAZ/BAmABwVDBk1AAYQGRgEbmFtZRUMFgIWXBaAASaiDCbsCyksFQQVABUCABUAFRAVAgA8FgAZBhkmAAIAAAAmABwVBBklBgAZGAFuFQwWAhYyFkQm7AxJHBUAFQAVAgA8KQYZJgIAAAAAJgAcFQgZJQYAGRgBZhUMFgIWMhZEJrANSRwVABUAFQIAPCkGGSYCAAAAACYAHBUKGSUGABkYAXgVDBYCFjIWRCb0DUkcFQAVABUCADwpBhkmAgAAAAAmABwVDhklBgAZGAVtb25leRUMFgIWMhZEJrgOSRwVABUAFQIAPCkGGSYCAAAAACYAHBUCGSUGABkYA2RheRUMFgIWMhZEJvwOSRwVABUAFQIAPCkGGSYCAAAAACYAHBUEGSUGABkYBHdhbGwVDBYCFjIWRCbAD0kcFQAVABUCADwpBhkmAgAAAAAmABwVBBklBgAZGAN1dGMVDBYCFjIWRCaEEEkcFQAVABUCADwpBhkmAgAAAAAmABwVAhklBgAZGAJhdBUMFgIWMhZEJsgQSRwVABUAFQIAPCkGGSYCAAAAACYAHBUAGSUGABkYAm9rFQwWAhYyFkQmjBFJHBUAFQAVAgA8KQYZJgIAAAAAJgAcFQwZJQYAGRgDYmluFQwWAhYyFkQm0BFJHBUAFQAVAgA8FgAZBhkmAgAAAAAmABwVAhklBgAZOARsaXN0BGxpc3QHZWxlbWVudBUMFgIWPhZQJpQSSRwVABUAFQIAPCkmAgAZRgIAAAAAAAAmABwVChklBgAZKARwYWlyAWsVDBYCFjIWRCbkEkkcFQAVABUCADwpBhk2AgAAAAAAJgAcFQwZJQYAGSgEcGFpcgFzFQwWAhYyFkQmqBNJHBUAFQAVAgA8FgAZBhk2AgAAAAAAJgAcFQwZJQYAGTgDbWFwCWtleV92YWx1ZQNrZXkVDBYCFj4WUCbsE0kcFQAVABUCADwWABkmAgAZNgIAAAAAACYAHBUEGSUGABk4A21hcAlrZXlfdmFsdWUFdmFsdWUVDBYCFj4WUCa8FEkcFQAVABUCADwpJgIAGUYCAAAAAAAAFu4GFgIm7AsWoAkAKCBwYXJxdWV0LWNwcC1hcnJvdyB2ZXJzaW9uIDIxLjAuMBn8EBwAABwAABwAABwAABwAABwAABwAABwAABwAABwAABwAABwAABwAABwAABwAABwAAADxBwAAUEFSMQ==';
const bytesOf = (aBase64: string) => Uint8Array.from(Buffer.from(aBase64, 'base64'));
const read = async (aFile: File, aColumns?: string[]) => {
    const sRows: string[][] = [];
    const sLines: number[] = [];
    let sFields: readonly { name: string; type: string }[] = [];
    let sBytes = 0;
    for await (const { rows, lines, fields = [], bytes } of readRows(aFile, { separator: ',', header: true, encoding: 'utf-8' }, aColumns)) {
        sRows.push(...rows);
        sLines.push(...lines);
        [sFields, sBytes] = [fields, bytes];
    }
    return { rows: sRows, lines: sLines, fields: sFields.map(({ name, type }) => [name, type]), bytes: sBytes };
};
// the reader wants a buffer of its own realm, and a Node Blob gives one of Node's
const file = () => {
    const sBytes = bytesOf(FILE);
    const slice = (aFrom: number, aTo?: number) => ({
        arrayBuffer: async () => {
            const sPart = sBytes.slice(aFrom, aTo);
            const sBuffer = new ArrayBuffer(sPart.length);
            new Uint8Array(sBuffer).set(sPart);
            return sBuffer;
        },
    });
    return Object.assign(testFile('a.parquet', sBytes), { slice }) as unknown as File;
};

it('gives the types and the text the server gives for the same file', async () => {
    const { rows, lines, fields, bytes } = await read(file());
    const sColumns = fields.map(([aName, aType], i) => [aName, aType, rows[0][i], rows[1][i]]);
    expect(sColumns).toEqual([
        ['name', 'string', 'a', ''],
        ['n', 'int64', '9007199254740993', '-1'],
        ['f', 'float', '5.261099815368652', '-0.10000000149011612'],
        ['x', 'double', '5.2611', 'nan'],
        ['money', 'decimal', '12345678901234567890.12', '-0.05'],
        ['day', 'DATE', '2026-12-28', '1969-12-31'],
        ['wall', 'TIMESTAMP WITHOUT TIME ZONE', '2026-12-28 06:10:00.123456789', '1970-01-01 00:00:00.000000000'],
        ['utc', 'datetime', '2026-12-28T06:10:00.123456Z', '1970-01-01T00:00:01Z'],
        ['at', 'TIME', '00:00:00.001000000', '23:59:59.999000000'],
        ['ok', 'BOOLEAN', 'true', 'false'],
        ['bin', 'binary', '0x00ff', ''],
        ['list', 'json', '["1",null]', '[]'],
        ['pair', 'json', '{"k":1.5,"s":"q"}', '{"k":2.0,"s":null}'],
        ['map', 'json', '[{"key":"a","value":"1"}]', '[]'],
    ]);
    expect(rows[2].join('')).toBe('');
    expect(lines).toEqual([1, 2, 3]);
    expect(bytes).toBe(bytesOf(FILE).length);
});

it('reads only the columns that are asked for, in that order', async () => {
    expect((await read(file(), ['utc', 'name'])).rows).toEqual([
        ['2026-12-28T06:10:00.123456Z', 'a'],
        ['1970-01-01T00:00:01Z', ''],
        ['', ''],
    ]);
    await expect(read(file(), ['gone'])).rejects.toHaveProperty('words');
});

it('fails on a file that is only called Parquet', async () => {
    await expect(read(testFile('a.parquet', 'name,v\na,1\n'))).rejects.toThrow();
});

it('unpacks a Zstandard file of this computer, one of several parts too, and tells one that is damaged', async () => {
    const sPacked = bytesOf('KLUv/SAMYQAAdGltZSx2CjIwMjYtKLUv/SARiQAAMTItMjggMDA6MDA6MDAsMQo=');
    expect((await read(testFile('a.csv.zst', sPacked))).rows).toEqual([['2026-12-28 00:00:00', '1']]);
    await expect(read(testFile('a.csv.zst', sPacked.slice(0, -4)))).rejects.toHaveProperty('words');
    await expect(read(testFile('a.csv.zst', 'time,v\n'))).rejects.toHaveProperty('words');
});
