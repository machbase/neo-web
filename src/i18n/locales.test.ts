import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import i18n from './index';
import { DEFAULT_LANGUAGE, getAvailableLanguages, validateLanguageRegistry } from './languages';
import { validateBundle } from './schema';
import en from './locales/en.json';

const directory = join(__dirname, 'locales');

test('the registry, source files and built-in translations match', () => {
    const codes = getAvailableLanguages().map(({ code }) => code);
    const files = readdirSync(directory, { withFileTypes: true }).filter((file) => file.isFile() && file.name.endsWith('.json'));
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes[0]).toBe(DEFAULT_LANGUAGE);
    expect(codes.sort()).toEqual(files.map(({ name }) => name.slice(0, -5)).sort());
    expect(Object.keys(i18n.store.data).sort()).toEqual(codes);
});

test.each(getAvailableLanguages())('$code matches the messages, plural forms, interpolation variables and Moment placeholders', ({ code, locale }) => {
    const messages = JSON.parse(readFileSync(join(directory, code + '.json'), 'utf8'));
    expect(i18n.getResourceBundle(code, 'translation')).toEqual(messages);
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

test.each(['pt-br', 'zz-PSEUDO', 'iw', 'en-UK', 'en_US', '../ko'])('rejects a non-canonical or invalid language code %s', code => {
    expect(() => validateLanguageRegistry([{ code, name: 'Example', locale: 'en-US' }])).toThrow('invalid language');
});

test('rejects duplicate language codes', () => {
    const english = getAvailableLanguages()[0];
    expect(() => validateLanguageRegistry([english, english])).toThrow('Duplicate');
});

test.each(['{{\nname}}', '{{\u00a0name}}', '$t({{name}})'])('rejects unsupported placeholders in %s', example => {
    expect(() => validateBundle({ example }, { example: '{{name}}' }, 'ko')).toThrow('example');
});

test('rejects nested components even if all names match', () => {
    const reference = { example: '<name>package</name> <version>v1</version>' };
    expect(() => validateBundle({ example: '<name>package <version>v1</version></name>' }, reference, 'ko')).toThrow('example');
});

test.each(['YYYY년 mm월', 'YYY년 M월', '2025년 1월'])('rejects invalid calendar format %s', monthAndYear => {
    const reference = { 'calendar-locale': { monthAndYear: 'MMMM YYYY' } };
    expect(() => validateBundle({ 'calendar-locale': { monthAndYear } }, reference, 'ko')).toThrow('monthAndYear');
});
