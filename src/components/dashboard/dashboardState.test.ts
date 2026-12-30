import { readFileSync } from 'node:fs';

test('shared application state contains no retired camera server atom or type', () => {
    const source = readFileSync(require.resolve('@/recoil/recoil'), 'utf8');
    const feature = 'MediaServer';
    expect(source).not.toContain(`g${feature}`);
    expect(source).not.toContain(`${feature}Type`);
});
