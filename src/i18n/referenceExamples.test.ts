import en from './locales/en.json';
import ko from './locales/ko.json';
import ja from './locales/ja.json';
import zh from './locales/zh.json';

const packs = [{ code: 'ko', pack: ko }, { code: 'ja', pack: ja }, { code: 'zh', pack: zh }];

test.each(packs)('$code timer reference keeps every schedule expression and allowed value unchanged', ({ pack }) => {
    const english = en['timer-reference'];
    const translated = pack['timer-reference'];
    expect(translated.spec.rows.map((row) => row[1])).toEqual(english.spec.rows.map((row) => row[1]));
    expect(translated.cron.rows.map((row) => row.slice(2))).toEqual(english.cron.rows.map((row) => row.slice(2)));
    expect(translated.predefined.rows.map((row) => [row[0], row[2]])).toEqual(english.predefined.rows.map((row) => [row[0], row[2]]));
    expect(translated.interval.rows).toEqual(english.interval.rows);
});

test.each(packs)('$code subscriber reference keeps option values and commands unchanged', ({ pack }) => {
    const english = en['subscriber-reference'];
    const translated = pack['subscriber-reference'];
    expect(translated.options.rows.map((row) => row.slice(0, 2))).toEqual(english.options.rows.map((row) => row.slice(0, 2)));
    expect(translated.method.rows.map((row) => row[0])).toEqual(english.method.rows.map((row) => row[0]));
    expect(translated.format.rows.map((row) => row[0])).toEqual(english.format.rows.map((row) => row[0]));
});
