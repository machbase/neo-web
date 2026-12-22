import { ArrayValueError, buildArrayElementSql, createArrayColumnMetadata, parseArrayJsonLosslessly } from './arrayValue';

it.each([
    ['invalid-column', () => buildArrayElementSql('A.B', 0)],
    ['invalid-index', () => buildArrayElementSql('A', 3, createArrayColumnMetadata(165, 3))],
    ['metadata-invalid', () => createArrayColumnMetadata(165, 0)],
    ['metadata-decimal', () => createArrayColumnMetadata(169, 3, 4, null)],
    ['invalid-response', () => parseArrayJsonLosslessly('[-]')],
    ['invalid-response', () => parseArrayJsonLosslessly('[1,]')],
] as const)('reports the ARRAY code %s at its source', (code, run) => {
    expect(run).toThrow(ArrayValueError);
    expect(run).toThrow(expect.objectContaining({ code }));
});

it('preserves index zero, decimal scale zero and exact numeric tokens', () => {
    const metadata = createArrayColumnMetadata(169, 1, 18, 0);
    expect(metadata.scale).toBe(0);
    expect(buildArrayElementSql('MiXeD', 0, metadata)).toBe('MiXeD[0]');
    expect(parseArrayJsonLosslessly('[0,9007199254740993,1.2000,"00"]')).toEqual(['0', '9007199254740993', '1.2000', '00']);
});
