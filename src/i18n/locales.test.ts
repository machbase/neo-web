import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { manifest } from 'virtual:language-packs';
import { DEFAULT_LANGUAGE, getAvailableLanguages, packs } from './languages';
import { validateBundle } from './schema';
import en from './locales/en.json';

const directory = join(__dirname, 'locales');

test('the registry matches the available files and only downloadable packs have versions', () => {
    const codes = getAvailableLanguages().map(({ code }) => code);
    const files = readdirSync(directory, { withFileTypes: true }).filter((file) => file.isFile() && file.name.endsWith('.json'));
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes[0]).toBe(DEFAULT_LANGUAGE);
    expect(codes.sort()).toEqual(files.map(({ name }) => name.slice(0, -5)).sort());
    expect(Object.keys(manifest).sort()).toEqual(packs.map(({ code }) => code).sort());
});

test.each(packs)('$code matches the messages, plural forms, interpolation variables and Moment placeholders', ({ code, locale }) => {
    const messages = JSON.parse(readFileSync(join(directory, code + '.json'), 'utf8'));
    expect(validateBundle(messages, en, locale)).toEqual(messages);
});

test.each(['%s', '%d', '{{name}}'])('does not accept missing or duplicated %s placeholders', (token) => {
    const reference = { example: token };
    for (const example of ['missing', token + token]) {
        expect(() => validateBundle({ example }, reference, 'en')).toThrow('example');
    }
});

test('requires every Arabic plural form including zero, two, few and many', () => {
    const reference = { rows_one: '{{count}} row', rows_other: '{{count}} rows' };
    const rules = new Intl.PluralRules('ar');
    const complete = Object.fromEntries([0, 1, 2, 3, 11, 100].map((n) => ['rows_' + rules.select(n), '{{count}} ' + rules.select(n)]));
    expect(validateBundle(complete, reference, 'ar')).toEqual(complete);
    for (const key of Object.keys(complete)) {
        const incomplete = { ...complete };
        delete incomplete[key];
        expect(() => validateBundle(incomplete, reference, 'ar')).toThrow(key);
    }
});

test.each([
    'no component', '<typo>text</typo>', '<resize>text', '</resize>text<resize>',
    '<resize>one</resize><resize>two</resize>', '<resize href="x">text</resize>',
])('rejects a damaged Trans component in %s', (hint) => {
    const reference = { hint: en['new-board'].edit.hint };
    expect(() => validateBundle({ hint }, reference, 'ko')).toThrow('hint');
});

test('allows reordered and numbered Trans components without reinterpreting literal command arguments', () => {
    const reference = { hint: '<1>yes</1> <bold>text</bold>', command: 'apply <name> <value>' };
    const data = { hint: '<bold>글자</bold> <1>예</1>', command: 'apply <이름> <값>' };
    expect(validateBundle(data, reference, 'ko')).toEqual(data);
});

test.each([['%s', '{{%s}}'], ['%d', '{{%d}}'], ['{{name}}', '{{{name}}}'], ['{{name}}', '{{name}}}'], ['{{name}}', '{{name}']])(
    'rejects mixed placeholder types and extra braces (%s vs %s)', (expected, actual) => {
        expect(() => validateBundle({ example: actual }, { example: expected }, 'ko')).toThrow('example');
    }
);

test('calendar narrow weekday labels are optional and must contain seven nonempty strings', () => {
    const reference = { 'calendar-locale': en['calendar-locale'] };
    const validate = (weekdaysMin: string[]) => validateBundle({ 'calendar-locale': { ...en['calendar-locale'], weekdaysMin } }, reference, 'zh-Hans');
    expect(() => validate(Array.from('日一二三四五六'))).not.toThrow();
    expect(() => validate(['日'])).toThrow('weekdaysMin');
    expect(() => validate(Array(7).fill(' '))).toThrow('weekdaysMin');
});
