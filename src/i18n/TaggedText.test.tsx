import { act, render } from '@testing-library/react';
import i18n from './index';
import { TaggedText } from './TaggedText';

describe('TaggedText', () => {
    afterEach(async () => {
        await act(async () => { await i18n.changeLanguage('en'); });
    });

    it.each([
        'Gate {{name}}',
        'Gate {{ns}}',
        '{{defaultValue}}',
        '$t(login.user.placeholder)',
        '<b>literal</b>',
    ])('preserves literal user text %s without re-interpolation in EN and KO', async (literal) => {
        const { container, rerender } = render(
            <TaggedText i18nKey="camera-rules.confirm-delete.body" tag="1" value={literal} element={<strong />} />
        );
        expect(container.querySelector('strong')?.textContent).toBe(`"${literal}"`);

        await act(async () => { await i18n.changeLanguage('ko'); });
        rerender(<TaggedText i18nKey="camera-rules.confirm-delete.body" tag="1" value={literal} element={<strong />} />);
        expect(container.querySelector('strong')?.textContent).toBe(`"${literal}"`);
        expect(container.textContent).toContain('삭제하시겠습니까?');
    });

    it('renders multi-tag templates and whitespace placeholders without re-interpolating values', async () => {
        const { container } = render(
            <TaggedText
                i18nKey="pkg-confirm.install.version.body"
                values={{ name: 'neo-pkg-Plant{{version}}', version: 'v1.2-{{name}}' }}
                components={{ name: <strong />, version: <strong /> }}
            />
        );
        const strongs = Array.from(container.querySelectorAll('strong'), (node) => node.textContent);
        expect(strongs).toEqual(['neo-pkg-Plant{{version}}', 'v1.2-{{name}}']);

        i18n.addResource('en', 'translation', 'tagged-test.spaced', 'Delete <1>"{{ name }}"</1>?');
        const spaced = render(
            <TaggedText i18nKey="tagged-test.spaced" tag="1" value="Alpha {{ns}}" element={<strong />} />
        );
        expect(spaced.container.querySelector('strong')?.textContent).toBe('"Alpha {{ns}}"');
    });
});
