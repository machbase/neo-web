import { createHash } from 'crypto';
import { SHA256_SCRIPT } from './sha256';
import { validateExtensions } from './publish';
import { MAX_INSTALL_NAME_LENGTH } from './types';

const sha256 = new Function('bytes', SHA256_SCRIPT + '\nreturn sha256(bytes);') as (bytes: Uint8Array) => string;
test.each([
    ['empty', '', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['two blocks', 'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'],
    ['million a', 'a'.repeat(1000000), 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0'],
])('SHA-256 vector %s', (_, value, expected) => {
    expect(sha256(Buffer.from(value))).toBe(expected);
});
test('binary bytes and padding boundaries', () => {
    for (const size of [1, 55, 56, 63, 64, 65, 256, 1001]) {
        const bytes = Uint8Array.from({ length: size }, (_, i) => i);
        expect(sha256(bytes)).toBe(createHash('sha256').update(bytes).digest('hex'));
    }
});
const hasPackageFile = async (name: string) => name === './note.mjs';
const validate = (name: string, value: unknown) => validateExtensions(value, { installName: name, hasPackageFile });
const panel = { panelType: 'note', label: 'Note', module: './note.mjs' };
const panels = (entries: unknown[]) => ({ apiVersion: 1, features: { dashboard: { panels: entries } } });
test('unknown declarations survive and files must exist', async () => {
    const features = { future: { data: ['한글'] } };
    expect(await validate('constructor', { apiVersion: 1, features })).toEqual({ features, modulePaths: [] });
    await expect(validate('field-note', panels([panel]))).resolves.toMatchObject({ modulePaths: ['./note.mjs'] });
    await expect(validate('field-note', panels([panel, panel]))).rejects.toThrow(/duplicate/i);
    for (const module of ['./missing.mjs', './cgi-bin/foo.mjs', './note.MJS', './../note.js']) {
        await expect(validate('field-note', panels([{ ...panel, module }]))).rejects.toThrow();
    }
});
test('validates envelope, plain features and install name', async () => {
    for (const name of ['cgi-bin', 'a/b', 'F', 'a'.repeat(MAX_INSTALL_NAME_LENGTH + 1)]) {
        await expect(validate(name, panels([]))).rejects.toThrow();
    }
    for (const value of [null, [], { apiVersion: '1', features: {} }, { apiVersion: 1, features: [] }]) {
        await expect(validate('field-note', value)).rejects.toThrow();
    }
});
